import nodemailer from 'nodemailer';
import { store, uid, now } from './store.js';
import { getDispatcher } from './proxy.js';
import { checkFilters } from './filters.js';
import { addTextWatermark, addImageWatermark } from './watermark.js';
import { downloadBuffer, sendPhoto, sendDocument } from './telegram-media.js';
import { recognizeText, checkOcrText } from './ocr.js';

const seen = new Map();
const cooldowns = new Map();
let rateWindowStart = now();
let rateCount = 0;
let cachedTransport = null;
let cachedTransportKey = '';

const LEVELS = { debug: 10, info: 20, warn: 30, error: 40 };

export function log(level, source, message, extra) {
  const min = LEVELS[store.get('settings').logLevel] || 20;
  if ((LEVELS[level] || 20) < min) return;
  store.log(level, source, message, extra);
}

function deepGet(obj, path) {
  return path.split('.').reduce((o, k) => (o == null ? undefined : o[k]), obj);
}

export function applyReplacements(text, rule) {
  if (!rule || rule.useReplacements === false) return text;
  const reps = store.get('replacements')
    .filter((r) => r.enabled && (r.scope === 'all' || r.scope === rule.id))
    .sort((a, b) => (a.order || 0) - (b.order || 0));
  let out = String(text);
  for (const rep of reps) {
    try {
      if (rep.mode === 'regex') {
        out = out.replace(new RegExp(rep.find, rep.flags || 'g'), rep.replace);
      } else if (rep.find) {
        out = out.split(rep.find).join(rep.replace);
      }
    } catch (err) {
      log('error', 'replace', `替换规则「${rep.name}」执行失败: ${err.message}`);
    }
  }
  return out;
}

// 多对多目标解析：规则显式目标 + 该 Discord 账户绑定的目标 + 全局默认目标
export function resolveTargets(msg, rule) {
  const accounts = store.get('accounts');
  const acc = accounts.discordAccounts.find((a) => a.id === msg.accountId);
  const telegramChats = [];
  const emailRecipients = [];
  const pushTg = (v) => { if (v && !telegramChats.includes(v)) telegramChats.push(v); };
  const pushMail = (v) => { if (v && !emailRecipients.includes(v)) emailRecipients.push(v); };

  (rule.telegramChats || []).forEach(pushTg);
  (acc?.telegramTargets || []).forEach((id) => {
    const t = accounts.telegram.targets.find((x) => x.id === id && x.enabled);
    if (t) pushTg(t.chatId);
  });
  if (accounts.telegram.chatId) pushTg(accounts.telegram.chatId);

  (rule.emailRecipients || []).forEach(pushMail);
  (acc?.emailTargets || []).forEach((id) => {
    const t = accounts.email.targets.find((x) => x.id === id && x.enabled);
    if (t) pushMail(t.address);
  });
  (accounts.email.recipients || []).forEach(pushMail);

  return { telegramChats, emailRecipients, account: acc || null };
}

function whitelistHit(msg) {
  const entries = store.get('whitelist').filter((w) => w.enabled);
  return entries.find((w) => {
    const v = String(w.value || '').toLowerCase();
    if (!v) return false;
    if (w.type === 'user') return String(msg.authorId || '').toLowerCase() === v || String(msg.author || '').toLowerCase() === v;
    if (w.type === 'channel') return String(msg.channelId || '').toLowerCase() === v || String(msg.channel || '').toLowerCase() === v;
    if (w.type === 'role') return (msg.roles || []).some((r) => String(r).toLowerCase() === v);
    if (w.type === 'keyword') return String(msg.content || '').toLowerCase().includes(v);
    return false;
  }) || null;
}

