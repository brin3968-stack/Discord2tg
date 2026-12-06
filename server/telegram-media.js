import { getDispatcher } from './proxy.js';
import { store } from './store.js';

function safeCaption(text, max = 1000) {
  let s = String(text || '').replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim();
  return s.length > max ? s.slice(0, max - 3) + '...' : s;
}

async function call(token, method, body, isForm = false) {
  const url = `https://api.telegram.org/bot${token}/${method}`;
  const res = await fetch(url, {
    method: 'POST',
    headers: isForm ? undefined : { 'Content-Type': 'application/json' },
    body: isForm ? body : JSON.stringify(body),
    dispatcher: getDispatcher(),
    signal: AbortSignal.timeout(60000),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.ok === false) return { ok: false, error: data.description || `HTTP ${res.status}` };
  return { ok: true, result: data.result };
}

export async function sendPhoto(token, chatId, buffer, filename, caption = '') {
  const form = new FormData();
  form.append('chat_id', String(chatId));
  form.append('photo', new Blob([buffer]), filename || 'image.jpg');
  const cap = safeCaption(caption);
  if (cap) form.append('caption', cap);
  const r = await call(token, 'sendPhoto', form, true);
  return r.ok ? { ok: true, messageId: r.result?.message_id } : r;
}

export async function sendDocument(token, chatId, buffer, filename, caption = '') {
  const form = new FormData();
  form.append('chat_id', String(chatId));
  form.append('document', new Blob([buffer]), filename || 'file.bin');
  const cap = safeCaption(caption);
  if (cap) form.append('caption', cap);
  const r = await call(token, 'sendDocument', form, true);
  return r.ok ? { ok: true, messageId: r.result?.message_id } : r;
}

export async function downloadBuffer(url) {
  const res = await fetch(url, { dispatcher: getDispatcher(), signal: AbortSignal.timeout(60000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  const max = (Number(store.get('settings').maxAttachmentMB) || 50) * 1024 * 1024;
  if (buf.length > max) throw new Error(`附件超过 ${Math.round(max / 1048576)}MB 限制`);
  return buf;
}
