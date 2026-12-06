import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';
import { seal, open } from './crypto.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(__dirname, '..');
const DATA_DIR = process.env.DRH_DATA_DIR || path.join(ROOT, 'data');
const DB_FILE = path.join(DATA_DIR, 'hub.sqlite');
const LEGACY_FILE = path.join(DATA_DIR, 'db.json');
const BACKUP_DIR = path.join(DATA_DIR, 'backups');

const now = () => Date.now();
const uid = (prefix) => `${prefix}_${Math.random().toString(36).slice(2, 9)}`;

const defaults = () => ({
  settings: {
    demoMode: true,
    strictWhitelist: false,
    includeAuthor: true,
    includeTimestamp: true,
    forwardFormat: 'plaintext',
    dedupeWindowSec: 5,
    retryCount: 2,
    rateLimitPerMin: 30,
    autoReconnect: true,
    logLevel: 'info',
    maxLogs: 2000,
    maxEmailHistory: 500,
    enableFilters: true,
    enableOCR: false,
    enableWatermark: false,
    enableAttachments: true,
    maxAttachmentMB: 50,
    proxy: { enabled: false, type: 'socks5', host: '127.0.0.1', port: 1080, username: '', password: '', timeout: 30000 },
  },
  accounts: {
    discord: { token: '', guildId: '', status: 'demo', lastSync: null },
    discordAccounts: [
      { id: 'da_demo_1', name: '主账号（演示）', token: '', guildId: '', enabled: true, status: 'demo', lastSync: null, tokenType: 'bot', telegramTargets: ['tt_demo_1'], emailTargets: ['et_demo_1'] },
      { id: 'da_demo_2', name: '备用账号（演示）', token: '', guildId: '', enabled: true, status: 'demo', lastSync: null, tokenType: 'bot', telegramTargets: ['tt_demo_2'], emailTargets: ['et_demo_1', 'et_demo_2'] },
    ],
    telegram: {
      botToken: '', chatId: '', status: 'demo', lastSync: null,
      targets: [
        { id: 'tt_demo_1', name: '运营群', chatId: '-1001111111111', enabled: true },
        { id: 'tt_demo_2', name: '告警群', chatId: '-1002222222222', enabled: true },
      ],
    },
    email: {
      host: 'smtp.qq.com', port: 465, secure: true, user: '', pass: '',
      from: '', recipients: [], status: 'demo', lastSync: null,
      targets: [
        { id: 'et_demo_1', name: '运维组', address: 'oncall@example.com', enabled: true },
        { id: 'et_demo_2', name: '财务组', address: 'finance@example.com', enabled: true },
      ],
    },
  },
  rules: [
    {
      id: 'rule_seed_1', name: '订单 / 支付通知', enabled: true, priority: 10,
      sourceChannels: ['*'], sourceAccounts: [], channelIds: [], matchType: 'keyword',
      keywords: ['订单', '支付', '付款', 'payment', 'order'],
      regex: '', fromUsers: [], excludeKeywords: ['测试'],
      telegram: true, telegramChats: [], email: true,
      emailRecipients: ['ops@example.com'],
      template: '【{channel}】{author}：{content}',
      useReplacements: true, cooldownSec: 0,
      filterConfig: { enabled: false, mode: 'exclude', keywords: [], regex: '', regexMode: 'exclude', minLength: 0, maxLength: 0 },
      watermarkConfig: { enabled: false, text: '', position: 'bottom-right', mode: 'single', fontSize: 24, color: '#FFFFFF', opacity: 0.7, rotation: 0, shadow: true },
      ocrConfig: { enabled: false, keywords: [], mode: 'exclude' },
      hits: 128, createdAt: now() - 86400000 * 12, updatedAt: now() - 3600000,
    },
    {
      id: 'rule_seed_2', name: '系统告警', enabled: true, priority: 20,
      sourceChannels: ['*'], sourceAccounts: [], channelIds: [], matchType: 'keyword',
      keywords: ['告警', '报警', '异常', 'error', 'alert', '宕机'],
      regex: '', fromUsers: [], excludeKeywords: [],
      telegram: true, telegramChats: [], email: true,
      emailRecipients: ['oncall@example.com'],
      template: '🚨 系统告警 [{channel}]\n{author}: {content}',
      useReplacements: false, cooldownSec: 30,
      filterConfig: { enabled: false, mode: 'exclude', keywords: [], regex: '', regexMode: 'exclude', minLength: 0, maxLength: 0 },
      watermarkConfig: { enabled: false, text: '', position: 'bottom-right', mode: 'single', fontSize: 24, color: '#FFFFFF', opacity: 0.7, rotation: 0, shadow: true },
      ocrConfig: { enabled: false, keywords: [], mode: 'exclude' },
      hits: 46, createdAt: now() - 86400000 * 9, updatedAt: now() - 7200000,
    },
    {
      id: 'rule_seed_3', name: '关键词正则捕获', enabled: true, priority: 5,
      sourceChannels: ['*'], sourceAccounts: [], channelIds: [], matchType: 'regex', keywords: [],
      regex: '(退款|refund)[^\\n]{0,40}', fromUsers: [], excludeKeywords: [],
      telegram: true, telegramChats: [], email: false,
      emailRecipients: [], template: '💰 {content}',
      useReplacements: true, cooldownSec: 0,
      filterConfig: { enabled: false, mode: 'exclude', keywords: [], regex: '', regexMode: 'exclude', minLength: 0, maxLength: 0 },
      watermarkConfig: { enabled: false, text: '', position: 'bottom-right', mode: 'single', fontSize: 24, color: '#FFFFFF', opacity: 0.7, rotation: 0, shadow: true },
      ocrConfig: { enabled: false, keywords: [], mode: 'exclude' },
      hits: 23, createdAt: now() - 86400000 * 5, updatedAt: now() - 10800000,
    },
    {
      id: 'rule_seed_4', name: '全量消息存档（已停用）', enabled: false, priority: 1,
      sourceChannels: ['*'], sourceAccounts: [], channelIds: [], matchType: 'all', keywords: [], regex: '',
      fromUsers: [], excludeKeywords: [], telegram: false, telegramChats: [],
      email: true, emailRecipients: ['archive@example.com'],
      template: '[{channel}] {author}: {content}',
      useReplacements: true, cooldownSec: 0,
      filterConfig: { enabled: false, mode: 'exclude', keywords: [], regex: '', regexMode: 'exclude', minLength: 0, maxLength: 0 },
      watermarkConfig: { enabled: false, text: '', position: 'bottom-right', mode: 'single', fontSize: 24, color: '#FFFFFF', opacity: 0.7, rotation: 0, shadow: true },
      ocrConfig: { enabled: false, keywords: [], mode: 'exclude' },
      hits: 0, createdAt: now() - 86400000 * 3, updatedAt: now() - 86400000,
    },
  ],
  replacements: [
    { id: 'rep_seed_1', name: '隐藏手机号', enabled: true, mode: 'regex', find: '1[3-9]\\d{9}', replace: '1**********', flags: 'g', order: 1, scope: 'all' },
    { id: 'rep_seed_2', name: '隐藏邮箱', enabled: true, mode: 'regex', find: '[\\w.+-]+@[\\w-]+\\.[\\w.]+', replace: '***@***.com', flags: 'g', order: 2, scope: 'all' },
    { id: 'rep_seed_3', name: '统一支付方式名称', enabled: true, mode: 'text', find: '微信支付', replace: 'WeChat Pay', flags: '', order: 3, scope: 'all' },
    { id: 'rep_seed_4', name: '去掉多余空行', enabled: false, mode: 'regex', find: '\\n{3,}', replace: '\\n\\n', flags: 'g', order: 4, scope: 'all' },
  ],
  whitelist: [
    { id: 'wl_seed_1', type: 'user', value: 'warren#0001', note: '负责人，跳过关键词过滤', enabled: true, createdAt: now() - 86400000 * 8 },
    { id: 'wl_seed_2', type: 'channel', value: '订单播报', note: '订单频道始终放行', enabled: true, createdAt: now() - 86400000 * 7 },
    { id: 'wl_seed_3', type: 'role', value: '管理员', note: '管理员消息直接放行', enabled: true, createdAt: now() - 86400000 * 6 },
    { id: 'wl_seed_4', type: 'keyword', value: '紧急', note: '紧急关键词直接放行', enabled: true, createdAt: now() - 86400000 * 2 },
  ],
  logs: [],
  emailHistory: [],
  stats: {
    detected: 0, forwarded: 0, skipped: 0,
    tgOk: 0, tgFail: 0, mailOk: 0, mailFail: 0,
    startedAt: now(),
  },
});

