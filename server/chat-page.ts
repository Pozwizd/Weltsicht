/** Self-contained web chat page and embed widget. No external assets. */

const TEXT = {
  ru: {
    newChat: 'Новый разговор',
    placeholder: 'Напишите сообщение…',
    send: 'Отправить',
    typing: 'Печатает…',
    unavailable: 'Чат сейчас недоступен.',
    log: 'Диалог',
  },
  en: {
    newChat: 'New chat',
    placeholder: 'Type a message…',
    send: 'Send',
    typing: 'Typing…',
    unavailable: 'The chat is unavailable right now.',
    log: 'Conversation',
  },
};

/** JSON that is safe to place inside an inline script. */
const scriptJson = (value: unknown) =>
  JSON.stringify(value).replace(
    /[<>&\u2028\u2029]/g,
    (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'),
  );

const escapeHtml = (value: string) => value.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

export function chatPage(input: {
  channelId: string;
  title: string;
  locale: 'ru' | 'en';
  nonce: string;
}): string {
  return `<!doctype html>
<html lang="${input.locale}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(input.title)}</title>
<style nonce="${input.nonce}">
*{box-sizing:border-box}
html,body{margin:0;height:100%;background:#121714;color:#e2ecdb;font:15px/1.45 system-ui,sans-serif}
main{display:flex;flex-direction:column;height:100dvh;max-width:760px;margin:0 auto}
header{display:flex;gap:8px;align-items:center;padding:10px 14px;border-bottom:1px solid #314229}
h1{flex:1;margin:0;font-size:16px;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
button{border:1px solid #415638;border-radius:8px;background:#1a251c;color:inherit;padding:7px 12px;font:inherit;cursor:pointer}
button:disabled{opacity:.5;cursor:default}
#log{flex:1;overflow-y:auto;padding:14px;display:flex;flex-direction:column;gap:10px}
.msg{max-width:85%;padding:9px 13px;border-radius:14px;white-space:pre-wrap;overflow-wrap:anywhere}
.assistant{align-self:flex-start;background:#223224}
.user{align-self:flex-end;background:#c6e991;color:#14200f}
.system{align-self:center;color:#e7c381;font-size:13px}
#state{min-height:20px;padding:0 16px;color:#9bb38b;font-size:12px}
form{display:flex;gap:8px;padding:10px 14px 14px}
textarea{flex:1;resize:none;border:1px solid #415638;border-radius:10px;background:#0f1610;color:inherit;padding:9px 12px;font:inherit}
</style>
</head>
<body>
<main>
<header><h1>${escapeHtml(input.title)}</h1><button type="button" id="lang"></button><button type="button" id="new"></button></header>
<div id="log" role="log" aria-live="polite"></div>
<div id="state" role="status"></div>
<form><textarea id="text" rows="2" maxlength="4000"></textarea><button type="submit" id="send"></button></form>
</main>
<script nonce="${input.nonce}">
(() => {
  const channel = ${scriptJson(input.channelId)};
  const TEXT = ${scriptJson(TEXT)};
  const base = '/api/public/chat/' + encodeURIComponent(channel);
  const $ = (id) => document.getElementById(id);
  const store = {
    get: (k) => { try { return localStorage.getItem(k); } catch { return null; } },
    set: (k, v) => { try { localStorage.setItem(k, v); } catch {} },
  };
  const wanted = new URLSearchParams(location.search).get('lang') || store.get('weltsicht.chat.lang');
  let locale = wanted === 'en' || wanted === 'ru' ? wanted : ${scriptJson(input.locale)};
  const keyName = 'weltsicht.chat.' + channel;
  const newKey = () => Array.from(crypto.getRandomValues(new Uint8Array(24)), (b) => b.toString(16).padStart(2, '0')).join('');
  let key = store.get(keyName) || newKey();
  store.set(keyName, key);
  let last = 0, timer = 0, generation = 0, sending = false;

  const labels = () => {
    const t = TEXT[locale];
    document.documentElement.lang = locale;
    $('new').textContent = t.newChat;
    $('send').textContent = t.send;
    $('text').placeholder = t.placeholder;
    $('text').setAttribute('aria-label', t.placeholder);
    $('log').setAttribute('aria-label', t.log);
    $('lang').textContent = locale === 'ru' ? 'EN' : 'RU';
  };
  const show = (message) => {
    if (message.id <= last) return;
    last = message.id;
    const bubble = document.createElement('div');
    bubble.className = 'msg ' + message.role;
    bubble.textContent = message.text;
    $('log').append(bubble);
    $('log').scrollTop = $('log').scrollHeight;
  };
  const call = async (path, body) => {
    const response = await fetch(base + path, {
      method: body ? 'POST' : 'GET',
      headers: { 'x-weltsicht-locale': locale, ...(body ? { 'content-type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error);
    return data;
  };
  const render = (state) => {
    state.messages.forEach(show);
    $('state').textContent = state.pending ? TEXT[locale].typing : '';
  };
  const schedule = (ms) => {
    clearTimeout(timer);
    timer = setTimeout(poll, ms);
  };
  const poll = async () => {
    const mine = generation;
    try {
      const state = await call('/messages?session=' + key + '&after=' + last);
      if (mine !== generation) return;
      render(state);
      schedule(state.pending ? 900 : 4000);
    } catch (error) {
      if (mine !== generation) return;
      $('state').textContent = error.message || TEXT[locale].unavailable;
      schedule(5000);
    }
  };
  const start = async () => {
    const mine = ++generation;
    clearTimeout(timer);
    last = 0;
    $('log').replaceChildren();
    $('state').textContent = '';
    try {
      const state = await call('/start', { session: key });
      if (mine !== generation) return;
      render(state);
      schedule(state.pending ? 900 : 4000);
    } catch (error) {
      $('state').textContent = error.message || TEXT[locale].unavailable;
    }
  };

  document.querySelector('form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const text = $('text').value.trim();
    if (!text || sending) return;
    sending = true;
    $('send').disabled = true;
    try {
      await call('/messages', { session: key, text });
      $('text').value = '';
      await poll();
    } catch (error) {
      $('state').textContent = error.message || TEXT[locale].unavailable;
    } finally {
      sending = false;
      $('send').disabled = false;
    }
  });
  $('text').addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      document.querySelector('form').requestSubmit();
    }
  });
  $('new').addEventListener('click', () => {
    key = newKey();
    store.set(keyName, key);
    start();
  });
  $('lang').addEventListener('click', () => {
    locale = locale === 'ru' ? 'en' : 'ru';
    store.set('weltsicht.chat.lang', locale);
    labels();
  });
  labels();
  start();
})();
</script>
</body>
</html>`;
}

/** <script src=".../chat/widget.js" data-channel="ID"></script> adds a floating chat button. */
export const CHAT_WIDGET = `(() => {
  const script = document.currentScript;
  const channel = script && script.dataset.channel;
  if (!channel) return;
  const src = new URL('/chat/' + encodeURIComponent(channel), script.src);
  if (script.dataset.lang) src.searchParams.set('lang', script.dataset.lang);
  const button = document.createElement('button');
  button.type = 'button';
  button.textContent = '💬';
  button.setAttribute('aria-label', 'Chat');
  button.setAttribute('aria-expanded', 'false');
  button.style.cssText = 'position:fixed;right:20px;bottom:20px;width:56px;height:56px;border:0;border-radius:50%;background:#c6e991;font-size:24px;cursor:pointer;z-index:2147483000;box-shadow:0 6px 24px #0006';
  let frame;
  button.addEventListener('click', () => {
    if (!frame) {
      frame = document.createElement('iframe');
      frame.src = src.href;
      frame.title = 'Chat';
      frame.style.cssText = 'position:fixed;right:20px;bottom:88px;width:min(380px,calc(100vw - 40px));height:min(560px,calc(100vh - 110px));border:1px solid #314229;border-radius:14px;z-index:2147483000;box-shadow:0 20px 60px #0008;display:none';
      document.body.append(frame);
    }
    const open = frame.style.display === 'none';
    frame.style.display = open ? 'block' : 'none';
    button.setAttribute('aria-expanded', String(open));
  });
  document.body.append(button);
})();
`;
