import type {
  ChannelInput,
  ChannelMessage,
  ChannelSessionView,
  ChannelStatus,
  ChannelView,
} from '../../shared/channel.js';
import { ApiError } from '../errors.js';
import { runWithLocale, tr } from '../locale.js';
import type { ChannelConfig, ChannelRecord, ChatRecord, HubStore, MessageRecord } from './store.js';
import { createTelegramClient, pollTelegram, type TelegramUpdate } from './telegram.js';

export type ChannelWorkflowInfo = {
  title: string;
  /** True when an agent node keeps its conversation in the Pi session (sessionMode = shared). */
  sharedMemory: boolean;
  /** Non-empty when the graph cannot serve a chat (for example an approval without timeout). */
  blocked: string;
};

export type ChannelTurnResult = { status: string; output: string; error: string };

/** What the channel layer needs from the Weltsicht runtime. */
export type ChannelRunner = {
  describeWorkflow: (workflowId: string) => Promise<ChannelWorkflowInfo | null>;
  createSession: (input: { title: string; workflowId: string }) => Promise<string>;
  hasSession: (sessionId: string) => Promise<boolean>;
  runTurn: (input: {
    sessionId: string;
    workflowId: string;
    text: string;
    signal: AbortSignal;
  }) => Promise<ChannelTurnResult>;
};

const MAX_TEXT = 4000;
const MAX_PENDING_PER_CHAT = 3;
const MAX_WEB_CHATS = 1000;
const WEB_MESSAGES_PER_MINUTE = 30;
const SESSION_KEY_RE = /^[a-zA-Z0-9_-]{20,80}$/;
const TOKEN_RE = /^\d{3,20}:[A-Za-z0-9_-]{10,100}$/;

export function maskToken(token: string): string {
  if (!token) return '';
  return `${token.split(':')[0]}:••••${token.slice(-4)}`;
}

