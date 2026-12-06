import express from 'express';
import { store, uid, now } from './store.js';
import { testConnections, sendTestEmail, testDiscordAccount } from './engine.js';
import { syncRuntime, makeDemoMessage, isDemoRunning, isDiscordReady, connectedAccountCount, restartAccount, stopDiscord, startDiscord } from './discord.js';
import { proxyInfo, resetProxy, getDispatcher } from './proxy.js';
import { retryNow } from './queue.js';

export const api = express.Router();
const json = (res, data) => res.json({ ok: true, data });

api.get('/bootstrap', (req, res) => {
  json(res, {
    settings: store.get('settings'),
    accounts: store.get('accounts'),
    rules: store.get('rules'),
    replacements: store.get('replacements'),
    whitelist: store.get('whitelist'),
    logs: store.get('logs').slice(0, 400),
    emailHistory: store.get('emailHistory').slice(0, 200),
    stats: store.get('stats'),
    runtime: { demo: isDemoRunning(), discord: isDiscordReady(), connectedAccounts: connectedAccountCount() },
    serverTime: now(),
  });
});

api.get('/stats', (req, res) => json(res, store.get('stats')));

api.get('/logs', (req, res) => {
  const { level, source, q, limit } = req.query;
  let list = store.get('logs');
  if (level && level !== 'all') list = list.filter((x) => x.level === level);
  if (source && source !== 'all') list = list.filter((x) => x.source === source);
  if (q) {
    const needle = String(q).toLowerCase();
    list = list.filter((x) => `${x.message} ${x.source}`.toLowerCase().includes(needle));
  }
  json(res, list.slice(0, Math.min(Number(limit) || 300, 2000)));
});

api.get('/email-history', (req, res) => {
  const { status, q, limit } = req.query;
  let list = store.get('emailHistory');
  if (status && status !== 'all') list = list.filter((x) => x.status === status);
  if (q) {
    const needle = String(q).toLowerCase();
    list = list.filter((x) => `${x.subject} ${x.to.join(' ')} ${x.preview} ${x.author}`.toLowerCase().includes(needle));
  }
  json(res, list.slice(0, Math.min(Number(limit) || 300, 1000)));
});

function crud(path, collection, extraValidate = () => ({})) {
  api.get(`/${path}`, (req, res) => json(res, store.get(collection)));
  api.post(`/${path}`, (req, res) => {
    const item = { ...req.body, ...extraValidate(req.body), createdAt: now(), updatedAt: now() };
    if (!item.id) item.id = uid(path.slice(0, 3));
    json(res, store.add(collection, item));
  });
  api.put(`/${path}/:id`, (req, res) => {
    const updated = store.update(collection, req.params.id, { ...req.body, updatedAt: now() });
    if (!updated) return res.status(404).json({ ok: false, error: '记录不存在' });
    json(res, updated);
  });
  api.delete(`/${path}/:id`, (req, res) => json(res, { removed: store.remove(collection, req.params.id) }));
}

/* Discord 账户（多账户）+ Telegram / Email 目标（多对多） */
function accountCollection(path, getter, setter, normalize) {
  api.get(`/${path}`, (req, res) => json(res, getter()));
  api.post(`/${path}`, (req, res) => {
    const item = { id: uid(path.replace(/s$/, '').slice(0, 3)), ...normalize(req.body), createdAt: now() };
    setter([item, ...getter()]);
    syncRuntime();
    json(res, item);
  });
  api.put(`/${path}/:id`, (req, res) => {
    const list = getter();
    const idx = list.findIndex((x) => x.id === req.params.id);
    if (idx === -1) return res.status(404).json({ ok: false, error: '记录不存在' });
    list[idx] = { ...list[idx], ...normalize(req.body), updatedAt: now() };
    setter(list);
    syncRuntime();
    json(res, list[idx]);
  });
  api.delete(`/${path}/:id`, (req, res) => {
    const list = getter().filter((x) => x.id !== req.params.id);
    setter(list);
    // 清理其它账户/规则中对该目标的引用
    const acc = store.get('accounts');
    acc.discordAccounts.forEach((a) => {
      a.telegramTargets = (a.telegramTargets || []).filter((id) => id !== req.params.id);
      a.emailTargets = (a.emailTargets || []).filter((id) => id !== req.params.id);
    });
    store.set('accounts', acc);
    syncRuntime();
    json(res, { removed: true });
  });
}