const COLLECTIONS = ['rules', 'replacements', 'whitelist', 'logs', 'emailHistory'];

function deepMerge(target, source) {
  for (const key of Object.keys(source)) {
    if (source[key] && typeof source[key] === 'object' && !Array.isArray(source[key])) {
      target[key] = deepMerge(target[key] && typeof target[key] === 'object' ? target[key] : {}, source[key]);
    } else if (target[key] === undefined) {
      target[key] = source[key];
    }
  }
  return target;
}

function protectAccounts(acc, fn) {
  const out = structuredClone(acc);
  if (out.discord?.token) out.discord.token = fn(out.discord.token);
  if (Array.isArray(out.discordAccounts)) {
    for (const a of out.discordAccounts) if (a.token) a.token = fn(a.token);
  }
  if (out.telegram?.botToken) out.telegram.botToken = fn(out.telegram.botToken);
  if (out.email?.pass) out.email.pass = fn(out.email.pass);
  return out;
}

function protectSettings(settings, fn) {
  const out = structuredClone(settings);
  if (out.proxy?.password) out.proxy.password = fn(out.proxy.password);
  return out;
}

function serializeValue(key, value) {
  if (key === 'accounts') return JSON.stringify(protectAccounts(value, seal));
  if (key === 'settings') return JSON.stringify(protectSettings(value, seal));
  return JSON.stringify(value);
}

