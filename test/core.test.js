import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'drh-test-'));
process.env.DRH_DATA_DIR = tmp;
process.env.DRH_MASTER_KEY = '00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff';

const { seal, open, hashPassword, verifyPassword, sign, verify } = await import('../server/crypto.js');
const { store, uid } = await import('../server/store.js');
const { matchRule, applyReplacements, formatMessage, resolveTargets } = await import('../server/engine.js');
const { checkFilters } = await import('../server/filters.js');

test('AES-256-GCM 凭证加解密往返', () => {
  const secret = 'Bot Token 123456:ABC-DEF';
  const encrypted = seal(secret);
  assert.notEqual(encrypted, secret);
  assert.ok(encrypted.startsWith('enc:v1:'));
  assert.equal(open(encrypted), secret);
  assert.equal(open(secret), secret);
  assert.notEqual(seal(secret), seal(secret));
});

test('密码哈希与校验', () => {
  const hash = hashPassword('StrongPass@2026', 'fixed-salt');
  assert.equal(verifyPassword('StrongPass@2026', hash), true);
  assert.equal(verifyPassword('wrong', hash), false);
  assert.notEqual(hash, 'StrongPass@2026');
});

test('会话签名防篡改与过期', () => {
  const secret = 'test-session-secret';
  const token = sign({ u: 'admin', exp: Date.now() + 60000 }, secret);
  assert.equal(verify(token, secret).u, 'admin');
  assert.equal(verify(token + 'x', secret), null);
  assert.equal(verify(sign({ u: 'admin', exp: Date.now() - 1 }, secret), secret), null);
});

test('store CRUD 与 SQLite 持久化', () => {
  const id = uid('tst');
  store.add('rules', { id, name: '测试规则', enabled: true, priority: 1 });
  const found = store.get('rules').find((r) => r.id === id);
  assert.equal(found.name, '测试规则');
  store.update('rules', id, { name: '已改名' });
  assert.equal(store.get('rules').find((r) => r.id === id).name, '已改名');
  assert.equal(store.remove('rules', id), true);
  assert.equal(store.get('rules').some((r) => r.id === id), false);
});

test('敏感凭证落库加密、内存读取为明文', () => {
  store.set('accounts', {
    ...store.get('accounts'),
    email: { ...store.get('accounts').email, pass: 'smtp-secret-xyz' },
  });
  const row = store.db.prepare("SELECT value FROM kv WHERE key='accounts'").get();
  assert.ok(row.value.includes('enc:v1:'));
  assert.ok(!row.value.includes('smtp-secret-xyz'));
  assert.equal(store.get('accounts').email.pass, 'smtp-secret-xyz');
});

test('失败队列入队、统计与清理', () => {
  const id = store.enqueue('telegram', { text: 'hi', chatId: '123' }, 'timeout');
  assert.ok(id.startsWith('job_'));
  assert.equal(store.queueStats().pending, 1);
  assert.equal(store.getQueue()[0].last_error, 'timeout');
  store.updateQueue(id, { status: 'dead' });
  assert.equal(store.queueStats().dead, 1);
  assert.equal(store.clearDeadQueue(), 1);
  assert.equal(store.queueStats().dead, 0);
});

test('配置导出与导入', () => {
  store.set('settings', { ...store.get('settings'), rateLimitPerMin: 77 });
  const dump = store.exportConfig();
  assert.equal(dump.version, 1);
  assert.equal(dump.settings.rateLimitPerMin, 77);
  store.set('settings', { ...store.get('settings'), rateLimitPerMin: 5 });
  store.importConfig(dump);
  assert.equal(store.get('settings').rateLimitPerMin, 77);
});

test('规则匹配：关键词与正则', () => {
  const base = { enabled: true, priority: 1, matchType: 'keyword', keywords: ['订单'], excludeKeywords: ['测试'], sourceChannels: [], channelIds: [], sourceAccounts: [] };
  assert.ok(matchRule({ content: '新订单已支付' }, base));
  assert.equal(matchRule({ content: '这是一条测试订单' }, base), null);
  assert.equal(matchRule({ ...base, enabled: false }, { content: '订单' }), null);
  const regexRule = { ...base, matchType: 'regex', regex: '退款|refund', keywords: [] };
  assert.ok(matchRule({ content: '申请退款' }, regexRule));
  assert.equal(matchRule({ content: '无相关内容' }, regexRule), null);
});

test('替换规则按顺序执行', () => {
  store.set('replacements', [
    { id: 'r1', enabled: true, mode: 'text', find: '张三', replace: '张三（已脱敏）', order: 1, scope: 'all' },
    { id: 'r2', enabled: true, mode: 'regex', find: '1[3-9]\\d{9}', replace: '1***', flags: 'g', order: 2, scope: 'all' },
  ]);
  const out = applyReplacements('张三 13800138000', { id: 'rule-x' });
  assert.equal(out, '张三（已脱敏） 1***');
});

test('消息模板变量渲染', () => {
  store.set('settings', { ...store.get('settings'), includeTimestamp: false });
  const out = formatMessage(
    { channel: '订单', author: 'bot', ts: 1 },
    { template: '[{channel}] {author}: {content}' },
    '内容'
  );
  assert.equal(out, '[订单] bot: 内容');
});

test('多对多目标解析去重', () => {
  store.set('accounts', {
    ...store.get('accounts'),
    discordAccounts: [{ id: 'da_x', telegramTargets: ['tt_x'], emailTargets: ['et_x'], enabled: true }],
    telegram: { ...store.get('accounts').telegram, targets: [{ id: 'tt_x', chatId: '-1001', enabled: true }] },
    email: { ...store.get('accounts').email, targets: [{ id: 'et_x', address: 'a@b.com', enabled: true }] },
  });
  const targets = resolveTargets(
    { accountId: 'da_x' },
    { telegramChats: ['-1001'], emailRecipients: ['a@b.com'] }
  );
  assert.deepEqual(targets.telegramChats, ['-1001']);
  assert.deepEqual(targets.emailRecipients, ['a@b.com']);
});

test('关键词过滤器排除模式', () => {
  store.set('settings', { ...store.get('settings'), enableFilters: true });
  const rule = {
    filterConfig: { enabled: true, mode: 'exclude', keywords: ['广告'], regex: '', regexMode: 'exclude', minLength: 0, maxLength: 0 },
  };
  assert.equal(checkFilters({ content: '这是一条广告' }, rule).filtered, true);
  assert.equal(checkFilters({ content: '正常消息' }, rule).filtered, false);
});

test.after(() => {
  store.flush();
  store.db.close();
  fs.rmSync(tmp, { recursive: true, force: true });
});