accountCollection('discord-accounts',
  () => store.get('accounts').discordAccounts,
  (list) => { const a = store.get('accounts'); store.set('accounts', { ...a, discordAccounts: list }); },
  (b) => ({
    name: b.name || '未命名账户', token: b.token || '', guildId: b.guildId || '',
    tokenType: b.tokenType === 'user' ? 'user' : 'bot',
    enabled: b.enabled !== false, status: b.status || 'offline', lastSync: b.lastSync || null,
    telegramTargets: Array.isArray(b.telegramTargets) ? b.telegramTargets : [],
    emailTargets: Array.isArray(b.emailTargets) ? b.emailTargets : [],
  }));

accountCollection('telegram-targets',
  () => store.get('accounts').telegram.targets,
  (list) => { const a = store.get('accounts'); store.set('accounts', { ...a, telegram: { ...a.telegram, targets: list } }); },
  (b) => ({ name: b.name || '未命名目标', chatId: b.chatId || '', enabled: b.enabled !== false }));

accountCollection('email-targets',
  () => store.get('accounts').email.targets,
  (list) => { const a = store.get('accounts'); store.set('accounts', { ...a, email: { ...a.email, targets: list } }); },
  (b) => ({ name: b.name || '未命名收件人', address: b.address || '', enabled: b.enabled !== false }));

api.patch('/discord-accounts/:id/toggle', (req, res) => {
  const acc = store.get('accounts');
  const list = acc.discordAccounts.map((a) => a.id === req.params.id ? { ...a, enabled: !a.enabled } : a);
  store.set('accounts', { ...acc, discordAccounts: list });
  syncRuntime();
  json(res, list.find((a) => a.id === req.params.id));
});

api.post('/discord-accounts/:id/test', async (req, res) => {
  const da = store.get('accounts').discordAccounts.find((a) => a.id === req.params.id);
  if (!da) return res.status(404).json({ ok: false, error: '账户不存在' });
  json(res, await testDiscordAccount(da.token, da.tokenType));
});

api.post('/discord-accounts/:id/restart', (req, res) => {
  const da = store.get('accounts').discordAccounts.find((a) => a.id === req.params.id);
  if (!da) return res.status(404).json({ ok: false, error: '账户不存在' });
  json(res, { restarted: restartAccount(da.id) });
});

api.post('/accounts/restart-all', (req, res) => {
  stopDiscord();
  startDiscord();
  store.log('info', 'system', '已重启全部 Discord 账户连接');
  json(res, { restarted: true });
});

api.get('/proxy', (req, res) => json(res, proxyInfo()));
api.post('/proxy/test', async (req, res) => {
  try {
    const res2 = await fetch('https://discord.com/api/v10/gateway', { dispatcher: getDispatcher(), signal: AbortSignal.timeout(10000) });
    json(res, { ok: res2.ok, detail: res2.ok ? `代理连通，HTTP ${res2.status}` : `HTTP ${res2.status}`, info: proxyInfo() });
  } catch (err) { res.status(400).json({ ok: false, error: err.message, info: proxyInfo() }); }
});

crud('rules', 'rules', (b) => ({
  name: b.name || '未命名规则',
  enabled: b.enabled !== false,
  priority: Number(b.priority) || 0,
  sourceChannels: Array.isArray(b.sourceChannels) ? b.sourceChannels : ['*'],
  sourceAccounts: Array.isArray(b.sourceAccounts) ? b.sourceAccounts : [],
  channelIds: Array.isArray(b.channelIds) ? b.channelIds : [],
  keywords: Array.isArray(b.keywords) ? b.keywords : [],
  excludeKeywords: Array.isArray(b.excludeKeywords) ? b.excludeKeywords : [],
  fromUsers: Array.isArray(b.fromUsers) ? b.fromUsers : [],
  telegramChats: Array.isArray(b.telegramChats) ? b.telegramChats : [],
  emailRecipients: Array.isArray(b.emailRecipients) ? b.emailRecipients : [],
  hits: Number(b.hits) || 0,
}));

crud('replacements', 'replacements', (b) => ({
  name: b.name || '未命名替换',
  enabled: b.enabled !== false,
  mode: b.mode === 'text' ? 'text' : 'regex',
  order: Number(b.order) || 1,
  scope: b.scope || 'all',
}));

