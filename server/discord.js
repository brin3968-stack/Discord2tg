import { Client, GatewayIntentBits, Events } from 'discord.js';
import selfbot from 'discord.js-selfbot-v13';
import { store, now } from './store.js';
import { processMessage, log } from './engine.js';
import { getAgent } from './proxy.js';

const UserClient = selfbot.Client;

const clients = new Map(); // discordAccountId -> { client, ready }
let demoTimer = null;

const demoSources = [
  { channel: '订单播报', channelId: 'demo_orders', author: '订单机器人', authorId: 'demo_bot', roles: [] },
  { channel: '运维告警', channelId: 'demo_ops', author: 'monitor#4021', authorId: 'demo_monitor', roles: [] },
  { channel: '客服工单', channelId: 'demo_support', author: '小美#1180', authorId: 'demo_support', roles: [] },
  { channel: '综合讨论', channelId: 'demo_general', author: 'warren#0001', authorId: 'demo_warren', roles: ['管理员'] },
  { channel: '订单播报', channelId: 'demo_orders', author: '支付助手', authorId: 'demo_pay', roles: [] },
];

const demoContents = [
  () => `订单 #DK${Math.floor(10000 + Math.random() * 89999)} 支付成功，金额 ¥${(Math.random() * 800 + 20).toFixed(2)}，联系电话 13812345678`,
  () => `告警：API 网关 P95 延迟异常，当前 ${Math.floor(600 + Math.random() * 900)}ms，节点 node-${Math.floor(Math.random() * 8)}`,
  () => `用户申请退款 refund，工单 #T${Math.floor(1000 + Math.random() * 8999)}，邮箱 buyer${Math.floor(Math.random() * 999)}@example.com`,
  () => `error: 数据库连接池耗尽，已自动重试 ${Math.floor(1 + Math.random() * 4)} 次`,
  () => `订单 #DK${Math.floor(10000 + Math.random() * 89999)} 已发货，微信支付渠道`,
  () => '大家午饭吃什么？',
  () => `新订单 payment received from WeChat Pay，交易号 WX${Math.floor(100000 + Math.random() * 899999)}`,
  () => '今日系统运行平稳，无异常。',
  () => `紧急：直播推流宕机，请 oncall 立即处理（告警）`,
];

function pickDemoAccount() {
  const accounts = store.get('accounts').discordAccounts.filter((a) => a.enabled);
  if (!accounts.length) return null;
  const withoutToken = accounts.filter((a) => !a.token);
  const pool = withoutToken.length ? withoutToken : accounts;
  return pool[Math.floor(Math.random() * pool.length)];
}

export function makeDemoMessage(ts = now()) {
  const src = demoSources[Math.floor(Math.random() * demoSources.length)];
  const acc = pickDemoAccount();
  return {
    ...src,
    content: demoContents[Math.floor(Math.random() * demoContents.length)](),
    accountId: acc?.id || 'demo_default',
    accountName: acc?.name || '默认账户',
    ts,
    demo: true,
  };
}

async function emit(msg) {
  try { await processMessage(msg); }
  catch (err) { log('error', 'engine', `消息处理异常: ${err.stack || err.message}`); }
}

function patchAccountStatus(id, patch) {
  const accounts = store.get('accounts');
  const list = accounts.discordAccounts.map((a) => a.id === id ? { ...a, ...patch } : a);
  store.set('accounts', { ...accounts, discordAccounts: list });
}

export function stopDiscord() {
  for (const { client } of clients.values()) { try { client.destroy(); } catch {} }
  clients.clear();
}

export function startDiscord() {
  const accounts = store.get('accounts').discordAccounts;
  for (const da of accounts) {
    if (!da.enabled || !da.token || clients.has(da.id)) continue;
    try {
      const agent = getAgent();
      const client = da.tokenType === 'user'
        ? new UserClient({ checkUpdate: false, agent: agent || undefined })
        : new Client({ intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMessages, GatewayIntentBits.MessageContent], agent: agent || undefined });
      clients.set(da.id, { client, ready: false });
      client.once(Events.ClientReady, (c) => {
        const entry = clients.get(da.id);
        if (entry) entry.ready = true;
        patchAccountStatus(da.id, { status: 'online', lastSync: now() });
        log('info', 'discord', `账户「${da.name}」已连接：${c.user.tag}，监听 ${c.guilds.cache.size} 个服务器`, { accountId: da.id });
      });
      client.on(Events.MessageCreate, (message) => {
        if (message.author.bot || !da.enabled) return;
        emit({
          channel: message.channel?.name || String(message.channelId),
          channelId: message.channelId,
          author: `${message.author.username}#${message.author.discriminator}`,
          authorId: message.author.id,
          roles: message.member?.roles?.cache?.map((r) => r.name) || [],
          content: message.content,
          attachments: [...(message.attachments?.values() || [])].map((att) => ({ url: att.url, name: att.name, contentType: att.contentType, size: att.size })),
          accountId: da.id,
          accountName: da.name,
          ts: message.createdTimestamp,
          demo: false,
        });
      });
      client.on(Events.Error, (err) => log('error', 'discord', `账户「${da.name}」错误: ${err.message}`, { accountId: da.id }));
      client.login(da.token).catch((err) => {
        log('error', 'discord', `账户「${da.name}」登录失败: ${err.message}`, { accountId: da.id });
        patchAccountStatus(da.id, { status: 'error' });
        const entry = clients.get(da.id);
        if (entry) { try { entry.client.destroy(); } catch {} clients.delete(da.id); }
      });
      log('info', 'discord', `账户「${da.name}」正在连接 Discord Gateway…`, { accountId: da.id });
    } catch (err) {
      log('error', 'discord', `账户「${da.name}」客户端初始化失败: ${err.message}`, { accountId: da.id });
    }
  }
  // 清理已删除或已停用的账户连接
  const activeIds = new Set(accounts.filter((a) => a.enabled && a.token).map((a) => a.id));
  for (const [id, entry] of clients) {
    if (!activeIds.has(id)) { try { entry.client.destroy(); } catch {} clients.delete(id); }
  }
}

export function restartAccount(id) {
  const entry = clients.get(id);
  if (entry) { try { entry.client.destroy(); } catch {} clients.delete(id); }
  startDiscord();
  return clients.has(id);
}

export function stopDemo() {
  if (demoTimer) { clearInterval(demoTimer); demoTimer = null; }
}

export function startDemo() {
  if (demoTimer) return;
  demoTimer = setInterval(() => emit(makeDemoMessage()), 4500);
  demoTimer.unref?.();
  log('info', 'demo', '演示数据发生器已启动（每 4.5 秒注入一条模拟 Discord 消息，随机分配到已启用账户）');
}

export function seedDemoHistory() {
  const count = 16;
  for (let i = count; i >= 1; i--) {
    const ts = now() - i * (9 * 60 * 1000 / count) - Math.floor(Math.random() * 30000);
    emit(makeDemoMessage(ts));
  }
  log('info', 'system', '系统启动完成，规则引擎已就绪');
}

export function syncRuntime() {
  startDiscord();
  if (store.get('settings').demoMode) startDemo();
  else stopDemo();
}

export function isDemoRunning() { return !!demoTimer; }
export function isDiscordReady() { return [...clients.values()].some((c) => c.ready); }
export function connectedAccountCount() { return [...clients.values()].filter((c) => c.ready).length; }