function deserializeValue(key, raw) {
  const value = JSON.parse(raw);
  if (key === 'accounts') return protectAccounts(value, open);
  if (key === 'settings') return protectSettings(value, open);
  return value;
}

class Store {
  constructor() {
    fs.mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 });
    this.db = new Database(DB_FILE);
    this.db.pragma('journal_mode = WAL');
    this.db.pragma('synchronous = NORMAL');
    this.db.pragma('busy_timeout = 5000');
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS kv (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS items (
        collection TEXT NOT NULL, id TEXT NOT NULL, data TEXT NOT NULL, ts INTEGER NOT NULL,
        PRIMARY KEY (collection, id)
      );
      CREATE INDEX IF NOT EXISTS idx_items_ts ON items(collection, ts DESC);
      CREATE TABLE IF NOT EXISTS queue (
        id TEXT PRIMARY KEY, kind TEXT NOT NULL, payload TEXT NOT NULL,
        attempts INTEGER NOT NULL DEFAULT 0, next_at INTEGER NOT NULL,
        created_at INTEGER NOT NULL, last_error TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'pending'
      );
      CREATE INDEX IF NOT EXISTS idx_queue_pending ON queue(status, next_at);
      CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    `);

    this.state = deepMerge(this.loadFromDb(), defaults());
    for (const key of COLLECTIONS) {
      if (!Array.isArray(this.state[key])) this.state[key] = defaults()[key];
    }
    // 环境变量优先级最高，便于生产部署时强制关闭演示模式
    if (process.env.DEMO_MODE !== undefined) {
      this.state.settings.demoMode = process.env.DEMO_MODE === 'true';
    }
    this.migrateLegacy();
    this.migrateAccounts();
    this.persistAll();
    this.autoBackup();
    this.listeners = new Set();
    this.startedAt = now();
  }

  loadFromDb() {
    const state = {};
    for (const row of this.db.prepare('SELECT key, value FROM kv').all()) {
      try { state[row.key] = deserializeValue(row.key, row.value); }
      catch (err) { console.error(`[store] 配置 ${row.key} 读取失败:`, err.message); }
    }
    for (const coll of COLLECTIONS) {
      const rows = this.db.prepare('SELECT data FROM items WHERE collection = ? ORDER BY ts DESC').all(coll);
      state[coll] = rows.map((r) => JSON.parse(r.data));
    }
    return state;
  }

  migrateLegacy() {
    if (!fs.existsSync(LEGACY_FILE)) return;
    const marker = this.db.prepare("SELECT value FROM meta WHERE key = 'legacy_migrated'").get();
    if (marker) return;
    try {
      const old = JSON.parse(fs.readFileSync(LEGACY_FILE, 'utf8'));
      this.state = deepMerge(old, this.state);
      this.db.prepare("INSERT INTO meta(key,value) VALUES('legacy_migrated',?)").run(String(now()));
      fs.renameSync(LEGACY_FILE, `${LEGACY_FILE}.migrated`);
      console.log('[store] 已从 db.json 迁移至 SQLite');
    } catch (err) {
      console.error('[store] 旧数据迁移失败:', err.message);
    }
  }

  migrateAccounts() {
    const a = this.state.accounts;
    if (!Array.isArray(a.discordAccounts)) a.discordAccounts = [];
    if (!Array.isArray(a.telegram.targets)) a.telegram.targets = [];
    if (!Array.isArray(a.email.targets)) a.email.targets = [];
    if (a.discord?.token && !a.discordAccounts.some((x) => x.token)) {
      a.discordAccounts.unshift({
        id: uid('da'), name: '默认账户', token: a.discord.token, guildId: a.discord.guildId || '',
        enabled: true, status: 'offline', lastSync: null, tokenType: 'bot',
        telegramTargets: a.telegram.chatId ? [a.telegram.targets[0]?.id].filter(Boolean) : [],
        emailTargets: a.email.targets.map((t) => t.id),
      });
    }
    for (const acc of a.discordAccounts) {
      if (!Array.isArray(acc.telegramTargets)) acc.telegramTargets = [];
      if (!Array.isArray(acc.emailTargets)) acc.emailTargets = [];
      if (acc.enabled === undefined) acc.enabled = true;
      if (!acc.tokenType) acc.tokenType = 'bot';
    }
    for (const rule of this.state.rules) {
      if (!Array.isArray(rule.sourceAccounts)) rule.sourceAccounts = [];
      if (!Array.isArray(rule.channelIds)) rule.channelIds = [];
      if (!rule.filterConfig) rule.filterConfig = { enabled: false, mode: 'exclude', keywords: [], regex: '', regexMode: 'exclude', minLength: 0, maxLength: 0 };
      if (!rule.watermarkConfig) rule.watermarkConfig = { enabled: false, text: '', position: 'bottom-right', mode: 'single', fontSize: 24, color: '#FFFFFF', opacity: 0.7, rotation: 0, shadow: true };
      if (!rule.ocrConfig) rule.ocrConfig = { enabled: false, keywords: [], mode: 'exclude' };
    }
  }

  persistAll() {
    const tx = this.db.transaction(() => {
      for (const key of ['settings', 'accounts', 'stats']) this.persistKey(key);
      for (const coll of COLLECTIONS) {
        this.db.prepare('DELETE FROM items WHERE collection = ?').run(coll);
        for (const item of this.state[coll]) this.persistItem(coll, item);
      }
    });
    tx();
  }

  persistKey(key) {
    this.db.prepare('INSERT INTO kv(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value')
      .run(key, serializeValue(key, this.state[key]));
  }

  persistItem(collection, item) {
    this.db.prepare(`INSERT INTO items(collection,id,data,ts) VALUES(?,?,?,?)
      ON CONFLICT(collection,id) DO UPDATE SET data=excluded.data, ts=excluded.ts`)
      .run(collection, item.id, JSON.stringify(item), item.ts || item.createdAt || now());
  }

  getMeta(key, fallback = null) {
    const row = this.db.prepare('SELECT value FROM meta WHERE key = ?').get(key);
    return row ? row.value : fallback;
  }

  setMeta(key, value) {
    this.db.prepare('INSERT INTO meta(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value')
      .run(key, String(value));
    return value;
  }

  get(key) { return this.state[key]; }

  set(key, value) {
    this.state[key] = value;
    this.persistKey(key);
    this.emit(key, value);
    return value;
  }

  emit(type, payload) {
    for (const fn of this.listeners) { try { fn(type, payload); } catch {} }
  }

  onChange(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }

  add(collection, item) {
    if (!Array.isArray(this.state[collection])) this.state[collection] = [];
    const record = { id: item.id || uid(collection.slice(0, 3)), ...item };
    this.state[collection].unshift(record);
    this.persistItem(collection, record);
    this.emit(collection, record);
    return record;
  }

  update(collection, id, patch) {
    const idx = this.state[collection].findIndex((x) => x.id === id);
    if (idx === -1) return null;
    this.state[collection][idx] = { ...this.state[collection][idx], ...patch, updatedAt: now() };
    this.persistItem(collection, this.state[collection][idx]);
    return this.state[collection][idx];
  }

  remove(collection, id) {
    const before = this.state[collection].length;
    this.state[collection] = this.state[collection].filter((x) => x.id !== id);
    if (this.state[collection].length !== before) {
      this.db.prepare('DELETE FROM items WHERE collection = ? AND id = ?').run(collection, id);
    }
    return this.state[collection].length !== before;
  }

  bump(stat, amount = 1) {
    this.state.stats[stat] = (this.state.stats[stat] || 0) + amount;
    this.persistKey('stats');
  }

  log(level, source, message, extra = {}) {
    const entry = { id: uid('log'), ts: now(), level, source, message, ...extra };
    this.state.logs.unshift(entry);
    const max = this.state.settings.maxLogs || 2000;
    if (this.state.logs.length > max) {
      const removed = this.state.logs.splice(max);
      const del = this.db.prepare('DELETE FROM items WHERE collection = ? AND id = ?');
      for (const item of removed) del.run('logs', item.id);
    }
    this.persistItem('logs', entry);
    this.emit('log', entry);
    return entry;
  }

  flush() {
    this.db.pragma('wal_checkpoint(TRUNCATE)');
  }

  autoBackup() {
    fs.mkdirSync(BACKUP_DIR, { recursive: true, mode: 0o700 });
    const day = new Date().toISOString().slice(0, 10);
    const marker = this.db.prepare("SELECT value FROM meta WHERE key = 'lastBackupDay'").get();
    if (marker?.value === day) return;
    try { this.backup(); } catch (err) { console.error('[store] 自动备份失败:', err.message); return; }
    this.db.prepare("INSERT INTO meta(key,value) VALUES('lastBackupDay',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(day);
    const files = fs.readdirSync(BACKUP_DIR).filter((f) => f.startsWith('hub-') && f.endsWith('.sqlite')).sort();
    while (files.length > 7) fs.unlinkSync(path.join(BACKUP_DIR, files.shift()));
  }

  backup() {
    fs.mkdirSync(BACKUP_DIR, { recursive: true, mode: 0o700 });
    const name = `hub-${new Date().toISOString().replace(/[:.]/g, '-')}.sqlite`;
    const target = path.join(BACKUP_DIR, name);
    const escaped = target.replace(/'/g, "''");
    this.db.exec(`VACUUM INTO '${escaped}'`);
    return target;
  }

  listBackups() {
    if (!fs.existsSync(BACKUP_DIR)) return [];
    return fs.readdirSync(BACKUP_DIR).filter((f) => f.endsWith('.sqlite')).sort().reverse().map((f) => {
      const st = fs.statSync(path.join(BACKUP_DIR, f));
      return { name: f, size: st.size, ts: st.mtimeMs };
    });
  }

  exportConfig() {
    return {
      version: 1,
      exportedAt: now(),
      settings: this.state.settings,
      accounts: this.state.accounts,
      rules: this.state.rules,
      replacements: this.state.replacements,
      whitelist: this.state.whitelist,
    };
  }

  importConfig(data, { replace = false } = {}) {
    if (!data || typeof data !== 'object') throw new Error('配置格式无效');
    const keys = ['settings', 'accounts', 'rules', 'replacements', 'whitelist'];
    const tx = this.db.transaction(() => {
      for (const key of keys) {
        if (data[key] === undefined) continue;
        if (replace || Array.isArray(data[key])) this.state[key] = data[key];
        else this.state[key] = { ...this.state[key], ...data[key] };
        this.persistKey(key);
      }
      for (const coll of ['rules', 'replacements', 'whitelist']) {
        if (!Array.isArray(data[coll])) continue;
        this.db.prepare('DELETE FROM items WHERE collection = ?').run(coll);
        for (const item of data[coll]) this.persistItem(coll, item);
      }
    });
    tx();
    this.migrateAccounts();
    this.emit('config', { importedAt: now() });
    return true;
  }

  enqueue(kind, payload, lastError = '', attempts = 0, delayMs = 0) {
    const id = uid('job');
    const t = now();
    this.db.prepare(`INSERT INTO queue(id,kind,payload,attempts,next_at,created_at,last_error,status)
      VALUES(?,?,?,?,?,?,?,'pending')`)
      .run(id, kind, JSON.stringify(payload), attempts, t + delayMs, t, String(lastError || '').slice(0, 500));
    this.emit('queue', { id, kind });
    return id;
  }

  getQueue(limit = 200) {
    return this.db.prepare('SELECT * FROM queue ORDER BY next_at DESC LIMIT ?').all(limit);
  }

  queueStats() {
    const rows = this.db.prepare('SELECT status, COUNT(*) AS n FROM queue GROUP BY status').all();
    return { pending: 0, dead: 0, ...Object.fromEntries(rows.map((r) => [r.status, r.n])) };
  }

  nextQueueJob() {
    return this.db.prepare("SELECT * FROM queue WHERE status='pending' AND next_at <= ? ORDER BY next_at ASC LIMIT 1").get(now());
  }

  updateQueue(id, patch) {
    const fields = Object.keys(patch);
    if (!fields.length) return null;
    const sql = `UPDATE queue SET ${fields.map((f) => `${f}=?`).join(',')} WHERE id=?`;
    this.db.prepare(sql).run(...fields.map((f) => patch[f]), id);
    return this.db.prepare('SELECT * FROM queue WHERE id=?').get(id);
  }

  removeQueue(id) {
    return this.db.prepare('DELETE FROM queue WHERE id=?').run(id).changes > 0;
  }

  clearDeadQueue() {
    return this.db.prepare("DELETE FROM queue WHERE status='dead'").run().changes;
  }
}

export const store = new Store();
export { uid, now, COLLECTIONS };
