import { store, now } from './store.js';
import { sendTelegram, sendEmail, log } from './engine.js';

let timer = null;
let running = false;
const MAX_BACKOFF_MS = 30 * 60 * 1000;

async function deliver(job) {
  const payload = JSON.parse(job.payload || '{}');
  if (job.kind === 'telegram') return sendTelegram(payload.text, payload.chatId);
  if (job.kind === 'email') return sendEmail(payload.subject, payload.text, payload.recipients);
  if (job.kind === 'attachment') {
    const { downloadBuffer, sendPhoto, sendDocument } = await import('./telegram-media.js');
    const token = store.get('accounts').telegram.botToken;
    if (!token) return { ok: false, error: '未配置 Telegram Bot Token' };
    const buf = await downloadBuffer(payload.url);
    const isImage = /image\//i.test(payload.contentType || '') || /\.(png|jpe?g|gif|webp)$/i.test(payload.name || '');
    return isImage
      ? sendPhoto(token, payload.chatId, buf, payload.name, payload.text || '')
      : sendDocument(token, payload.chatId, buf, payload.name, payload.text || '');
  }
  return { ok: false, error: `未知任务类型 ${job.kind}` };
}

export async function retryJob(job) {
  let result;
  try { result = await deliver(job); }
  catch (err) { result = { ok: false, error: err.message }; }

  if (result.ok) {
    store.removeQueue(job.id);
    if (job.kind === 'telegram' || job.kind === 'attachment') store.bump('tgOk');
    else store.bump('mailOk');
    log('info', 'queue', `重试成功，任务 ${job.id}（${job.kind}）已投递`);
    return true;
  }

  const attempts = (job.attempts || 0) + 1;
  const max = Math.max(1, Number(store.get('settings').retryCount) || 2);
  const dead = attempts > max;
  const backoff = Math.min(30000 * 2 ** (attempts - 1), MAX_BACKOFF_MS);
  store.updateQueue(job.id, {
    attempts,
    status: dead ? 'dead' : 'pending',
    next_at: now() + backoff,
    last_error: String(result.error || '').slice(0, 500),
  });
  log(dead ? 'error' : 'warn', 'queue', `任务 ${job.id} 第 ${attempts} 次重试失败${dead ? '，已进入死信箱' : ''}：${result.error}`);
  return false;
}

export async function retryNow(id) {
  const job = store.getQueue(1000).find((j) => j.id === id);
  if (!job) return { ok: false, error: '任务不存在' };
  const ok = await retryJob(job);
  return { ok, status: store.getQueue(1000).find((j) => j.id === id)?.status || 'removed' };
}

async function tick() {
  if (running) return;
  running = true;
  try {
    const settings = store.get('settings');
    if (settings.demoMode) return;
    for (let i = 0; i < 5; i++) {
      const job = store.nextQueueJob();
      if (!job) break;
      await retryJob(job);
    }
  } catch (err) {
    log('error', 'queue', `重试 Worker 异常: ${err.message}`);
  } finally {
    running = false;
  }
}

export function startQueueWorker() {
  if (timer) return;
  timer = setInterval(tick, 15000);
  timer.unref?.();
  log('info', 'queue', '持久化重试 Worker 已启动（每 15 秒扫描）');
}

export function stopQueueWorker() {
  if (timer) clearInterval(timer);
  timer = null;
}
