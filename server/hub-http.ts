import type { IncomingMessage, ServerResponse } from 'node:http';
import type { ChannelInput } from '../shared/channel.js';
import type { ChannelManager } from './channels/manager.js';
import { CHAT_WIDGET, chatPage } from './chat-page.js';
import { ApiError } from './errors.js';

type HubContext = {
  request: IncomingMessage;
  response: ServerResponse;
  url: URL;
  parts: string[];
  channels: ChannelManager;
  body: () => Promise<Record<string, unknown>>;
  drain: () => Promise<unknown>;
  send: (status: number, value: unknown) => void;
};

function chatRoutes({ request, response, parts, url, channels }: HubContext): boolean {
  if (parts[0] !== 'chat' || parts.length !== 2) return false;
  if (request.method !== 'GET') throw new ApiError(405, 'Метод не поддерживается.');
  if (parts[1] === 'widget.js') {
    response.writeHead(200, {
      'content-type': 'text/javascript; charset=utf-8',
      'cache-control': 'no-cache',
      'x-content-type-options': 'nosniff',
    });
    response.end(CHAT_WIDGET);
    return true;
  }
  const info = channels.webInfo(parts[1]);
  const lang = url.searchParams.get('lang');
  const locale = lang === 'en' || lang === 'ru' ? lang : info.locale;
  const nonce = crypto.randomUUID().replace(/-/g, '');
  response.writeHead(200, {
    'content-type': 'text/html; charset=utf-8',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'no-referrer',
    'content-security-policy': `default-src 'none'; connect-src 'self'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; base-uri 'none'; form-action 'none'; frame-ancestors ${info.allowEmbed ? '*' : "'none'"}`,
  });
  response.end(chatPage({ channelId: parts[1], title: info.title, locale, nonce }));
  return true;
}

/** Routes of live channels and the public web chat. Returns false when the path is not ours. */
export async function handleHubRoutes(context: HubContext): Promise<boolean> {
  const { request, url, parts, channels, body, drain, send } = context;
  if (chatRoutes(context)) return true;
  if (parts[0] !== 'api') return false;
  const method = request.method;
  const done = (status: number, value: unknown) => {
    send(status, value);
    return true;
  };

  if (parts[1] === 'public' && parts[2] === 'chat' && parts.length === 5) {
    const id = parts[3];
    if (parts[4] === 'info' && method === 'GET') return done(200, channels.webInfo(id));
    if (parts[4] === 'start' && method === 'POST')
      return done(200, channels.webStart(id, (await body())['session']));
    if (parts[4] === 'messages' && method === 'GET')
      return done(
        200,
        channels.webMessages(id, url.searchParams.get('session'), Number(url.searchParams.get('after') ?? 0)),
      );
    if (parts[4] === 'messages' && method === 'POST') {
      const data = await body();
      return done(202, channels.webSend(id, data['session'], data['text']));
    }
  }

  if (parts[1] === 'channels') {
    if (parts.length === 2 && method === 'GET') return done(200, channels.list());
    if (parts.length === 2 && method === 'POST')
      return done(201, await channels.create((await body()) as ChannelInput));
    if (parts.length === 3 && method === 'GET') return done(200, channels.get(parts[2]));
    if (parts.length === 3 && method === 'PATCH')
      return done(200, await channels.update(parts[2], (await body()) as ChannelInput));
    if (parts.length === 3 && method === 'DELETE') {
      await drain();
      await channels.remove(parts[2]);
      return done(200, { ok: true });
    }
    if (parts.length === 4 && parts[3] === 'test' && method === 'POST') {
      await drain();
      return done(200, await channels.test(parts[2]));
    }
    if (parts.length === 4 && parts[3] === 'sessions' && method === 'GET')
      return done(200, channels.sessions(parts[2]));
    if (parts.length === 4 && parts[3] === 'send' && method === 'POST') {
      const data = await body();
      return done(
        200,
        await channels.sendToChat(parts[2], String(data['chatId'] ?? ''), String(data['text'] ?? '')),
      );
    }
  }

  return false;
}