export function matchRule(msg, rule) {
  if (!rule.enabled) return null;
  if (rule.sourceAccounts && rule.sourceAccounts.length) {
    if (!rule.sourceAccounts.includes(msg.accountId) && !rule.sourceAccounts.includes(msg.accountName)) return null;
  }
  const channels = [...(rule.sourceChannels || []), ...(rule.channelIds || [])];
  if (channels.length && !channels.includes('*')) {
    if (!channels.includes(msg.channelId) && !channels.includes(msg.channel)) return null;
  }
  if (rule.fromUsers && rule.fromUsers.length) {
    if (!rule.fromUsers.includes(msg.authorId) && !rule.fromUsers.includes(msg.author)) return null;
  }
  const content = String(msg.content || '');
  const lower = content.toLowerCase();
  const excluded = (rule.excludeKeywords || []).some((k) => k && lower.includes(String(k).toLowerCase()));
  if (excluded) return null;

  if (rule.matchType === 'all') return '全部消息';
  if (rule.matchType === 'regex' && rule.regex) {
    try { return new RegExp(rule.regex, 'i').test(content) ? `正则 /${rule.regex}/i` : null; }
    catch (err) { log('error', 'rule', `规则「${rule.name}」正则无效: ${err.message}`); return null; }
  }
  const hit = (rule.keywords || []).find((k) => k && lower.includes(String(k).toLowerCase()));
  return hit ? `关键词「${hit}」` : null;
}

export function formatMessage(msg, rule, transformed) {
  const settings = store.get('settings');
  let out = rule.template || '{content}';
  out = out
    .replaceAll('{content}', transformed)
    .replaceAll('{channel}', msg.channel || 'unknown')
    .replaceAll('{channelId}', msg.channelId || '')
    .replaceAll('{author}', msg.author || 'unknown')
    .replaceAll('{authorId}', msg.authorId || '')
    .replaceAll('{rule}', rule.name);
  if (settings.includeTimestamp) {
    out = `${new Date(msg.ts || now()).toLocaleString('zh-CN', { hour12: false })} ${out}`;
  }
  return out;
}

export async function sendTelegram(text, chatId) {
  const acc = store.get('accounts').telegram;
  const token = acc.botToken;
  const target = chatId || acc.chatId;
  if (!token || !target) return { ok: false, error: '未配置 Telegram Bot Token 或 Chat ID' };
  const url = `https://api.telegram.org/bot${token}/sendMessage`;
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ chat_id: target, text, disable_web_page_preview: true }),
    dispatcher: getDispatcher(),
    signal: AbortSignal.timeout(10000),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.ok === false) return { ok: false, error: data.description || `HTTP ${res.status}` };
  return { ok: true, messageId: data.result?.message_id };
}

function getTransport(acc) {
  const key = [acc.host, acc.port, acc.secure, acc.user, acc.pass].join('|');
  if (cachedTransport && key === cachedTransportKey) return cachedTransport;
  cachedTransport = nodemailer.createTransport({
    host: acc.host, port: Number(acc.port) || 587,
    secure: !!acc.secure,
    auth: acc.user ? { user: acc.user, pass: acc.pass } : undefined,
    connectionTimeout: 8000, greetingTimeout: 8000,
  });
  cachedTransportKey = key;
  return cachedTransport;
}

