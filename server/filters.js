import { store } from './store.js';

const lower = (v) => String(v || '').toLowerCase();

export function checkUserFilter(msg) {
  const entries = store.get('whitelist');
  const hit = (types, values) => entries.find((w) => w.enabled && types.includes(w.type) && values.some((v) => v && lower(v) === lower(w.value)));
  const allow = hit(['user', 'whitelist_user', 'bot'], [msg.authorId, msg.author]);
  const block = hit(['blacklist_user', 'blacklist_bot'], [msg.authorId, msg.author]);
  if (block) return { filtered: true, reason: `黑名单命中：${block.value}` };
  if (allow) return { filtered: false, reason: '用户白名单放行' };
  return { filtered: false, reason: '' };
}

export function checkFilters(msg, rule) {
  const settings = store.get('settings');
  const user = checkUserFilter(msg);
  if (user.filtered) return user;
  if (!settings.enableFilters) return { filtered: false, reason: '' };
  const cfg = rule.filterConfig;
  if (!cfg || !cfg.enabled) return { filtered: false, reason: '' };

  const text = String(msg.content || '');
  const len = text.length;
  if (cfg.minLength && len < Number(cfg.minLength)) return { filtered: true, reason: `内容过短（${len} < ${cfg.minLength}）` };
  if (cfg.maxLength && len > Number(cfg.maxLength)) return { filtered: true, reason: `内容过长（${len} > ${cfg.maxLength}）` };

  const kws = (cfg.keywords || []).map(lower).filter(Boolean);
  if (kws.length) {
    const found = kws.some((k) => lower(text).includes(k));
    if (cfg.mode === 'include' && !found) return { filtered: true, reason: '未包含指定关键词' };
    if (cfg.mode !== 'include' && found) return { filtered: true, reason: '命中排除关键词' };
  }
  if (cfg.regex) {
    try {
      const matched = new RegExp(cfg.regex, 'i').test(text);
      if (cfg.regexMode === 'include' && !matched) return { filtered: true, reason: '未匹配正则表达式' };
      if (cfg.regexMode !== 'include' && matched) return { filtered: true, reason: '正则排除命中' };
    } catch (err) { return { filtered: false, reason: `正则无效: ${err.message}` }; }
  }
  return { filtered: false, reason: '' };
}