export function createChannelManager(options: {
  store: HubStore;
  runner: ChannelRunner;
  fetchImpl?: typeof fetch;
  minBackoffMs?: number;
}) {
  const { store, runner } = options;
  const fetchImpl = options.fetchImpl ?? fetch;
  const pollers = new Map<string, { abort: AbortController; done: Promise<void> }>();
  const queues = new Map<string, { tail: Promise<void>; size: number }>();
  const webHits = new Map<string, number[]>();
  const lifetime = new AbortController();
  let started = false;

  const require = (id: string): ChannelRecord => {
    const channel = store.getChannel(id);
    if (!channel) throw new ApiError(404, 'Канал не найден.');
    return channel;
  };

  const view = (channel: ChannelRecord): ChannelView => {
    const live =
      channel.type === 'webchat' ? channel.enabled : channel.enabled && started && pollers.has(channel.id);
    const status: ChannelStatus = !live ? 'stopped' : channel.lastError ? 'error' : 'running';
    const { botToken, ...config } = channel.config;
    return {
      id: channel.id,
      name: channel.name,
      type: channel.type,
      workflowId: channel.workflowId,
      enabled: channel.enabled,
      openingMessage: channel.openingMessage,
      config: { ...config, hasToken: Boolean(botToken), tokenMask: maskToken(botToken) },
      status,
      lastError: channel.lastError,
      createdAt: channel.createdAt,
      updatedAt: channel.updatedAt,
    };
  };

  const client = (channel: ChannelRecord) => {
    if (!channel.config.botToken) throw new ApiError(400, 'Укажите токен Telegram-бота.');
    return createTelegramClient(channel.config.botToken, fetchImpl);
  };

  /** Serializes work per chat so turns never overlap inside one session. */
  const enqueue = (key: string, work: () => Promise<void>): boolean => {
    const queue = queues.get(key) ?? { tail: Promise.resolve(), size: 0 };
    if (queue.size >= MAX_PENDING_PER_CHAT) return false;
    queue.size += 1;
    queue.tail = queue.tail
      .then(work)
      .catch((error: unknown) => {
        if (!lifetime.signal.aborted)
          console.error(`Channel turn failed: ${error instanceof Error ? error.message : 'unknown error'}`);
      })
      .finally(() => {
        queue.size -= 1;
        if (!queue.size) queues.delete(key);
      });
    queues.set(key, queue);
    return true;
  };

  const ensureChat = (channel: ChannelRecord, chatId: string, title: string): ChatRecord => {
    const existing = store.getChat(channel.id, chatId);
    if (existing) return existing;
    const chat: ChatRecord = {
      channelId: channel.id,
      externalChatId: chatId,
      sessionId: '',
      lastMessageAt: Date.now(),
      metadata: { title: title.slice(0, 80), workflowId: channel.workflowId, historyStartId: 0 },
    };
    store.saveChat(chat);
    return chat;
  };

  /** Forgets the conversation context and records the opening message, if configured. */
  const resetChat = (channel: ChannelRecord, chatId: string, title: string): MessageRecord | undefined => {
    const chat = ensureChat(channel, chatId, title);
    const last = store.listMessages(channel.id, chatId, 0, 1)[0];
    store.saveChat({
      ...chat,
      sessionId: '',
      lastMessageAt: Date.now(),
      metadata: { ...chat.metadata, workflowId: channel.workflowId, historyStartId: last?.id ?? 0 },
    });
    return channel.openingMessage
      ? store.addMessage(channel.id, chatId, 'assistant', 'opening', channel.openingMessage)
      : undefined;
  };

  /**
   * Text passed to the graph. Shared-mode agents remember the session themselves, so they only
   * need assistant messages the model has not seen. Other graphs get a bounded transcript.
   */
  const composeInput = (
    channel: ChannelRecord,
    history: MessageRecord[],
    text: string,
    sharedMemory: boolean,
  ): string => {
    const dialogue = history.filter((item) => item.role !== 'system');
    let relevant: MessageRecord[];
    if (sharedMemory) {
      const lastUser = dialogue.map((item) => item.role).lastIndexOf('user');
      relevant = dialogue.slice(lastUser + 1).filter((item) => item.origin !== 'run');
    } else {
      relevant = channel.config.historyTurns ? dialogue.slice(-channel.config.historyTurns * 2) : [];
    }
    let budget = 8000;
    const lines: string[] = [];
    for (const item of [...relevant].reverse()) {
      const line = `${item.role === 'user' ? tr('Пользователь') : tr('Ассистент')}: ${item.text}`;
      if (line.length > budget) break;
      budget -= line.length;
      lines.unshift(line);
    }
    if (!lines.length) return text;
    return `${tr('История диалога (для контекста)')}:\n${lines.join('\n')}\n\n${tr('Новое сообщение пользователя')}:\n${text}`;
  };

  /** Records the user message, runs the bound graph and returns the reply to deliver. */
  const runTurn = async (channelId: string, chatId: string, userMessageId: number): Promise<string> => {
    const channel = store.getChannel(channelId);
    const chat = store.getChat(channelId, chatId);
    if (!channel?.enabled || !chat || lifetime.signal.aborted) return '';
    const fail = (detail: string) => {
      store.setStatus(channelId, 'error', detail.slice(0, 500));
      const reply = tr('Не удалось получить ответ. Попробуйте ещё раз позже.');
      store.addMessage(channelId, chatId, 'system', 'notice', reply);
      return reply;
    };
    try {
      const info = await runner.describeWorkflow(channel.workflowId);
      if (!info) return fail(tr('Связанный граф не найден.'));
      if (info.blocked) return fail(info.blocked);

      const startId = chat.metadata.historyStartId ?? 0;
      const all = store.listMessages(channelId, chatId, startId, 100);
      const current = all.find((item) => item.id === userMessageId);
      if (!current) return ''; // The chat was reset while this message waited in the queue.
      const history = all.filter((item) => item.id < userMessageId);

      let sessionId = chat.sessionId;
      if (
        sessionId &&
        (chat.metadata.workflowId !== channel.workflowId || !(await runner.hasSession(sessionId)))
      )
        sessionId = '';
      const fresh = !sessionId;
      if (!sessionId) {
        sessionId = await runner.createSession({
          title: `${channel.name} · ${chat.metadata.title || chatId.slice(0, 8)}`.slice(0, 120),
          workflowId: channel.workflowId,
        });
        const latest = store.getChat(channelId, chatId)!;
        // Keep a reset that happened while the session was being created.
        if ((latest.metadata.historyStartId ?? 0) === startId)
          store.saveChat({
            ...latest,
            sessionId,
            metadata: { ...latest.metadata, workflowId: channel.workflowId },
          });
      }

      // A brand new Pi session has no memory yet, so replay the transcript into it.
      const input = composeInput(channel, history, current.text, info.sharedMemory && !fresh);
      const result = await runner.runTurn({
        sessionId,
        workflowId: channel.workflowId,
        text: input,
        signal: lifetime.signal,
      });
      if (lifetime.signal.aborted) return '';
      if (result.status !== 'completed') return fail(result.error || `Run status: ${result.status}`);
      const reply = result.output.trim() || tr('(пустой ответ)');
      store.addMessage(channelId, chatId, 'assistant', 'run', reply);
      store.setStatus(channelId, channel.enabled ? 'running' : 'stopped', '');
      return reply;
    } catch (error) {
      if (lifetime.signal.aborted) return '';
      return fail(tr(error instanceof Error ? error.message : 'Ошибка сервера исполнения.'));
    }
  };

  const onTelegramUpdate = (channelId: string, update: TelegramUpdate): void => {
    const channel = store.getChannel(channelId);
    const message = update.message;
    const text = message?.text?.trim();
    if (!channel?.enabled || !message || !text) return;
    const chatId = String(message.chat.id);
    const title = message.chat.title || message.chat.username || message.chat.first_name || chatId;
    const api = client(channel);
    const key = `${channelId}:${chatId}`;
    runWithLocale(channel.config.locale, () => {
      const deliver = (reply: string) =>
        api.sendMessage(chatId, reply).catch((error: unknown) => {
          store.setStatus(channelId, 'error', error instanceof Error ? error.message : 'sendMessage failed');
        });
      const allowed = channel.config.allowedChatIds;
      if (allowed.length && !allowed.includes(chatId)) {
        enqueue(key, () => deliver(`${tr('Доступ запрещён. ID этого чата')}: ${chatId}`));
        return;
      }
      const command = /^\/([a-z_]+)(?:@\w+)?(?:\s|$)/i.exec(text)?.[1]?.toLowerCase();
      if (command === 'start') {
        const opening = resetChat(channel, chatId, title);
        enqueue(key, () => deliver(opening?.text ?? tr('Здравствуйте! Напишите сообщение.')));
        return;
      }
      if (command === 'reset') {
        resetChat({ ...channel, openingMessage: '' }, chatId, title);
        enqueue(key, () => deliver(tr('Начат новый разговор.')));
        return;
      }
      if (command === 'status') {
        const chat = ensureChat(channel, chatId, title);
        enqueue(key, async () => {
          const info = await runner.describeWorkflow(channel.workflowId);
          await deliver(
            [
              `${tr('Граф')}: ${info?.title ?? tr('не найден')}`,
              `${tr('Сессия')}: ${chat.sessionId ? chat.sessionId.slice(0, 8) : tr('ещё не создана')}`,
            ].join('\n'),
          );
        });
        return;
      }
      ensureChat(channel, chatId, title);
      const stored = store.addMessage(channelId, chatId, 'user', 'user', text.slice(0, MAX_TEXT));
      const accepted = enqueue(key, async () => {
        const typing = () => void api.sendTyping(chatId).catch(() => undefined);
        typing();
        const timer = setInterval(typing, 4500);
        try {
          const reply = await runTurn(channelId, chatId, stored.id);
          if (reply) await deliver(reply);
        } finally {
          clearInterval(timer);
        }
      });
      if (!accepted) void deliver(tr('Подождите ответа на предыдущие сообщения.'));
    });
  };

  const stopPoller = async (id: string): Promise<void> => {
    const poller = pollers.get(id);
    if (!poller) return;
    pollers.delete(id);
    poller.abort.abort();
    await poller.done;
  };

  const startPoller = (channel: ChannelRecord): void => {
    if (!started || channel.type !== 'telegram' || !channel.enabled || !channel.config.botToken) return;
    const abort = new AbortController();
    store.setStatus(channel.id, 'running', '');
    // A successful poll clears only polling errors, not the error of a failed turn or send.
    let pollFailed = false;
    const done = pollTelegram({
      client: client(channel),
      signal: abort.signal,
      offset: channel.updateOffset,
      onOffset: (offset) => store.setOffset(channel.id, offset),
      onUpdate: (update) => onTelegramUpdate(channel.id, update),
      onStatus: (error) => {
        if (error || pollFailed)
          store.setStatus(channel.id, error ? 'error' : 'running', error.slice(0, 500));
        pollFailed = Boolean(error);
      },
      ...(options.minBackoffMs ? { minBackoffMs: options.minBackoffMs } : {}),
    });
    pollers.set(channel.id, { abort, done });
  };

  const apply = async (current: ChannelRecord, input: ChannelInput): Promise<ChannelRecord> => {
    const next: ChannelRecord = { ...current, config: { ...current.config } };
    if (input.name !== undefined) {
      if (typeof input.name !== 'string' || !input.name.trim() || input.name.length > 80)
        throw new ApiError(400, 'Название канала должно содержать от 1 до 80 символов.');
      next.name = input.name.trim();
    }
    if (input.workflowId !== undefined) next.workflowId = String(input.workflowId);
    if (input.enabled !== undefined) {
      if (typeof input.enabled !== 'boolean') throw new ApiError(400, 'Некорректные настройки канала.');
      next.enabled = input.enabled;
    }
    if (input.openingMessage !== undefined) {
      if (typeof input.openingMessage !== 'string' || input.openingMessage.length > MAX_TEXT)
        throw new ApiError(400, 'Приветствие должно быть не длиннее 4000 символов.');
      next.openingMessage = input.openingMessage.trim();
    }
    const config: ChannelConfig = next.config;
    if (input.botToken !== undefined && input.botToken !== '') {
      const token = typeof input.botToken === 'string' ? input.botToken.trim() : '';
      if (!TOKEN_RE.test(token)) throw new ApiError(400, 'Некорректный формат токена Telegram-бота.');
      if (token !== config.botToken) next.updateOffset = 0;
      config.botToken = token;
    }
    if (input.allowedChatIds !== undefined) {
      const ids = Array.isArray(input.allowedChatIds)
        ? input.allowedChatIds.map((item) => String(item).trim()).filter(Boolean)
        : null;
      if (!ids || ids.length > 100 || ids.some((item) => !/^-?\d{1,20}$/.test(item)))
        throw new ApiError(400, 'ID чатов должны быть числами (не более 100).');
      config.allowedChatIds = [...new Set(ids)];
    }
    if (input.locale !== undefined) config.locale = input.locale === 'en' ? 'en' : 'ru';
    if (input.historyTurns !== undefined) {
      if (!Number.isInteger(input.historyTurns) || input.historyTurns < 0 || input.historyTurns > 30)
        throw new ApiError(400, 'Глубина истории должна быть от 0 до 30 ходов.');
      config.historyTurns = input.historyTurns;
    }
    if (input.allowEmbed !== undefined) config.allowEmbed = input.allowEmbed === true;

    const info = await runner.describeWorkflow(next.workflowId);
    if (next.enabled || input.workflowId !== undefined) {
      if (!info) throw new ApiError(404, 'Выберите сохранённый граф для канала.');
      if (info.blocked) throw new ApiError(422, info.blocked);
    }
    if (next.type === 'telegram') {
      if (next.enabled && !config.botToken) throw new ApiError(400, 'Укажите токен Telegram-бота.');
      if (
        config.botToken &&
        store.listChannels().some((item) => item.id !== next.id && item.config.botToken === config.botToken)
      )
        throw new ApiError(409, 'Этот токен уже используется другим каналом.');
    }
    next.updatedAt = Date.now();
    next.lastError = '';
    next.status = next.enabled ? 'running' : 'stopped';
    return next;
  };

  const webChannel = (id: string): ChannelRecord => {
    const channel = store.getChannel(id);
    if (!channel || channel.type !== 'webchat' || !channel.enabled)
      throw new ApiError(404, 'Веб-чат не найден или отключён.');
    return channel;
  };
  const webKey = (key: unknown): string => {
    if (typeof key !== 'string' || !SESSION_KEY_RE.test(key))
      throw new ApiError(400, 'Некорректный ключ веб-чата.');
    return key;
  };
  const publicMessage = ({ id, role, text, createdAt }: MessageRecord): ChannelMessage => ({
    id,
    role,
    text,
    createdAt,
  });
  const webState = (channel: ChannelRecord, key: string, after: number) => ({
    messages: store
      .listMessages(
        channel.id,
        key,
        Math.max(after, store.getChat(channel.id, key)?.metadata.historyStartId ?? 0),
      )
      .map(publicMessage),
    pending: queues.has(`${channel.id}:${key}`),
  });
  const openWebChat = (channel: ChannelRecord, key: string): void => {
    if (store.getChat(channel.id, key)) return;
    if (store.countChats(channel.id) >= MAX_WEB_CHATS) store.deleteOldestChat(channel.id);
    resetChat(channel, key, `web ${key.slice(0, 6)}`);
  };

  return {
    list: (): ChannelView[] => store.listChannels().map(view),
    get: (id: string): ChannelView => view(require(id)),

    create: async (input: ChannelInput): Promise<ChannelView> => {
      if (input.type !== 'telegram' && input.type !== 'webchat')
        throw new ApiError(400, 'Тип канала: telegram или webchat.');
      if (store.listChannels().length >= 50) throw new ApiError(422, 'Достигнут лимит в 50 каналов.');
      const now = Date.now();
      const channel = await apply(
        {
          id: crypto.randomUUID(),
          name: '',
          type: input.type,
          workflowId: '',
          enabled: false,
          config: { botToken: '', allowedChatIds: [], locale: 'ru', historyTurns: 10, allowEmbed: true },
          openingMessage: '',
          status: 'stopped',
          lastError: '',
          updateOffset: 0,
          createdAt: now,
          updatedAt: now,
        },
        { ...input, name: input.name ?? '', workflowId: input.workflowId ?? '' },
      );
      store.saveChannel(channel);
      startPoller(channel);
      return view(store.getChannel(channel.id)!);
    },

    update: async (id: string, input: ChannelInput): Promise<ChannelView> => {
      const current = require(id);
      if (input.type !== undefined && input.type !== current.type)
        throw new ApiError(400, 'Тип канала нельзя изменить.');
      await apply(current, input);
      await stopPoller(id);
      // Re-read after stopping: the poller may have advanced the offset meanwhile.
      const next = await apply(require(id), input);
      store.saveChannel(next);
      startPoller(next);
      return view(store.getChannel(id)!);
    },

    remove: async (id: string): Promise<void> => {
      require(id);
      await stopPoller(id);
      store.deleteChannel(id);
    },

    test: async (id: string): Promise<{ ok: boolean; username?: string; error?: string }> => {
      const channel = require(id);
      if (channel.type === 'webchat') {
        const info = await runner.describeWorkflow(channel.workflowId);
        return info && !info.blocked
          ? { ok: true }
          : { ok: false, error: info?.blocked || tr('Связанный граф не найден.') };
      }
      try {
        const me = await client(channel).getMe();
        return { ok: true, ...(me.username ? { username: me.username } : {}) };
      } catch (error) {
        if (error instanceof ApiError) throw error;
        return { ok: false, error: error instanceof Error ? error.message : 'getMe failed' };
      }
    },

    sessions: (id: string): ChannelSessionView[] => {
      require(id);
      return store.listChats(id).map((chat) => ({
        externalChatId: chat.externalChatId,
        sessionId: chat.sessionId,
        title: chat.metadata.title ?? '',
        lastMessageAt: chat.lastMessageAt,
        lastMessage: store.listMessages(id, chat.externalChatId, 0, 1)[0]?.text.slice(0, 160) ?? '',
        messageCount: store.countMessages(id, chat.externalChatId),
      }));
    },

    /** Proactive or manual outbound message from the operator or automation. */
    sendToChat: async (id: string, chatId: string, text: string): Promise<ChannelMessage> => {
      const channel = require(id);
      const clean = typeof text === 'string' ? text.trim() : '';
      if (!clean || clean.length > MAX_TEXT)
        throw new ApiError(400, 'Сообщение должно содержать от 1 до 4000 символов.');
      const target = typeof chatId === 'string' ? chatId.trim() : '';
      if (!channel.enabled) throw new ApiError(409, 'Сначала включите канал.');
      const chat = target ? store.getChat(id, target) : undefined;
      if (channel.type === 'webchat') {
        if (!chat) throw new ApiError(404, 'Чат не найден.');
      } else {
        if (!/^-?\d{1,20}$/.test(target)) throw new ApiError(400, 'Укажите числовой ID чата Telegram.');
        const allowed = channel.config.allowedChatIds;
        if (allowed.length ? !allowed.includes(target) : !chat)
          throw new ApiError(403, 'Чат не в списке разрешённых и ещё не писал боту.');
        try {
          await client(channel).sendMessage(target, clean);
        } catch (error) {
          throw new ApiError(
            502,
            `Telegram: ${error instanceof Error ? error.message : 'sendMessage failed'}`,
          );
        }
        ensureChat(channel, target, target);
      }
      return publicMessage(store.addMessage(id, target, 'assistant', 'manual', clean));
    },

    webInfo: (id: string) => {
      const channel = webChannel(id);
      return {
        title: channel.name,
        openingMessage: channel.openingMessage,
        locale: channel.config.locale,
        allowEmbed: channel.config.allowEmbed,
      };
    },
    webStart: (id: string, key: unknown) => {
      const channel = webChannel(id);
      const session = webKey(key);
      openWebChat(channel, session);
      return webState(channel, session, 0);
    },
    webMessages: (id: string, key: unknown, after: number) => {
      const channel = webChannel(id);
      return webState(channel, webKey(key), Number.isSafeInteger(after) && after > 0 ? after : 0);
    },
    webSend: (id: string, key: unknown, text: unknown) => {
      const channel = webChannel(id);
      const session = webKey(key);
      const clean = typeof text === 'string' ? text.trim() : '';
      if (!clean || clean.length > MAX_TEXT)
        throw new ApiError(400, 'Сообщение должно содержать от 1 до 4000 символов.');
      const now = Date.now();
      const hits = (webHits.get(id) ?? []).filter((at) => now - at < 60_000);
      if (hits.length >= WEB_MESSAGES_PER_MINUTE)
        throw new ApiError(429, 'Слишком много сообщений. Подождите минуту.');
      const queueKey = `${id}:${session}`;
      if ((queues.get(queueKey)?.size ?? 0) >= MAX_PENDING_PER_CHAT)
        throw new ApiError(429, 'Подождите ответа на предыдущие сообщения.');
      webHits.set(id, [...hits, now]);
      openWebChat(channel, session);
      const stored = store.addMessage(id, session, 'user', 'user', clean);
      runWithLocale(channel.config.locale, () =>
        enqueue(queueKey, async () => {
          await runTurn(id, session, stored.id);
        }),
      );
      return publicMessage(stored);
    },

    /** Starts Telegram long polling. Only the long-running server calls this, never the CLI. */
    start: (): void => {
      if (started || lifetime.signal.aborted) return;
      started = true;
      for (const channel of store.listChannels()) startPoller(channel);
    },
    /** Resolves when no turn or outbound reply is in flight. */
    idle: async (): Promise<void> => {
      while (queues.size) await Promise.all([...queues.values()].map((queue) => queue.tail));
    },
    stop: async (): Promise<void> => {
      lifetime.abort();
      await Promise.all([...pollers.keys()].map(stopPoller));
      await Promise.all([...queues.values()].map((queue) => queue.tail));
      started = false;
    },
  };
}

export type ChannelManager = ReturnType<typeof createChannelManager>;
