/** Minimal Telegram Bot API client and long-polling loop on the built-in fetch. */

export type TelegramUpdate = {
  update_id: number;
  message?: {
    text?: string;
    chat: { id: number; type?: string; title?: string; username?: string; first_name?: string };
  };
};

export class TelegramError extends Error {
  constructor(
    readonly code: number,
    message: string,
    readonly retryAfter = 0,
  ) {
    super(message);
  }
}

export const TELEGRAM_MESSAGE_LIMIT = 4096;
const POLL_SECONDS = 25;

export function splitTelegramText(text: string, limit = TELEGRAM_MESSAGE_LIMIT): string[] {
  const chunks: string[] = [];
  let rest = text;
  while (rest.length > limit) {
    let cut = rest.lastIndexOf('\n', limit);
    if (cut < limit / 2) cut = rest.lastIndexOf(' ', limit);
    if (cut < limit / 2) cut = limit;
    // Never cut a surrogate pair in half.
    const code = rest.charCodeAt(cut - 1);
    if (code >= 0xd800 && code <= 0xdbff) cut -= 1;
    chunks.push(rest.slice(0, cut));
    rest = rest.slice(cut).replace(/^\n/, '');
  }
  if (rest) chunks.push(rest);
  return chunks;
}

export function createTelegramClient(token: string, fetchImpl: typeof fetch = fetch) {
  const redact = (text: string) => text.split(token).join('***');

  const call = async <T>(
    method: string,
    params: Record<string, unknown>,
    signal?: AbortSignal,
  ): Promise<T> => {
    const timeout = AbortSignal.timeout(method === 'getUpdates' ? (POLL_SECONDS + 10) * 1000 : 15000);
    let data: {
      ok?: boolean;
      result?: unknown;
      error_code?: number;
      description?: string;
      parameters?: { retry_after?: number };
    };
    let status = 0;
    try {
      const response = await fetchImpl(`https://api.telegram.org/bot${token}/${method}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(params),
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      });
      status = response.status;
      data = (await response.json()) as typeof data;
    } catch (error) {
      // Fetch errors may quote the request URL, which contains the token.
      throw new TelegramError(status, redact(error instanceof Error ? error.message : 'Network error'));
    }
    if (!data.ok)
      throw new TelegramError(
        data.error_code ?? status,
        redact(data.description ?? 'Telegram API error'),
        data.parameters?.retry_after ?? 0,
      );
    return data.result as T;
  };

  return {
    getMe: (signal?: AbortSignal) =>
      call<{ id: number; username?: string; first_name?: string }>('getMe', {}, signal),
    getUpdates: (offset: number, signal: AbortSignal) =>
      call<TelegramUpdate[]>(
        'getUpdates',
        { offset, timeout: POLL_SECONDS, allowed_updates: ['message'] },
        signal,
      ),
    sendMessage: async (chatId: string, text: string): Promise<void> => {
      for (const chunk of splitTelegramText(text))
        await call('sendMessage', { chat_id: chatId, text: chunk });
    },
    sendTyping: (chatId: string) => call('sendChatAction', { chat_id: chatId, action: 'typing' }),
  };
}

export type TelegramClient = ReturnType<typeof createTelegramClient>;

const sleep = (ms: number, signal: AbortSignal) =>
  new Promise<void>((done) => {
    if (signal.aborted) return done();
    const finish = () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', finish);
      done();
    };
    const timer = setTimeout(finish, ms);
    signal.addEventListener('abort', finish, { once: true });
  });

/**
 * Runs getUpdates until the signal aborts. Network and API errors are reported through
 * onStatus and retried with backoff; the loop itself never rejects.
 */
export async function pollTelegram(options: {
  client: TelegramClient;
  signal: AbortSignal;
  offset: number;
  onOffset: (offset: number) => void;
  onUpdate: (update: TelegramUpdate) => void;
  onStatus: (error: string) => void;
  minBackoffMs?: number;
}): Promise<void> {
  const { client, signal } = options;
  const min = options.minBackoffMs ?? 1000;
  let offset = options.offset;
  let backoff = min;
  while (!signal.aborted) {
    try {
      const updates = await client.getUpdates(offset, signal);
      if (signal.aborted) return;
      options.onStatus('');
      backoff = min;
      for (const update of updates) {
        offset = update.update_id + 1;
        options.onOffset(offset);
        try {
          options.onUpdate(update);
        } catch (error) {
          options.onStatus(error instanceof Error ? error.message : 'Update handling failed');
        }
      }
      // A real long poll blocks server side; this only guards against a tight loop on empty replies.
      if (!updates.length) await sleep(50, signal);
    } catch (error) {
      if (signal.aborted) return;
      const failure = error instanceof TelegramError ? error : undefined;
      try {
        options.onStatus(error instanceof Error ? error.message : 'Polling failed');
      } catch {
        return;
      }
      // A rejected token will not fix itself, so retry rarely.
      const fatal = failure?.code === 401 || failure?.code === 404;
      await sleep(fatal ? min * 60 : Math.max(backoff, (failure?.retryAfter ?? 0) * 1000), signal);
      backoff = Math.min(backoff * 2, min * 30);
    }
  }
}