export async function sendEmail(subject, text, recipients) {
  const acc = store.get('accounts').email;
  const to = recipients?.length ? recipients : acc.recipients || [];
  if (!acc.user || !acc.pass || !to.length) return { ok: false, error: '未配置 SMTP 账号或收件人' };
  const transport = getTransport(acc);
  const info = await transport.sendMail({
    from: acc.from || acc.user, to: to.join(','), subject, text,
    html: `<pre style="font:14px/1.7 -apple-system,Segoe UI,sans-serif;white-space:pre-wrap">${escapeHtml(text)}</pre>`,
  });
  return { ok: true, messageId: info.messageId, to };
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

function rateAllowed() {
  const settings = store.get('settings');
  const limit = Number(settings.rateLimitPerMin) || 30;
  const t = now();
  if (t - rateWindowStart >= 60000) { rateWindowStart = t; rateCount = 0; }
  if (rateCount >= limit) return false;
  rateCount += 1;
  return true;
}

export async function processMessage(msg) {
  const settings = store.get('settings');
  const demo = msg.demo === true;
  store.bump('detected');
  log('info', 'discord', `#${msg.channel} @${msg.author}: ${String(msg.content).slice(0, 120)}`, {
    channel: msg.channel, author: msg.author, demo,
  });

  const fingerprint = `${msg.channelId}|${msg.authorId}|${String(msg.content).slice(0, 300)}`;
  const windowMs = (Number(settings.dedupeWindowSec) || 5) * 1000;
  const last = seen.get(fingerprint);
  if (last && now() - last < windowMs) {
    store.bump('skipped');
    log('debug', 'dedupe', '重复消息已去重，跳过');
    return { forwarded: false, reason: 'duplicate' };
  }
  seen.set(fingerprint, now());
  if (seen.size > 3000) {
    for (const [k, v] of seen) if (now() - v > windowMs * 5) seen.delete(k);
  }

  const wl = whitelistHit(msg);
  if (settings.strictWhitelist && !wl) {
    store.bump('skipped');
    log('debug', 'whitelist', '严格白名单模式：来源不在白名单，跳过');
    return { forwarded: false, reason: 'not-whitelisted' };
  }

  const sorted = [...store.get('rules')].sort((a, b) => (b.priority || 0) - (a.priority || 0));
  const matched = [];
  for (const rule of sorted) {
    const reason = matchRule(msg, rule);
    if (!reason) continue;
    if (wl && !['all'].includes(rule.matchType)) {
      log('debug', 'whitelist', `白名单命中「${wl.value}」，放行规则「${rule.name}」`);
    }
    const key = rule.id;
    const cd = (Number(rule.cooldownSec) || 0) * 1000;
    if (cd && cooldowns.get(key) && now() - cooldowns.get(key) < cd) {
      log('debug', 'rule', `规则「${rule.name}」处于冷却期，跳过`);
      continue;
    }
    if (cd) cooldowns.set(key, now());
    matched.push({ rule, reason });
    store.update('rules', rule.id, { hits: (rule.hits || 0) + 1 });
    if (!settings.strictWhitelist && rule.matchType !== 'all') break;
  }

  if (!matched.length) {
    store.bump('skipped');
    log('debug', 'filter', '未命中任何规则，已跳过');
    return { forwarded: false, reason: 'no-rule' };
  }

  if (!rateAllowed()) {
    store.bump('skipped');
    log('warn', 'ratelimit', '达到每分钟转发上限，本次消息被限流');
    return { forwarded: false, reason: 'ratelimit' };
  }

  let anySuccess = false;
  for (const { rule, reason } of matched) {
    const filterResult = checkFilters(msg, rule);
    if (filterResult.filtered) {
      store.bump('skipped');
      log('warn', 'filter', `规则「${rule.name}」过滤消息：${filterResult.reason}`, { ruleId: rule.id });
      continue;
    }
    let transformed = applyReplacements(msg.content, rule);
    if (rule.watermarkConfig?.enabled) transformed = addTextWatermark(transformed, rule.watermarkConfig);
    const text = formatMessage(msg, rule, transformed);
    const targets = resolveTargets(msg, rule);
    log('info', 'rule', `命中规则「${rule.name}」（${reason}），来源账户「${msg.accountName || targets.account?.name || '默认'}」，开始转发`, { ruleId: rule.id, accountId: msg.accountId });

    if (rule.telegram) {
      const chats = targets.telegramChats.length ? targets.telegramChats : [null];
      for (const chat of chats) {
        if (demo) {
          store.bump('tgOk'); anySuccess = true;
          log('info', 'telegram', `[演示] Telegram 转发成功 → ${chat || store.get('accounts').telegram.chatId || '默认会话'}`, { demo: true });
        } else {
          try {
            const r = await sendTelegram(text, chat);
            if (r.ok) { store.bump('tgOk'); anySuccess = true; log('info', 'telegram', `Telegram 转发成功 → ${chat || '默认会话'} (msg ${r.messageId})`); }
            else {
              store.bump('tgFail'); log('error', 'telegram', `Telegram 转发失败: ${r.error}`);
              store.enqueue('telegram', { text, chatId: chat }, r.error);
            }
          } catch (err) {
            store.bump('tgFail'); log('error', 'telegram', `Telegram 转发异常: ${err.message}`);
            store.enqueue('telegram', { text, chatId: chat }, err.message);
          }
        }
      }

      if (settings.enableAttachments && msg.attachments?.length && !demo && store.get('accounts').telegram.botToken) {
        for (const chat of chats) {
          if (!chat) continue;
          for (const att of msg.attachments.slice(0, 5)) {
            try {
              let buf = await downloadBuffer(att.url);
              const isImage = /image\//i.test(att.contentType || '') || /\.(png|jpe?g|gif|webp)$/i.test(att.name || '');
              if (isImage && settings.enableOCR && rule.ocrConfig?.enabled) {
                try {
                  const ocrText = await recognizeText(buf);
                  const ocr = checkOcrText(ocrText, rule.ocrConfig);
                  log('debug', 'ocr', `图片 OCR 识别 ${ocrText.length} 字符：${ocrText.slice(0, 100)}`);
                  if (ocr.filtered) { store.bump('skipped'); log('warn', 'ocr', `规则「${rule.name}」图片被过滤：${ocr.reason}`); continue; }
                } catch (err) { log('error', 'ocr', `OCR 识别失败: ${err.message}`); }
              }
              if (settings.enableWatermark && rule.watermarkConfig?.enabled) buf = await addImageWatermark(buf, rule.watermarkConfig);
              const r = isImage
                ? await sendPhoto(store.get('accounts').telegram.botToken, chat, buf, att.name || 'image.jpg', text)
                : await sendDocument(store.get('accounts').telegram.botToken, chat, buf, att.name || 'file.bin', text);
              if (r.ok) { store.bump('tgOk'); anySuccess = true; log('info', 'telegram', `附件已转发 → ${chat} (${att.name || 'file'}, ${isImage ? '图片' : '文件'})`); }
              else {
                store.bump('tgFail'); log('error', 'telegram', `附件转发失败 (${att.name}): ${r.error}`);
                store.enqueue('attachment', { url: att.url, name: att.name || 'file', contentType: att.contentType || '', chatId: chat, text }, r.error);
              }
            } catch (err) {
              store.bump('tgFail'); log('error', 'telegram', `附件处理异常 (${att.name || '未知'}): ${err.message}`);
              store.enqueue('attachment', { url: att.url, name: att.name || 'file', contentType: att.contentType || '', chatId: chat, text }, err.message);
            }
          }
        }
      }
    }

    if (rule.email) {
      const subject = `【Discord转发】${rule.name} · #${msg.channel}`;
      const recipients = targets.emailRecipients;
      const history = {
        ts: msg.ts || now(), ruleId: rule.id, ruleName: rule.name, subject,
        accountId: msg.accountId || '', accountName: msg.accountName || targets.account?.name || '默认账户',
        from: demo ? 'relay@demo.local' : (store.get('accounts').email.from || store.get('accounts').email.user),
        to: recipients.length ? recipients : ['(未配置收件人)'],
        preview: text.slice(0, 400), channel: msg.channel, author: msg.author,
        demo, status: 'success', error: '', messageId: '',
      };
      if (demo) {
        history.status = 'demo';
        history.messageId = `<demo.${uid('mail')}@relay.local>`;
        store.bump('mailOk'); anySuccess = true;
        log('info', 'email', `[演示] 邮件已投递 → ${history.to.join(', ')}`, { demo: true });
      } else {
        try {
          let result;
          for (let attempt = 0; attempt <= (Number(settings.retryCount) || 0); attempt++) {
            result = await sendEmail(subject, text, recipients);
            if (result.ok) break;
            if (attempt < (Number(settings.retryCount) || 0)) log('warn', 'email', `邮件发送失败，${attempt + 1} 次重试中: ${result.error}`);
          }
          history.status = result.ok ? 'success' : 'failed';
          history.error = result.ok ? '' : result.error;
          history.messageId = result.messageId || '';
          history.to = result.to || history.to;
          if (result.ok) { store.bump('mailOk'); anySuccess = true; log('info', 'email', `邮件已投递 → ${history.to.join(', ')} (${result.messageId})`); }
          else {
            store.bump('mailFail'); log('error', 'email', `邮件发送失败: ${result.error}`);
            store.enqueue('email', { subject, text, recipients }, result.error);
          }
        } catch (err) {
          history.status = 'failed'; history.error = err.message;
          store.bump('mailFail'); log('error', 'email', `邮件发送异常: ${err.message}`);
          store.enqueue('email', { subject, text, recipients }, err.message);
        }
      }
      store.add('emailHistory', history);
      const max = Number(settings.maxEmailHistory) || 500;
      if (store.get('emailHistory').length > max) store.set('emailHistory', store.get('emailHistory').slice(0, max));
    }
  }

  if (anySuccess) store.bump('forwarded');
  return { forwarded: anySuccess, ruleCount: matched.length };
}

export async function sendTestEmail(to) {
  const acc = store.get('accounts').email;
  const recipient = String(to || '').trim() || (acc.recipients || [])[0];
  if (!recipient) return { ok: false, error: '未配置收件人' };
  if (!acc.user || !acc.pass) {
    return { ok: false, error: '当前为演示模式（未配置 SMTP 账号），无法真实发信。可点击「注入一条演示消息」查看模拟邮件历史。' };
  }
  const body = '这是一封来自 Discord Relay Hub 的测试邮件。\n如果你收到它，说明 SMTP 配置正确，Discord 消息转发链路已就绪。';
  try {
    const result = await sendEmail('【Discord Relay】SMTP 配置测试', body, [recipient]);
    store.add('emailHistory', {
      ts: now(), ruleId: 'manual_test', ruleName: '手动测试',
      subject: '【Discord Relay】SMTP 配置测试',
      from: acc.from || acc.user, to: [recipient], preview: body,
      channel: 'system', author: 'manual-test', status: result.ok ? 'success' : 'failed',
      error: result.ok ? '' : result.error, messageId: result.messageId || '', demo: false,
    });
    if (result.ok) log('info', 'email', `测试邮件已发送 → ${recipient}`);
    else log('error', 'email', `测试邮件发送失败: ${result.error}`);
    return result;
  } catch (err) {
    log('error', 'email', `测试邮件异常: ${err.message}`);
    return { ok: false, error: err.message };
  }
}

export async function testDiscordAccount(token, tokenType = 'bot') {
  if (!token) return { ok: null, detail: '未配置 Token（演示模式）' };
  try {
    const r = await fetch('https://discord.com/api/v10/users/@me', {
      headers: { Authorization: tokenType === 'user' ? token : `Bot ${token}` },
      dispatcher: getDispatcher(),
      signal: AbortSignal.timeout(8000),
    });
    const d = await r.json();
    return r.ok ? { ok: true, detail: `${d.username}#${d.discriminator}` } : { ok: false, detail: d.message || `HTTP ${r.status}` };
  } catch (e) { return { ok: false, detail: e.message }; }
}

export async function testConnections() {
  const acc = store.get('accounts');
  const results = { discord: [], telegram: {}, email: {} };

  for (const da of acc.discordAccounts) {
    const r = await testDiscordAccount(da.token, da.tokenType);
    results.discord.push({ id: da.id, name: da.name, enabled: da.enabled, tokenType: da.tokenType, ...r });
  }
  if (!acc.discordAccounts.length) results.discord.push({ id: '', name: '默认账户', enabled: true, ok: null, detail: '未添加 Discord 账户' });

  if (acc.telegram.botToken) {
    try {
      const r = await fetch(`https://api.telegram.org/bot${acc.telegram.botToken}/getMe`, { signal: AbortSignal.timeout(8000) });
      const d = await r.json();
      results.telegram = r.ok && d.ok ? { ok: true, detail: `@${d.result.username}` } : { ok: false, detail: d.description || `HTTP ${r.status}` };
    } catch (e) { results.telegram = { ok: false, detail: e.message }; }
  } else results.telegram = { ok: null, detail: '演示模式 / 未配置 Token' };

  if (acc.email.user && acc.email.pass) {
    try {
      await getTransport(acc.email).verify();
      results.email = { ok: true, detail: `${acc.email.host}:${acc.email.port}` };
    } catch (e) { results.email = { ok: false, detail: e.message }; }
  } else results.email = { ok: null, detail: '演示模式 / 未配置 SMTP' };

  return results;
}