crud('whitelist', 'whitelist', (b) => ({
  type: ['user', 'role', 'channel', 'keyword', 'whitelist_user', 'blacklist_user', 'bot', 'blacklist_bot'].includes(b.type) ? b.type : 'user',
  enabled: b.enabled !== false,
}));

api.patch('/rules/:id/toggle', (req, res) => {
  const rule = store.get('rules').find((r) => r.id === req.params.id);
  if (!rule) return res.status(404).json({ ok: false, error: '规则不存在' });
  json(res, store.update('rules', rule.id, { enabled: !rule.enabled }));
});

api.put('/settings', (req, res) => {
  const updated = { ...store.get('settings'), ...req.body };
  store.set('settings', updated);
  resetProxy();
  syncRuntime();
  store.log('info', 'system', '全局设置已更新');
  json(res, updated);
});

api.put('/accounts', (req, res) => {
  const current = store.get('accounts');
  const merged = { ...current };
  for (const key of ['discord', 'telegram', 'email']) {
    merged[key] = { ...current[key], ...(req.body[key] || {}) };
    if (key === 'email' && Array.isArray(merged.email.recipients) && merged.email.recipients.length === 0 && merged.email.targets?.length) {
      merged.email.recipients = merged.email.targets.filter((t) => t.enabled).map((t) => t.address);
    }
  }
  store.set('accounts', merged);
  syncRuntime();
  store.log('info', 'system', '账户配置已更新');
  json(res, merged);
});

api.post('/accounts/test', async (req, res) => {
  try { json(res, await testConnections()); }
  catch (err) { res.status(500).json({ ok: false, error: err.message }); }
});

api.post('/email/test', async (req, res) => {
  try {
    const result = await sendTestEmail(req.body?.to);
    if (!result.ok) return res.status(400).json({ ok: false, error: result.error });
    json(res, result);
  } catch (err) { res.status(500).json({ ok: false, error: err.message }); }
});

api.post('/demo/trigger', async (req, res) => {
  const { makeDemoMessage } = await import('./discord.js');
  const { processMessage } = await import('./engine.js');
  const msg = makeDemoMessage(now());
  if (req.body?.content) msg.content = req.body.content;
  const result = await processMessage(msg);
  json(res, { message: msg, result });
});

api.post('/maintenance/clear-logs', (req, res) => {
  store.set('logs', []);
  store.log('info', 'system', '日志已清空');
  json(res, { ok: true });
});

api.post('/maintenance/clear-email-history', (req, res) => {
  store.set('emailHistory', []);
  store.log('info', 'system', '邮件历史已清空');
  json(res, { ok: true });
});

api.get('/config/export', (req, res) => {
  res.setHeader('Content-Disposition', `attachment; filename="drh-config-${new Date().toISOString().slice(0, 10)}.json"`);
  json(res, store.exportConfig());
});

api.post('/config/import', (req, res) => {
  try {
    store.importConfig(req.body);
    resetProxy();
    syncRuntime();
    store.log('info', 'system', '配置已导入并生效');
    json(res, { imported: true });
  } catch (err) { res.status(400).json({ ok: false, error: err.message }); }
});

api.post('/maintenance/backup', (req, res) => {
  try { json(res, { file: store.backup() }); }
  catch (err) { res.status(500).json({ ok: false, error: err.message }); }
});

api.get('/maintenance/backups', (req, res) => json(res, store.listBackups()));

api.get('/queue', (req, res) => json(res, {
  items: store.getQueue(Number(req.query.limit) || 200),
  stats: store.queueStats(),
}));

api.post('/queue/:id/retry', async (req, res) => {
  try { json(res, await retryNow(req.params.id)); }
  catch (err) { res.status(500).json({ ok: false, error: err.message }); }
});

api.delete('/queue/dead', (req, res) => json(res, { removed: store.clearDeadQueue() }));

api.delete('/queue/:id', (req, res) => json(res, { removed: store.removeQueue(req.params.id) }));

api.get('/events', (req, res) => {
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();
  res.write(`event: hello\ndata: ${JSON.stringify({ ts: now() })}\n\n`);
  const unsubscribe = store.onChange((type) => {
    res.write(`event: change\ndata: ${JSON.stringify({ type, ts: now() })}\n\n`);
  });
  const beat = setInterval(() => res.write(': ping\n\n'), 20000);
  req.on('close', () => { clearInterval(beat); unsubscribe(); });
});
