/* Discord Relay Hub — Console SPA */
const S = {
  data: null,
  page: 'overview',
  params: new URLSearchParams(),
  chips: {},
  editingRule: null,
  editingRep: null,
  editingWl: null,
  editingAccount: null,
  showAccountForm: false,
  editingTg: null,
  showTgForm: false,
  editingEm: null,
  showEmForm: false,
  editingFilter: null,
  showFilterForm: false,
  editingWatermark: null,
  showWatermarkForm: false,
  showRepForm: false,
  showWlForm: false,
  logsFilter: { level: 'all', source: 'all', q: '', limit: 200 },
  mailFilter: { status: 'all', q: '', limit: 200 },
  sse: null,
  refreshTimer: null,
  booted: false,
};

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const fmtNum = (n) => Number(n || 0).toLocaleString('zh-CN');
const fmtTime = (ts, withDate = true) => new Date(ts || 0).toLocaleString('zh-CN', {
  hour12: false, year: withDate ? 'numeric' : undefined, month: withDate ? '2-digit' : undefined,
  day: withDate ? '2-digit' : undefined, hour: '2-digit', minute: '2-digit', second: '2-digit',
});
const relTime = (ts) => {
  const s = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (s < 60) return `${s} 秒前`;
  if (s < 3600) return `${Math.floor(s / 60)} 分钟前`;
  if (s < 86400) return `${Math.floor(s / 3600)} 小时前`;
  return `${Math.floor(s / 86400)} 天前`;
};

let loginShown = false;

function showLogin(message = '') {
  if (loginShown) return;
  loginShown = true;
  document.body.insertAdjacentHTML('beforeend', `<div id="loginOverlay" class="login-overlay">
    <div class="login-card">
      <div class="login-brand">
        <div class="brand-mark">DR</div>
        <h2>Discord Relay Hub</h2>
        <p>请输入管理员凭证以继续</p>
      </div>
      <form id="loginForm">
        <div class="field"><label>用户名</label><input name="username" autocomplete="username" value="admin" required></div>
        <div class="field"><label>密码</label><input name="password" type="password" autocomplete="current-password" required autofocus></div>
        <div id="loginErr" class="login-err">${esc(message)}</div>
        <button class="btn btn-primary" type="submit" style="width:100%">登录控制台</button>
      </form>
      <div class="login-note">凭证由服务端 ADMIN_USER / ADMIN_PASS 配置</div>
    </div>
  </div>`);
  const form = $('#loginForm');
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = $('button[type=submit]', form);
    btn.disabled = true; btn.textContent = '登录中…';
    $('#loginErr').textContent = '';
    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: $('[name=username]', form).value, password: $('[name=password]', form).value }),
      });
      const j = await res.json();
      if (!j.ok) throw new Error(j.error || '登录失败');
      loginShown = false;
      $('#loginOverlay')?.remove();
      if (S.sse) { S.sse.close(); S.sse = null; }
      toast('登录成功', 'ok');
      await loadData();
      connectSSE();
    } catch (err) {
      $('#loginErr').textContent = err.message;
      btn.disabled = false; btn.textContent = '登录控制台';
    }
  });
  setTimeout(() => $('[name=password]', form)?.focus(), 50);
}

async function api(path, opts = {}) {
  const res = await fetch('/api/' + path, {
    headers: { 'Content-Type': 'application/json' },
    ...opts,
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  if (res.status === 401) {
    const body = await res.json().catch(() => ({}));
    if (body.code === 'UNAUTHORIZED') { showLogin(); throw new Error('请先登录'); }
  }
  const json = await res.json().catch(() => ({ ok: false, error: '响应解析失败' }));
  if (!json.ok) throw new Error(json.error || `HTTP ${res.status}`);
  return json.data;
}

function toast(msg, kind = '') {
  const host = $('#toastHost');
  const el = document.createElement('div');
  el.className = 'toast ' + kind;
  el.textContent = msg;
  host.appendChild(el);
  setTimeout(() => { el.style.opacity = '0'; el.style.transition = '.25s'; setTimeout(() => el.remove(), 260); }, 3200);
}

function showModal(title, body, foot = '') {
  $('#modalHost').innerHTML = `<div class="modal-backdrop" id="modalBackdrop">
    <div class="modal">
      <div class="modal-head">${esc(title)}</div>
      <div class="modal-body">${body}</div>
      <div class="modal-foot">${foot || '<button class="btn" data-action="close-modal">关闭</button>'}</div>
    </div>
  </div>`;
  $('#modalBackdrop').addEventListener('click', (e) => { if (e.target.id === 'modalBackdrop') closeModal(); });
}
function closeModal() { $('#modalHost').innerHTML = ''; }

function confirmDialog(title, message, onConfirm) {
  showModal(title, `<div>${esc(message)}</div>`, `<button class="btn" data-action="close-modal">取消</button><button class="btn btn-danger" id="confirmYes">确认删除</button>`);
  $('#confirmYes').onclick = async () => { closeModal(); await onConfirm(); };
}

/* ---------------- small builders ---------------- */
const badge = (text, tone = 'gray') => `<span class="badge ${tone}"><i class="dot"></i>${esc(text)}</span>`;
const statusBadge = (on) => badge(on ? '已启用' : '已停用', on ? 'green' : 'gray');
const switchHtml = (name, checked, label = '') => `<label class="field-inline">${label ? `<span class="tiny muted">${esc(label)}</span>` : ''}<span class="switch"><input type="checkbox" name="${name}" ${checked ? 'checked' : ''}><span></span></span></label>`;
const field = (label, name, value, opts = {}) => `<div class="field ${opts.full ? 'full' : ''}">
  <label>${esc(label)}</label>
  ${opts.textarea ? `<textarea class="textarea" name="${name}" rows="${opts.rows || 4}" placeholder="${esc(opts.placeholder || '')}">${esc(value ?? '')}</textarea>`
    : `<input class="input" type="${opts.type || 'text'}" name="${name}" value="${esc(value ?? '')}" placeholder="${esc(opts.placeholder || '')}" ${opts.min !== undefined ? `min="${opts.min}"` : ''} ${opts.max !== undefined ? `max="${opts.max}"` : ''}>`}
  ${opts.hint ? `<span class="hint">${opts.hint}</span>` : ''}
</div>`;

function chipBox(key, values = [], placeholder = '输入后回车添加') {
  return `<div class="chip-input" data-chip-box="${key}">
    ${(values || []).map((v) => `<span class="chip">${esc(v)}<button type="button" data-action="remove-chip" data-key="${key}" data-value="${esc(v)}">×</button></span>`).join('')}
    <input type="text" data-chip-input="${key}" placeholder="${esc(placeholder)}" autocomplete="off">
  </div>`;
}

function sparkline(values, color) {
  const w = 118, h = 42, max = Math.max(1, ...values);
  const pts = values.map((v, i) => `${(i / Math.max(1, values.length - 1)) * w},${h - (v / max) * (h - 6) - 3}`).join(' ');
  return `<svg class="spark" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none">
    <polyline points="${pts}" fill="none" stroke="${color}" stroke-width="2" stroke-linejoin="round" opacity=".85"/>
  </svg>`;
}

function activityChart(logs) {
  const W = 680, H = 168, pad = 26, buckets = 12, span = 60 * 60 * 1000;
  const start = Date.now() - span;
  const vals = Array(buckets).fill(0);
  logs.filter((l) => l.source === 'discord' && l.ts >= start).forEach((l) => {
    const i = Math.min(buckets - 1, Math.floor((l.ts - start) / (span / buckets)));
    vals[i]++;
  });
  const max = Math.max(2, ...vals);
  const bw = (W - pad * 2) / buckets;
  const grid = [0, .5, 1].map((f) => `<line x1="${pad}" y1="${pad + (H - pad * 2) * f}" x2="${W - pad}" y2="${pad + (H - pad * 2) * f}" stroke="#eef1f6" stroke-width="1"/>`).join('');
  const bars = vals.map((v, i) => {
    const bh = (v / max) * (H - pad * 2 - 8);
    const x = pad + i * bw + bw * .18;
    return `<rect x="${x}" y="${H - pad - bh}" width="${bw * .64}" height="${Math.max(2, bh)}" rx="3" fill="url(#chartGrad)"><title>${v} 条</title></rect>`;
  }).join('');
  const labels = vals.map((_, i) => i % 2 === 0 ? `<text x="${pad + i * bw + bw / 2}" y="${H - 6}" text-anchor="middle" font-size="9" fill="#9aa5b8">-${60 - i * 5}m</text>` : '').join('');
  return `<svg class="chart-svg" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none">
    <defs><linearGradient id="chartGrad" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#7c7cf0"/><stop offset="100%" stop-color="#a5a5f5"/></linearGradient></defs>
    ${grid}${bars}${labels}
  </svg>`;
}

/* ---------------- pages ---------------- */
const PAGES = {
  overview: {
    title: '概览', crumb: '监控中心',
    render() {
      const d = S.data, st = d.stats, logs = d.logs;
      const rate = st.detected ? Math.round((st.forwarded / st.detected) * 100) : 0;
      const buckets = (n) => {
        const arr = Array(8).fill(0);
        logs.slice().reverse().filter((l) => l.source === 'discord').slice(-n).forEach((l, i) => { arr[Math.floor(i / Math.max(1, n) * 8)]++; });
        return arr;
      };
      const spark = buckets(24);
      const cards = [
        { label: '检测消息', value: st.detected, foot: '自服务启动累计', icon: '📥', tone: 'purple', color: '#5b5bd6', spark },
        { label: '成功转发', value: st.forwarded, foot: `<b>${rate}%</b> 转发成功率`, icon: '🚀', tone: 'green', color: '#16a37a', spark: spark.map((x) => x + 1) },
        { label: 'Telegram 投递', value: st.tgOk, foot: `失败 ${st.tgFail} 次`, icon: '✈️', tone: 'blue', color: '#2c7be5', spark: spark.map((x) => x * 2) },
        { label: '邮件投递', value: st.mailOk, foot: `失败 ${st.mailFail} 次`, icon: '📧', tone: 'amber', color: '#d99018', spark: spark.map((x) => x + 2) },
      ];
      const acc = d.accounts;
      const conns = [
        { icon: '💬', bg: 'var(--accent-soft)', name: 'Discord', desc: `${(acc.discordAccounts || []).length} 个账户 · ${d.runtime?.connectedAccounts || 0} 个已连接`, tone: (d.runtime?.connectedAccounts || 0) > 0 ? 'green' : 'amber', text: (d.runtime?.connectedAccounts || 0) > 0 ? '已连接' : '演示中' },
        { icon: '✈️', bg: 'var(--blue-soft)', name: 'Telegram', desc: acc.telegram.botToken ? `Bot 已配置 · ${acc.telegram.chatId || '默认会话'}` : '演示模式 · 转发记录仍会写入历史', tone: acc.telegram.botToken ? 'green' : 'amber', text: acc.telegram.botToken ? '已配置' : '演示中' },
        { icon: '📧', bg: 'var(--green-soft)', name: 'Email / SMTP', desc: acc.email.user ? `${acc.email.host}:${acc.email.port} · ${acc.email.user}` : '演示模式 · 未配置 SMTP 账号', tone: acc.email.user ? 'green' : 'amber', text: acc.email.user ? '已配置' : '演示中' },
      ];
      const topRules = [...d.rules].sort((a, b) => (b.hits || 0) - (a.hits || 0)).slice(0, 5);
      const maxHit = Math.max(1, ...topRules.map((r) => r.hits || 0));
      const recent = logs.slice(0, 8);
      return `<div class="stack">
        <div class="grid grid-4">
          ${cards.map((c) => `<div class="card stat-card">
            <div class="stat-top"><span class="stat-icon ${c.tone}">${c.icon}</span><span class="stat-label">${c.label}</span></div>
            <div class="stat-value">${fmtNum(c.value)}</div>
            <div class="stat-foot">${c.foot}</div>
            ${sparkline(c.spark, c.color)}
          </div>`).join('')}
        </div>

        <div class="grid grid-21">
          <div class="card">
            <div class="card-head"><div><h2>消息流量趋势</h2><p>最近 60 分钟检测到的 Discord 消息（每 5 分钟一个区间）</p></div>${badge(d.runtime?.demo ? '演示数据' : '实时', d.runtime?.demo ? 'purple' : 'green')}</div>
            <div class="chart-box">${activityChart(logs)}</div>
          </div>
          <div class="card">
            <div class="card-head"><div><h2>规则命中排行</h2><p>按累计命中次数排序</p></div><button class="btn btn-sm" data-action="nav" data-page="rules">管理规则</button></div>
            <div class="card-body">
              ${topRules.length ? topRules.map((r) => `<div class="bar-track">
                <span class="bar-label" title="${esc(r.name)}">${esc(r.name)}</span>
                <span class="bar-bg"><span class="bar-fill" style="width:${Math.round((r.hits || 0) / maxHit * 100)}%"></span></span>
                <span class="bar-num">${r.hits || 0}</span>
              </div>`).join('') : '<div class="empty">暂无规则</div>'}
            </div>
          </div>
        </div>

        <div class="grid grid-3">
          ${conns.map((c) => `<div class="conn-card">
            <div class="conn-icon" style="background:${c.bg}">${c.icon}</div>
            <div><h3>${c.name} ${badge(c.text, c.tone)}</h3><p>${esc(c.desc)}</p></div>
          </div>`).join('')}
        </div>

        <div class="grid grid-21">
          <div class="card">
            <div class="card-head"><div><h2>实时日志</h2><p>最新的转发事件流</p></div><button class="btn btn-sm" data-action="nav" data-page="logs">查看全部</button></div>
            <div class="log-list">
              ${recent.length ? recent.map((l) => `<div class="log-row">
                <span class="log-time">${fmtTime(l.ts, false)}</span>
                <span class="log-level ${l.level}">${l.level}</span>
                <span class="log-source">${esc(l.source)}</span>
                <span class="log-msg">${esc(l.message)}</span>
              </div>`).join('') : '<div class="empty">暂无日志</div>'}
            </div>
          </div>
          <div class="card">
            <div class="card-head"><div><h2>快捷操作</h2><p>常用调试与维护入口</p></div></div>
            <div class="card-body stack" style="gap:10px">
              <button class="btn btn-primary" data-action="test-connections">🔌 测试全部连接</button>
              <button class="btn" data-action="trigger-demo">⚡ 注入一条演示消息</button>
              <button class="btn" data-action="nav" data-page="add-rule">➕ 新建转发规则</button>
              <button class="btn" data-action="nav" data-page="settings">⚙️ 调整全局设置</button>
              <div class="tiny muted" style="margin-top:4px;line-height:1.7">
                服务已运行 ${relTime(st.startedAt)}。${d.runtime?.demo ? '当前处于演示模式，每 4.5 秒自动注入一条模拟 Discord 消息。' : '正在监听真实 Discord 消息。'}
              </div>
            </div>
          </div>
        </div>
      </div>`;
    },
  },

  accounts: {
    title: '账户', crumb: '转发配置',
    render() {
      const a = S.data.accounts;
      const daList = a.discordAccounts || [];
      const tgList = a.telegram.targets || [];
      const emList = a.email.targets || [];
      const tgName = (id) => (tgList.find((t) => t.id === id) || {}).name || id;
      const emName = (id) => (emList.find((t) => t.id === id) || {}).address || id;
      const linksTo = (kind, id) => daList.filter((d) => (kind === 'tg' ? d.telegramTargets : d.emailTargets).includes(id)).map((d) => d.name);
      const editing = S.editingAccount;

      const daForm = `<div class="card" id="daForm" style="display:${S.showAccountForm || editing ? 'block' : 'none'}">
        <div class="card-head"><h2>${editing ? '编辑 Discord 账户' : '添加 Discord 账户'}</h2><button class="btn btn-sm" data-action="cancel-da">收起</button></div>
        <div class="card-body form-grid">
          ${field('账户名称', 'da_name', editing?.name || '', { placeholder: '例如：客服账号 / 订单账号' })}
          <div class="field"><label>账户类型</label><select class="select" name="da_tokenType">
            <option value="user" ${(editing?.tokenType || 'user') === 'user' ? 'selected' : ''}>用户账号（User Token）</option>
            <option value="bot" ${editing?.tokenType === 'bot' ? 'selected' : ''}>机器人账号（Bot Token）</option>
          </select><span class="hint">用户账号使用 discord.js-selfbot-v13，需自行承担账号风险。</span></div>
          ${field('监听服务器 ID（可选）', 'da_guildId', editing?.guildId || '', { placeholder: '留空则监听全部服务器' })}
          ${field('Token', 'da_token', editing?.token || '', { type: 'password', full: true, placeholder: '用户 Token 或 Bot Token', hint: '⚠️ Token 仅保存在本地 data/db.json，请勿提交到版本库。' })}
          <div class="field full"><label>绑定的 Telegram 目标（可多选）</label>
            <div class="row">${tgList.length ? tgList.map((t) => `<label class="checkline" style="padding:4px 10px;border:1px solid var(--border);border-radius:7px">
              <input type="checkbox" data-da-tg="${t.id}" ${editing?.telegramTargets?.includes(t.id) ? 'checked' : ''}> ${esc(t.name)} <span class="tiny muted mono">${esc(t.chatId)}</span></label>`).join('') : '<span class="muted tiny">请先在下方添加 Telegram 目标</span>'}</div>
          </div>
          <div class="field full"><label>绑定的 Email 目标（可多选）</label>
            <div class="row">${emList.length ? emList.map((t) => `<label class="checkline" style="padding:4px 10px;border:1px solid var(--border);border-radius:7px">
              <input type="checkbox" data-da-em="${t.id}" ${editing?.emailTargets?.includes(t.id) ? 'checked' : ''}> ${esc(t.name)} <span class="tiny muted mono">${esc(t.address)}</span></label>`).join('') : '<span class="muted tiny">请先在下方添加 Email 目标</span>'}</div>
          </div>
          <div class="field full"><label class="checkline"><input type="checkbox" name="da_enabled" ${(editing ? editing.enabled !== false : true) ? 'checked' : ''}> 启用该账户</label></div>
          <div class="field full form-actions"><button class="btn btn-primary" data-action="save-da">${editing ? '保存修改' : '添加 Discord 账户'}</button></div>
        </div>
      </div>`;

      const tgEditing = S.editingTg;
      const tgForm = `<div class="card" id="tgForm" style="display:${S.showTgForm || tgEditing ? 'block' : 'none'}">
        <div class="card-head"><h2>${tgEditing ? '编辑 Telegram 目标' : '新增 Telegram 目标'}</h2><button class="btn btn-sm" data-action="cancel-tg">收起</button></div>
        <div class="card-body form-grid cols-3">
          ${field('目标名称', 'tg_name', tgEditing?.name || '', { placeholder: '例如：运营群' })}
          ${field('Chat ID', 'tg_chatId', tgEditing?.chatId || '', { placeholder: '-1001234567890' })}
          <div class="field"><label class="checkline"><input type="checkbox" name="tg_enabled" ${(tgEditing ? tgEditing.enabled !== false : true) ? 'checked' : ''}> 启用</label></div>
          <div class="field full form-actions"><button class="btn btn-primary" data-action="save-tg">${tgEditing ? '保存修改' : '添加目标'}</button></div>
        </div>
      </div>`;

      const emEditing = S.editingEm;
      const emForm = `<div class="card" id="emForm" style="display:${S.showEmForm || emEditing ? 'block' : 'none'}">
        <div class="card-head"><h2>${emEditing ? '编辑 Email 目标' : '新增 Email 目标'}</h2><button class="btn btn-sm" data-action="cancel-em">收起</button></div>
        <div class="card-body form-grid cols-3">
          ${field('目标名称', 'em_name', emEditing?.name || '', { placeholder: '例如：运维组' })}
          ${field('邮箱地址', 'em_address', emEditing?.address || '', { placeholder: 'oncall@example.com' })}
          <div class="field"><label class="checkline"><input type="checkbox" name="em_enabled" ${(emEditing ? emEditing.enabled !== false : true) ? 'checked' : ''}> 启用</label></div>
          <div class="field full form-actions"><button class="btn btn-primary" data-action="save-em">${emEditing ? '保存修改' : '添加目标'}</button></div>
        </div>
      </div>`;

      return `<div class="stack">
        <div class="grid grid-4">
          <div class="card stat-card"><div class="stat-top"><span class="stat-icon purple">💬</span><span class="stat-label">Discord 账户</span></div><div class="stat-value">${daList.length}</div><div class="stat-foot">已连接 ${S.data.runtime?.connectedAccounts || 0} 个</div></div>
          <div class="card stat-card"><div class="stat-top"><span class="stat-icon blue">✈️</span><span class="stat-label">Telegram 目标</span></div><div class="stat-value">${tgList.length}</div><div class="stat-foot">${tgList.filter((t) => t.enabled).length} 个启用中</div></div>
          <div class="card stat-card"><div class="stat-top"><span class="stat-icon green">📧</span><span class="stat-label">Email 目标</span></div><div class="stat-value">${emList.length}</div><div class="stat-foot">${emList.filter((t) => t.enabled).length} 个启用中</div></div>
          <div class="card stat-card"><div class="stat-top"><span class="stat-icon amber">🔗</span><span class="stat-label">映射关系</span></div><div class="stat-value">${daList.reduce((s, d) => s + (d.telegramTargets?.length || 0) + (d.emailTargets?.length || 0), 0)}</div><div class="stat-foot">账户 → 目标绑定数</div></div>
        </div>

        <div class="card">
          <div class="card-head"><div><h2>Discord 账户 (${daList.length})</h2><p>每个账户可独立绑定多个 Telegram / Email 目标，目标也可被多个账户共用</p></div>
            <div class="row"><button class="btn btn-sm" data-action="test-connections">🔌 测试全部</button><button class="btn btn-sm" data-action="restart-all">↻ 重启全部</button><button class="btn btn-primary btn-sm" data-action="add-da">➕ 添加账户</button></div></div>
          <div class="table-wrap"><table>
            <thead><tr><th>账户</th><th>类型 / Token</th><th>状态</th><th>Telegram 目标</th><th>Email 目标</th><th>操作</th></tr></thead>
            <tbody>${daList.length ? daList.map((d) => `<tr>
              <td><div class="cell-title">${esc(d.name)}</div><div class="cell-sub">${d.guildId ? 'Guild ' + esc(d.guildId) : '监听全部服务器'}</div></td>
              <td>${badge(d.tokenType === 'user' ? '用户' : 'Bot', d.tokenType === 'user' ? 'purple' : 'blue')} ${badge(d.token ? '已配置' : '演示', d.token ? 'green' : 'amber')}</td>
              <td>${badge(d.status === 'online' ? '在线' : d.enabled ? (d.token ? '待连接' : '演示中') : '已停用', d.status === 'online' ? 'green' : d.enabled ? 'amber' : 'gray')}</td>
              <td class="tiny">${(d.telegramTargets || []).length ? d.telegramTargets.map((id) => `<span class="badge blue" style="margin:1px">${esc(tgName(id))}</span>`).join('') : '<span class="muted">—</span>'}</td>
              <td class="tiny">${(d.emailTargets || []).length ? d.emailTargets.map((id) => `<span class="badge green" style="margin:1px">${esc(emName(id))}</span>`).join('') : '<span class="muted">—</span>'}</td>
              <td><div class="action-group">
                <button class="icon-btn" data-action="test-da" data-id="${d.id}">测试</button>
                <button class="icon-btn" data-action="restart-da" data-id="${d.id}">重启</button>
                <button class="icon-btn" data-action="toggle-da" data-id="${d.id}">${d.enabled ? '停用' : '启用'}</button>
                <button class="icon-btn" data-action="edit-da" data-id="${d.id}">编辑</button>
                <button class="icon-btn danger" data-action="delete-da" data-id="${d.id}">删除</button>
              </div></td>
            </tr>`).join('') : `<tr><td colspan="6"><div class="empty"><div class="big">💬</div>还没有 Discord 账户，点击右上角添加</div></td></tr>`}</tbody>
          </table></div>
        </div>
        ${daForm}

        <div class="card">
          <div class="card-head"><div><h2>目标 → 账户映射总览</h2><p>同一目标可被多个 Discord 账户共用，同一账户也可绑定多个目标</p></div></div>
          <div class="table-wrap"><table>
            <thead><tr><th>类型</th><th>目标</th><th>地址 / Chat ID</th><th>关联的 Discord 账户</th><th>状态</th></tr></thead>
            <tbody>
              ${tgList.map((t) => `<tr><td>${badge('Telegram', 'blue')}</td><td class="cell-title">${esc(t.name)}</td><td class="tiny mono">${esc(t.chatId)}</td>
                <td class="tiny">${linksTo('tg', t.id).length ? linksTo('tg', t.id).map((n) => `<span class="badge gray" style="margin:1px">${esc(n)}</span>`).join('') : '<span class="muted">未绑定</span>'}</td>
                <td>${statusBadge(t.enabled)}</td></tr>`).join('')}
              ${emList.map((t) => `<tr><td>${badge('Email', 'green')}</td><td class="cell-title">${esc(t.name)}</td><td class="tiny mono">${esc(t.address)}</td>
                <td class="tiny">${linksTo('em', t.id).length ? linksTo('em', t.id).map((n) => `<span class="badge gray" style="margin:1px">${esc(n)}</span>`).join('') : '<span class="muted">未绑定</span>'}</td>
                <td>${statusBadge(t.enabled)}</td></tr>`).join('')}
              ${!tgList.length && !emList.length ? `<tr><td colspan="5"><div class="empty">暂无目标</div></td></tr>` : ''}
            </tbody>
          </table></div>
        </div>

        <div class="grid grid-2">
          <div class="card">
            <div class="card-head"><div><h2>Telegram 目标 (${tgList.length})</h2><p>可复用的 Chat ID 条目</p></div><button class="btn btn-primary btn-sm" data-action="add-tg">➕ 添加</button></div>
            <div class="table-wrap"><table>
              <thead><tr><th>名称</th><th>Chat ID</th><th>状态</th><th>操作</th></tr></thead>
              <tbody>${tgList.length ? tgList.map((t) => `<tr><td class="cell-title">${esc(t.name)}</td><td class="tiny mono">${esc(t.chatId)}</td><td>${statusBadge(t.enabled)}</td>
                <td><div class="action-group"><button class="icon-btn" data-action="edit-tg" data-id="${t.id}">编辑</button><button class="icon-btn danger" data-action="delete-tg" data-id="${t.id}">删除</button></div></td></tr>`).join('') : `<tr><td colspan="4"><div class="empty">暂无目标</div></td></tr>`}</tbody>
            </table></div>
          </div>
          <div class="card">
            <div class="card-head"><div><h2>Email 目标 (${emList.length})</h2><p>可复用的收件人条目</p></div><button class="btn btn-primary btn-sm" data-action="add-em">➕ 添加</button></div>
            <div class="table-wrap"><table>
              <thead><tr><th>名称</th><th>邮箱地址</th><th>状态</th><th>操作</th></tr></thead>
              <tbody>${emList.length ? emList.map((t) => `<tr><td class="cell-title">${esc(t.name)}</td><td class="tiny mono">${esc(t.address)}</td><td>${statusBadge(t.enabled)}</td>
                <td><div class="action-group"><button class="icon-btn" data-action="edit-em" data-id="${t.id}">编辑</button><button class="icon-btn danger" data-action="delete-em" data-id="${t.id}">删除</button></div></td></tr>`).join('') : `<tr><td colspan="4"><div class="empty">暂无目标</div></td></tr>`}</tbody>
            </table></div>
          </div>
        </div>
        ${tgForm}
        ${emForm}

        <div class="card">
          <div class="card-head"><div><h2>全局通道配置</h2><p>Telegram Bot 凭证与 SMTP 发信账户，供所有 Discord 账户共用</p></div>
            <button class="btn btn-primary btn-sm" data-action="save-accounts">保存全局配置</button></div>
          <div class="card-body form-grid cols-3">
            ${field('Telegram Bot Token', 'telegram_token', a.telegram.botToken, { type: 'password', placeholder: '123456:AA...' })}
            ${field('Telegram 默认 Chat ID', 'telegram_chatId', a.telegram.chatId, { placeholder: '-1001234567890', hint: '未绑定目标时作为兜底会话' })}
            ${field('SMTP 主机', 'email_host', a.email.host)}
            ${field('端口', 'email_port', a.email.port, { type: 'number' })}
            <div class="field"><label>加密方式</label><label class="checkline">${switchHtml('email_secure', a.email.secure, 'SSL / TLS (465)')}</label></div>
            ${field('邮箱账号', 'email_user', a.email.user)}
            ${field('密码 / 授权码', 'email_pass', a.email.pass, { type: 'password' })}
            ${field('发件人显示名', 'email_from', a.email.from, { placeholder: 'Discord Relay <relay@example.com>' })}
          </div>
        </div>
      </div>`;
    },
  },

  rules: {
    title: '规则', crumb: '转发配置',
    render() {
      const rules = S.data.rules;
      const q = (S._ruleQ || '').toLowerCase();
      const list = rules.filter((r) => !q || `${r.name} ${(r.keywords || []).join(' ')}`.toLowerCase().includes(q));
      return `<div class="stack">
        <div class="card">
          <div class="card-head">
            <div><h2>转发规则 (${rules.length})</h2><p>按优先级从高到低匹配；命中后执行 Telegram 与邮件转发</p></div>
            <button class="btn btn-primary btn-sm" data-action="nav" data-page="add-rule">➕ 添加规则</button>
          </div>
          <div class="filter-bar">
            <input class="input grow" id="ruleSearch" placeholder="搜索规则名或关键词…" value="${esc(S._ruleQ || '')}">
            <span class="badge gray">启用 ${rules.filter((r) => r.enabled).length} 条</span>
            <span class="badge purple">累计命中 ${fmtNum(rules.reduce((s, r) => s + (r.hits || 0), 0))} 次</span>
          </div>
          <div class="table-wrap">
            <table>
              <thead><tr><th>规则名称</th><th>匹配条件</th><th>来源</th><th>转发目标</th><th>命中</th><th>状态</th><th>操作</th></tr></thead>
              <tbody>${list.length ? list.map((r) => {
                const cond = r.matchType === 'all' ? '全部消息' : r.matchType === 'regex' ? `<span class="mono">/${esc(r.regex)}/i</span>` : (r.keywords || []).slice(0, 3).map((k) => `<span class="badge gray">${esc(k)}</span>`).join(' ') || '—';
                const targets = [r.telegram ? badge('Telegram', 'blue') : '', r.email ? badge('Email', 'green') : ''].join(' ');
                return `<tr>
                  <td><div class="cell-title">${esc(r.name)}</div><div class="cell-sub">优先级 ${r.priority || 0} · ${r.cooldownSec ? `冷却 ${r.cooldownSec}s` : '无冷却'}</div></td>
                  <td>${cond}</td>
                  <td><span class="tiny muted">${esc((r.sourceChannels || []).includes('*') ? '所有频道' : (r.sourceChannels || []).join(', '))}</span>
                    <div class="cell-sub">${(r.sourceAccounts || []).length ? esc(r.sourceAccounts.map((id) => (S.data.accounts.discordAccounts.find((d) => d.id === id) || {}).name || id).join(', ')) : '全部 Discord 账户'}</div></td>
                  <td>${targets || '<span class="muted">—</span>'}</td>
                  <td><b>${fmtNum(r.hits || 0)}</b></td>
                  <td>${statusBadge(r.enabled)}</td>
                  <td><div class="action-group">
                    <button class="icon-btn" data-action="toggle-rule" data-id="${r.id}">${r.enabled ? '停用' : '启用'}</button>
                    <button class="icon-btn" data-action="edit-rule" data-id="${r.id}">编辑</button>
                    <button class="icon-btn danger" data-action="delete-rule" data-id="${r.id}">删除</button>
                  </div></td>
                </tr>`;
              }).join('') : `<tr><td colspan="7"><div class="empty"><div class="big">📋</div>没有匹配的规则</div></td></tr>`}</tbody>
            </table>
          </div>
        </div>
      </div>`;
    },
  },

  'add-rule': {
    title: '添加规则', crumb: '转发配置',
    render() {
      const r = S.editingRule;
      const def = r || { name: '', enabled: true, priority: 10, matchType: 'keyword', keywords: [], regex: '', sourceChannels: ['*'], channelIds: [], sourceAccounts: [], fromUsers: [], excludeKeywords: [], telegram: true, telegramChats: [], email: true, emailRecipients: [], template: '【{channel}】{author}：{content}', useReplacements: true, cooldownSec: 0 };
      return `<div class="stack">
        <div class="card">
          <div class="card-head"><div><h2>${r ? '编辑规则' : '新建转发规则'}</h2><p>定义消息匹配条件与转发目标</p></div>
            <button class="btn btn-sm" data-action="nav" data-page="rules">← 返回规则列表</button></div>
          <div class="card-body">
            <div class="section-title">基本信息</div>
            <div class="form-grid">
              ${field('规则名称', 'name', def.name, { placeholder: '例如：订单通知' })}
              ${field('优先级', 'priority', def.priority, { type: 'number', hint: '数值越大越优先匹配' })}
              <div class="field"><label>匹配类型</label>
                <select class="select" name="matchType">
                  <option value="keyword" ${def.matchType === 'keyword' ? 'selected' : ''}>关键词包含</option>
                  <option value="regex" ${def.matchType === 'regex' ? 'selected' : ''}>正则表达式</option>
                  <option value="all" ${def.matchType === 'all' ? 'selected' : ''}>全部消息</option>
                </select>
              </div>
              <div class="field"><label>启用状态</label><label class="checkline">${switchHtml('enabled', def.enabled, '启用该规则')}</label></div>
              <div class="field full"><label>关键词（逗号分隔）</label><input class="input" name="keywords" value="${esc((def.keywords || []).join(', '))}" placeholder="订单, 支付, payment"><span class="hint">匹配类型选择「关键词包含」时生效，不区分大小写。</span></div>
              <div class="field full"><label>正则表达式</label><input class="input mono" name="regex" value="${esc(def.regex || '')}" placeholder="(退款|refund)[^\\n]{0,40}"><span class="hint">匹配类型选择「正则表达式」时生效。</span></div>
            </div>

            <div class="section-title">来源与过滤</div>
            <div class="form-grid">
              <div class="field full"><label>来源 Discord 账户（留空表示全部账户）</label>
                <div class="row">${(S.data.accounts.discordAccounts || []).map((d) => `<label class="checkline" style="padding:4px 10px;border:1px solid var(--border);border-radius:7px">
                  <input type="checkbox" data-source-account="${d.id}" ${(def.sourceAccounts || []).includes(d.id) ? 'checked' : ''}> ${esc(d.name)}</label>`).join('') || '<span class="muted tiny">尚未添加 Discord 账户</span>'}</div>
                <span class="hint">不勾选 = 所有 Discord 账户的消息都可命中该规则；勾选后仅所选账户生效。</span>
              </div>
              <div class="field full"><label>来源频道名称（留空或填 * 表示所有频道）</label>${chipBox('sourceChannels', def.sourceChannels, '输入频道名或 *，回车添加')}</div>
              <div class="field full"><label>Discord 频道 ID（精确匹配，可多个；留空则不限制）</label>${chipBox('channelIds', def.channelIds, '输入频道 ID，回车添加')}
                <span class="hint">一个频道可命中多条规则并投递到多个 Telegram 目标，形成多对多映射；可再到「过滤器」「水印」页为该规则单独配置。</span></div>
              <div class="field"><label>限定发送者（可选）</label>${chipBox('fromUsers', def.fromUsers, '用户名 / ID，回车添加')}</div>
              <div class="field"><label>排除关键词（可选）</label>${chipBox('excludeKeywords', def.excludeKeywords, '命中则不转发')}</div>
            </div>

            <div class="section-title">转发目标</div>
            <div class="form-grid">
              <div class="field full"><label class="checkline"><input type="checkbox" name="telegram" ${def.telegram ? 'checked' : ''}> 转发到 Telegram</label>
                ${chipBox('telegramChats', def.telegramChats, 'Chat ID，留空使用账户默认会话')}</div>
              <div class="field full"><label class="checkline"><input type="checkbox" name="email" ${def.email ? 'checked' : ''}> 转发到 Email</label>
                ${chipBox('emailRecipients', def.emailRecipients, '邮箱地址，回车添加')}</div>
              <div class="field full"><label>消息模板</label>
                <textarea class="textarea" name="template" rows="3">${esc(def.template || '')}</textarea>
                <span class="hint">可用变量：<span class="mono">{content}</span> <span class="mono">{channel}</span> <span class="mono">{channelId}</span> <span class="mono">{author}</span> <span class="mono">{authorId}</span> <span class="mono">{rule}</span></span>
              </div>
            </div>

            <div class="section-title">高级选项</div>
            <div class="form-grid">
              <div class="field"><label class="checkline"><input type="checkbox" name="useReplacements" ${def.useReplacements !== false ? 'checked' : ''}> 应用替换规则</label></div>
              ${field('冷却时间（秒）', 'cooldownSec', def.cooldownSec, { type: 'number', hint: '同一规则在冷却期内只转发一次，0 表示不限制。' })}
            </div>

            <div class="form-actions" style="margin-top:22px">
              <button class="btn" data-action="nav" data-page="rules">取消</button>
              <button class="btn btn-primary" data-action="save-rule">${r ? '保存修改' : '创建规则'}</button>
            </div>
          </div>
        </div>
      </div>`;
    },
  },

  replacements: {
    title: '替换规则', crumb: '转发配置',
    render() {
      const list = [...S.data.replacements].sort((a, b) => (a.order || 0) - (b.order || 0));
      const editing = S.editingRep;
      const def = editing || { name: '', mode: 'regex', find: '', replace: '', flags: 'g', order: list.length + 1, scope: 'all', enabled: true };
      const form = `<div class="card" id="repForm" style="display:${S.showRepForm || editing ? 'block' : 'none'}">
        <div class="card-head"><h2>${editing ? '编辑替换规则' : '新增替换规则'}</h2><button class="btn btn-sm" data-action="cancel-rep">收起</button></div>
        <div class="card-body form-grid cols-3">
          ${field('名称', 'rep_name', def.name)}
          <div class="field"><label>模式</label><select class="select" name="rep_mode">
            <option value="regex" ${def.mode === 'regex' ? 'selected' : ''}>正则表达式</option>
            <option value="text" ${def.mode === 'text' ? 'selected' : ''}>普通文本</option>
          </select></div>
          ${field('执行顺序', 'rep_order', def.order, { type: 'number' })}
          ${field('查找内容', 'rep_find', def.find, { placeholder: '1[3-9]\\d{9}' })}
          ${field('替换为', 'rep_replace', def.replace, { placeholder: '1**********' })}
          ${field('正则标志', 'rep_flags', def.flags, { placeholder: 'g / gi / gim' })}
          <div class="field full"><label>作用范围</label><select class="select" name="rep_scope">
            <option value="all">所有规则</option>
            ${S.data.rules.map((r) => `<option value="${r.id}" ${def.scope === r.id ? 'selected' : ''}>仅规则：${esc(r.name)}</option>`).join('')}
          </select></div>
          <div class="field full"><label class="checkline"><input type="checkbox" name="rep_enabled" ${def.enabled ? 'checked' : ''}> 启用该替换规则</label></div>
          <div class="field full form-actions"><button class="btn btn-primary" data-action="save-rep">${editing ? '保存修改' : '添加替换规则'}</button></div>
        </div>
      </div>`;
      return `<div class="stack">
        <div class="card">
          <div class="card-head"><div><h2>内容替换规则 (${list.length})</h2><p>转发前按执行顺序对消息内容做脱敏或格式化处理</p></div>
            <button class="btn btn-primary btn-sm" data-action="add-rep">➕ 添加替换规则</button></div>
          <div class="table-wrap"><table>
            <thead><tr><th>顺序</th><th>名称</th><th>模式</th><th>查找 → 替换</th><th>作用范围</th><th>状态</th><th>操作</th></tr></thead>
            <tbody>${list.length ? list.map((r) => `<tr>
              <td><b>${r.order || 0}</b></td>
              <td class="cell-title">${esc(r.name)}</td>
              <td>${badge(r.mode === 'regex' ? '正则' : '文本', r.mode === 'regex' ? 'purple' : 'blue')}</td>
              <td><div class="mono tiny">${esc(r.find)}</div><div class="tiny muted">→ ${esc(r.replace)} ${r.flags ? `(${esc(r.flags)})` : ''}</div></td>
              <td class="tiny muted">${r.scope === 'all' ? '所有规则' : esc((S.data.rules.find((x) => x.id === r.scope) || {}).name || r.scope)}</td>
              <td>${statusBadge(r.enabled)}</td>
              <td><div class="action-group">
                <button class="icon-btn" data-action="edit-rep" data-id="${r.id}">编辑</button>
                <button class="icon-btn danger" data-action="delete-rep" data-id="${r.id}">删除</button>
              </div></td>
            </tr>`).join('') : `<tr><td colspan="7"><div class="empty"><div class="big">🔄</div>暂无替换规则</div></td></tr>`}</tbody>
          </table></div>
        </div>
        ${form}
      </div>`;
    },
  },

  whitelist: {
    title: '白名单', crumb: '转发配置',
    render() {
      const list = S.data.whitelist;
      const WL_LABEL = { user: '用户白名单', role: '角色', channel: '频道', keyword: '关键词', whitelist_user: '用户白名单', blacklist_user: '用户黑名单', bot: '机器人白名单', blacklist_bot: '机器人黑名单' };
      const editing = S.editingWl;
      const def = editing || { type: 'user', value: '', note: '', enabled: true };
      const form = `<div class="card" id="wlForm" style="display:${S.showWlForm || editing ? 'block' : 'none'}">
        <div class="card-head"><h2>${editing ? '编辑白名单项' : '新增白名单项'}</h2><button class="btn btn-sm" data-action="cancel-wl">收起</button></div>
        <div class="card-body form-grid cols-3">
          <div class="field"><label>类型</label><select class="select" name="wl_type">
            ${['user', 'whitelist_user', 'blacklist_user', 'bot', 'blacklist_bot', 'channel', 'role', 'keyword'].map((t) => `<option value="${t}" ${def.type === t ? 'selected' : ''}>${WL_LABEL[t]}</option>`).join('')}
          </select></div>
          ${field('值', 'wl_value', def.value, { placeholder: '用户名 / 频道名 / 角色名 / 关键词' })}
          ${field('备注', 'wl_note', def.note, { placeholder: '说明该项用途' })}
          <div class="field full"><label class="checkline"><input type="checkbox" name="wl_enabled" ${def.enabled ? 'checked' : ''}> 启用</label></div>
          <div class="field full form-actions"><button class="btn btn-primary" data-action="save-wl">${editing ? '保存修改' : '添加白名单项'}</button></div>
        </div>
      </div>`;
      return `<div class="stack">
        <div class="card">
          <div class="card-head"><div><h2>白名单 (${list.length})</h2><p>命中白名单的消息可跳过关键词过滤；开启「严格白名单」后仅白名单来源会被处理</p></div>
            <button class="btn btn-primary btn-sm" data-action="add-wl">➕ 添加白名单项</button></div>
          <div class="table-wrap"><table>
            <thead><tr><th>类型</th><th>值</th><th>备注</th><th>状态</th><th>添加时间</th><th>操作</th></tr></thead>
            <tbody>${list.length ? list.map((w) => `<tr>
              <td>${badge(WL_LABEL[w.type] || w.type, /blacklist/.test(w.type) ? 'red' : 'purple')}</td>
              <td class="cell-title mono">${esc(w.value)}</td>
              <td class="tiny muted">${esc(w.note || '—')}</td>
              <td>${statusBadge(w.enabled)}</td>
              <td class="tiny muted">${fmtTime(w.createdAt)}</td>
              <td><div class="action-group">
                <button class="icon-btn" data-action="edit-wl" data-id="${w.id}">编辑</button>
                <button class="icon-btn danger" data-action="delete-wl" data-id="${w.id}">删除</button>
              </div></td>
            </tr>`).join('') : `<tr><td colspan="6"><div class="empty"><div class="big">👥</div>暂无白名单项</div></td></tr>`}</tbody>
          </table></div>
        </div>
        ${form}
      </div>`;
    },
  },

  email: {
    title: 'Email', crumb: '转发配置',
    render() {
      const a = S.data.accounts.email;
      const st = S.data.stats;
      const today = S.data.emailHistory.filter((m) => new Date(m.ts).toDateString() === new Date().toDateString());
      return `<div class="stack">
        <div class="grid grid-3">
          <div class="card stat-card"><div class="stat-top"><span class="stat-icon green">📧</span><span class="stat-label">累计投递</span></div><div class="stat-value">${fmtNum(st.mailOk)}</div><div class="stat-foot">失败 ${st.mailFail} 次</div></div>
          <div class="card stat-card"><div class="stat-top"><span class="stat-icon blue">📅</span><span class="stat-label">今日投递</span></div><div class="stat-value">${today.length}</div><div class="stat-foot">当前时区统计</div></div>
          <div class="card stat-card"><div class="stat-top"><span class="stat-icon amber">👥</span><span class="stat-label">默认收件人</span></div><div class="stat-value">${a.recipients?.length || 0}</div><div class="stat-foot">规则中可单独覆盖</div></div>
        </div>
        <div class="card">
          <div class="card-head"><div><h2>SMTP 邮件配置</h2><p>用于接收 Discord 消息转发邮件</p></div>
            <div class="row"><button class="btn btn-sm" data-action="test-connections">🔌 验证 SMTP</button><button class="btn btn-primary btn-sm" data-action="save-email">保存配置</button></div></div>
          <div class="card-body form-grid cols-3">
            ${field('SMTP 主机', 'email_host', a.host)}
            ${field('端口', 'email_port', a.port, { type: 'number' })}
            <div class="field"><label>加密方式</label><label class="checkline">${switchHtml('email_secure', a.secure, 'SSL / TLS (465)')}</label></div>
            ${field('邮箱账号', 'email_user', a.user)}
            ${field('密码 / 授权码', 'email_pass', a.pass, { type: 'password' })}
            ${field('发件人地址', 'email_from', a.from, { placeholder: 'relay@example.com' })}
            <div class="field full"><label>默认收件人（回车添加多个）</label>${chipBox('emailRecipients', a.recipients || [], '输入邮箱地址，回车添加')}</div>
          </div>
        </div>
        <div class="card">
          <div class="card-head"><div><h2>发送测试邮件</h2><p>验证当前 SMTP 配置是否可用</p></div></div>
          <div class="card-body row">
            <input class="input grow" id="testMailTo" placeholder="留空则使用默认收件人">
            <button class="btn" data-action="send-test-email">📤 发送测试邮件</button>
          </div>
        </div>
      </div>`;
    },
  },

  filters: {
    title: '过滤器', crumb: '转发配置',
    render() {
      const s = S.data.settings, rules = S.data.rules;
      const editing = S.editingFilter ? rules.find((r) => r.id === S.editingFilter) : null;
      const def = editing?.filterConfig || { enabled: false, mode: 'exclude', keywords: [], regex: '', regexMode: 'exclude', minLength: 0, maxLength: 0 };
      const ocr = editing?.ocrConfig || { enabled: false, keywords: [], mode: 'exclude' };
      const form = `<div class="card" id="filterForm" style="display:${S.showFilterForm || editing ? 'block' : 'none'}">
        <div class="card-head"><h2>${editing ? '编辑规则过滤器：' + esc(editing.name) : '编辑规则过滤器'}</h2><button class="btn btn-sm" data-action="cancel-filter">收起</button></div>
        <div class="card-body form-grid">
          <div class="field full"><label>选择规则</label><select class="select" name="filter_rule">${rules.map((r) => `<option value="${r.id}" ${editing?.id === r.id ? 'selected' : ''}>${esc(r.name)}</option>`).join('')}</select></div>
          <div class="field"><label class="checkline"><input type="checkbox" name="f_enabled" ${def.enabled ? 'checked' : ''}> 启用该规则的过滤器</label></div>
          <div class="field"><label>关键词模式</label><select class="select" name="f_mode"><option value="exclude" ${def.mode === 'exclude' ? 'selected' : ''}>排除命中关键词</option><option value="include" ${def.mode === 'include' ? 'selected' : ''}>仅包含关键词才转发</option></select></div>
          <div class="field full"><label>关键词（逗号分隔）</label><input class="input" name="f_keywords" value="${esc((def.keywords || []).join(', '))}" placeholder="广告, 测试, spam"></div>
          <div class="field full"><label>正则表达式</label><input class="input mono" name="f_regex" value="${esc(def.regex || '')}" placeholder="^\\s*广告"></div>
          <div class="field"><label>正则模式</label><select class="select" name="f_regexMode"><option value="exclude" ${def.regexMode !== 'include' ? 'selected' : ''}>命中则过滤</option><option value="include" ${def.regexMode === 'include' ? 'selected' : ''}>未命中则过滤</option></select></div>
          ${field('最小长度', 'f_minLength', def.minLength, { type: 'number' })}
          ${field('最大长度', 'f_maxLength', def.maxLength, { type: 'number' })}
          <div class="field full"><label>图片 OCR 关键词（中文/英文语言包）</label><input class="input" name="f_ocrKeywords" value="${esc((ocr.keywords || []).join(', '))}" placeholder="广告, 二维码"></div>
          <div class="field"><label class="checkline"><input type="checkbox" name="f_ocrEnabled" ${ocr.enabled ? 'checked' : ''}> 启用该规则图片 OCR 过滤</label></div>
          <div class="field"><label>OCR 模式</label><select class="select" name="f_ocrMode"><option value="exclude" ${ocr.mode !== 'include' ? 'selected' : ''}>命中关键词则过滤</option><option value="include" ${ocr.mode === 'include' ? 'selected' : ''}>未命中则过滤</option></select></div>
          <div class="field full form-actions"><button class="btn btn-primary" data-action="save-filter">保存过滤器</button></div>
        </div>
      </div>`;
      return `<div class="stack">
        <div class="card">
          <div class="card-head"><div><h2>过滤设置</h2><p>按规则配置关键词、正则、长度过滤，并支持用户/机器人黑白名单</p></div>
            <button class="btn btn-primary btn-sm" data-action="add-filter">➕ 配置规则过滤器</button></div>
          <div class="card-body form-grid">
            <div class="field"><label class="checkline"><input type="checkbox" name="gf_enableFilters" ${s.enableFilters ? 'checked' : ''}> 全局启用规则过滤器</label></div>
            <div class="field"><label class="checkline"><input type="checkbox" name="gf_enableOCR" ${s.enableOCR ? 'checked' : ''}> 全局启用图片 OCR 识别</label></div>
            <div class="field"><label class="checkline"><input type="checkbox" name="gf_autoReconnect" ${s.autoReconnect ? 'checked' : ''}> Discord 断线自动重连</label></div>
            <div class="field full form-actions"><button class="btn btn-primary" data-action="save-filter-global">保存全局设置</button></div>
          </div>
        </div>
        <div class="card">
          <div class="card-head"><div><h2>各规则过滤器</h2><p>对应关系：规则 → 过滤条件</p></div></div>
          <div class="table-wrap"><table><thead><tr><th>规则</th><th>状态</th><th>关键词</th><th>正则</th><th>OCR</th><th>长度范围</th><th>操作</th></tr></thead>
            <tbody>${rules.map((r) => { const f = r.filterConfig || {}; return `<tr>
              <td class="cell-title">${esc(r.name)}</td><td>${statusBadge(f.enabled)}</td>
              <td class="tiny">${esc((f.keywords || []).join(', ') || '—')} ${f.mode === 'include' ? badge('仅包含', 'blue') : ''}</td>
              <td class="tiny mono">${esc(f.regex || '—')}</td>
              <td class="tiny">${r.ocrConfig?.enabled ? esc((r.ocrConfig.keywords || []).join(', ') || '已启用') : '—'}</td>
              <td class="tiny">${f.minLength || 0} ~ ${f.maxLength || '∞'}</td>
              <td><button class="icon-btn" data-action="edit-filter" data-id="${r.id}">编辑</button></td>
            </tr>`; }).join('')}</tbody>
          </table></div>
        </div>
        <div class="card">
          <div class="card-head"><div><h2>用户 / 机器人黑白名单</h2><p>在「白名单」页添加类型为用户、角色、关键词、黑名单用户、黑名单机器人</p></div><button class="btn btn-sm" data-action="nav" data-page="whitelist">前往白名单 →</button></div>
          <div class="card-body row">${S.data.whitelist.filter((w) => /blacklist|bot/.test(w.type)).map((w) => `<span class="badge ${w.type.includes('blacklist') ? 'red' : 'green'}">${esc(w.type)}: ${esc(w.value)}</span>`).join('') || '<span class="muted">暂无黑白名单项</span>'}</div>
        </div>
        ${form}
      </div>`;
    },
  },

  watermark: {
    title: '水印', crumb: '转发配置',
    render() {
      const s = S.data.settings, rules = S.data.rules;
      const editing = S.editingWatermark ? rules.find((r) => r.id === S.editingWatermark) : null;
      const def = editing?.watermarkConfig || { enabled: false, text: '', position: 'bottom-right', mode: 'single', fontSize: 24, color: '#FFFFFF', opacity: 0.7, rotation: 0, shadow: true };
      const posOpts = ['top-left', 'top-center', 'top-right', 'center', 'bottom-left', 'bottom-center', 'bottom-right', 'left', 'right'];
      const form = `<div class="card" id="wmForm" style="display:${S.showWatermarkForm || editing ? 'block' : 'none'}">
        <div class="card-head"><h2>${editing ? '编辑水印：' + esc(editing.name) : '编辑水印'}</h2><button class="btn btn-sm" data-action="cancel-wm">收起</button></div>
        <div class="card-body form-grid">
          <div class="field full"><label>选择规则</label><select class="select" name="wm_rule">${rules.map((r) => `<option value="${r.id}" ${editing?.id === r.id ? 'selected' : ''}>${esc(r.name)}</option>`).join('')}</select></div>
          <div class="field full"><label>水印文字（同时用于文本与图片）</label><input class="input" name="wm_text" value="${esc(def.text || '')}" placeholder="© MyChannel"></div>
          <div class="field"><label class="checkline"><input type="checkbox" name="wm_enabled" ${def.enabled ? 'checked' : ''}> 启用该规则水印</label></div>
          <div class="field"><label>图片位置</label><select class="select" name="wm_position">${posOpts.map((p) => `<option value="${p}" ${def.position === p ? 'selected' : ''}>${p}</option>`).join('')}</select></div>
          <div class="field"><label>图片模式</label><select class="select" name="wm_mode">${['single', 'tile', 'corners'].map((p) => `<option value="${p}" ${(def.mode || 'single') === p ? 'selected' : ''}>${p}</option>`).join('')}</select></div>
          ${field('字号', 'wm_fontSize', def.fontSize, { type: 'number' })}
          ${field('颜色', 'wm_color', def.color, { placeholder: '#FFFFFF' })}
          ${field('透明度', 'wm_opacity', def.opacity, { type: 'number', hint: '0 ~ 1' })}
          ${field('旋转角度', 'wm_rotation', def.rotation, { type: 'number' })}
          <div class="field"><label class="checkline"><input type="checkbox" name="wm_shadow" ${def.shadow !== false ? 'checked' : ''}> 黑色描边阴影</label></div>
          <div class="field full form-actions"><button class="btn btn-primary" data-action="save-wm">保存水印</button></div>
        </div>
      </div>`;
      return `<div class="stack">
        <div class="card">
          <div class="card-head"><div><h2>水印设置</h2><p>图片水印使用 sharp 合成，支持平铺/四角/自定义位置；文本水印附加到消息末尾</p></div>
            <button class="btn btn-primary btn-sm" data-action="add-wm">➕ 配置规则水印</button></div>
          <div class="card-body form-grid">
            <div class="field"><label class="checkline"><input type="checkbox" name="gw_enableWatermark" ${s.enableWatermark ? 'checked' : ''}> 全局启用图片水印处理</label></div>
            <div class="field"><label class="checkline"><input type="checkbox" name="gw_enableAttachments" ${s.enableAttachments ? 'checked' : ''}> 转发 Discord 附件到 Telegram</label></div>
            ${field('附件大小上限（MB）', 'gw_maxAttachmentMB', s.maxAttachmentMB, { type: 'number' })}
            <div class="field full form-actions"><button class="btn btn-primary" data-action="save-wm-global">保存全局设置</button></div>
          </div>
        </div>
        <div class="card">
          <div class="card-head"><div><h2>各规则水印</h2></div></div>
          <div class="table-wrap"><table><thead><tr><th>规则</th><th>状态</th><th>文字</th><th>位置/模式</th><th>样式</th><th>操作</th></tr></thead>
            <tbody>${rules.map((r) => { const w = r.watermarkConfig || {}; return `<tr>
              <td class="cell-title">${esc(r.name)}</td><td>${statusBadge(w.enabled)}</td>
              <td>${esc(w.text || '—')}</td><td class="tiny">${esc(w.position || '—')} / ${esc(w.mode || 'single')}</td>
              <td class="tiny">${w.fontSize || 24}px · ${esc(w.color || '#FFF')} · ${w.opacity ?? 0.7}</td>
              <td><button class="icon-btn" data-action="edit-wm" data-id="${r.id}">编辑</button></td>
            </tr>`; }).join('')}</tbody>
          </table></div>
        </div>
        ${form}
      </div>`;
    },
  },

  proxy: {
    title: '代理', crumb: '转发配置',
    render() {
      const p = S.data.settings.proxy || {};
      return `<div class="stack">
        <div class="card">
          <div class="card-head"><div><h2>网络代理</h2><p>支持 HTTP / HTTPS / SOCKS4 / SOCKS5，作用于 Discord 登录、Telegram API、附件下载与测试请求</p></div>
            <div class="row"><button class="btn btn-sm" data-action="test-proxy">🔌 测试代理</button><button class="btn btn-primary btn-sm" data-action="save-proxy">保存代理配置</button></div></div>
          <div class="card-body form-grid">
            <div class="field"><label class="checkline"><input type="checkbox" name="p_enabled" ${p.enabled ? 'checked' : ''}> 启用代理</label></div>
            <div class="field"><label>代理类型</label><select class="select" name="p_type">${['socks5', 'socks4', 'http', 'https'].map((t) => `<option value="${t}" ${p.type === t ? 'selected' : ''}>${t.toUpperCase()}</option>`).join('')}</select></div>
            ${field('主机', 'p_host', p.host, { placeholder: '127.0.0.1' })}
            ${field('端口', 'p_port', p.port, { type: 'number' })}
            ${field('用户名（可选）', 'p_username', p.username)}
            ${field('密码（可选）', 'p_password', p.password, { type: 'password' })}
            ${field('超时（毫秒）', 'p_timeout', p.timeout, { type: 'number' })}
          </div>
        </div>
        <div class="card">
          <div class="card-head"><div><h2>当前状态</h2><p>保存后代理即时生效，无需重启服务</p></div></div>
          <div class="card-body"><div id="proxyInfo" class="tiny muted">点击「测试代理」查看连通性结果</div></div>
        </div>
      </div>`;
    },
  },

  settings: {
    title: '设置', crumb: '转发配置',
    render() {
      const s = S.data.settings;
      return `<div class="stack">
        <div class="card">
          <div class="card-head"><div><h2>全局设置</h2><p>影响规则引擎的匹配、去重、限流与投递行为</p></div>
            <button class="btn btn-primary btn-sm" data-action="save-settings">保存设置</button></div>
          <div class="card-body">
            <div class="section-title">运行模式</div>
            <div class="form-grid">
              <div class="field"><label class="checkline"><input type="checkbox" name="demoMode" ${s.demoMode ? 'checked' : ''}> 演示模式（无 Discord Token 时自动注入模拟消息）</label><span class="hint">关闭后需配置 Discord Bot Token 才能接收消息。</span></div>
              <div class="field"><label class="checkline"><input type="checkbox" name="strictWhitelist" ${s.strictWhitelist ? 'checked' : ''}> 严格白名单（仅处理白名单来源）</label></div>
              <div class="field"><label class="checkline"><input type="checkbox" name="includeAuthor" ${s.includeAuthor ? 'checked' : ''}> 转发内容包含发送者</label></div>
              <div class="field"><label class="checkline"><input type="checkbox" name="includeTimestamp" ${s.includeTimestamp ? 'checked' : ''}> 转发内容包含时间戳</label></div>
              <div class="field"><label>转发格式</label><select class="select" name="forwardFormat">
                <option value="plaintext" ${s.forwardFormat === 'plaintext' ? 'selected' : ''}>纯文本</option>
                <option value="markdown" ${s.forwardFormat === 'markdown' ? 'selected' : ''}>Markdown</option>
                <option value="html" ${s.forwardFormat === 'html' ? 'selected' : ''}>HTML</option>
              </select></div>
              <div class="field"><label>日志级别</label><select class="select" name="logLevel">
                ${['debug', 'info', 'warn', 'error'].map((l) => `<option value="${l}" ${s.logLevel === l ? 'selected' : ''}>${l.toUpperCase()}</option>`).join('')}
              </select></div>
            </div>
            <div class="section-title">投递与限流</div>
            <div class="form-grid cols-3">
              ${field('去重窗口（秒）', 'dedupeWindowSec', s.dedupeWindowSec, { type: 'number', hint: '相同内容在该窗口内只转发一次' })}
              ${field('失败重试次数', 'retryCount', s.retryCount, { type: 'number' })}
              ${field('每分钟转发上限', 'rateLimitPerMin', s.rateLimitPerMin, { type: 'number' })}
              ${field('日志最大条数', 'maxLogs', s.maxLogs, { type: 'number' })}
              ${field('邮件历史最大条数', 'maxEmailHistory', s.maxEmailHistory, { type: 'number' })}
              <div class="field"><label class="checkline"><input type="checkbox" name="autoReconnect" ${s.autoReconnect ? 'checked' : ''}> Discord 断线自动重连</label></div>
            </div>
            <div class="form-actions" style="margin-top:22px"><button class="btn btn-primary" data-action="save-settings">保存设置</button></div>
          </div>
        </div>

        <div class="card">
          <div class="card-head"><div><h2>失败重试队列</h2><p>投递失败的消息持久化保存，按指数退避自动重试，超限进入死信箱</p></div>
            <div class="row">${badge(`待重试 ${S.data.queue?.stats?.pending || 0}`, 'amber')}${badge(`死信 ${S.data.queue?.stats?.dead || 0}`, 'red')}
              <button class="btn btn-sm" data-action="clear-dead">清理死信</button></div></div>
          <div class="card-body">
            ${(S.data.queue?.items || []).length ? `<div class="table-wrap"><table>
              <thead><tr><th>类型</th><th>尝试</th><th>下次重试</th><th>状态</th><th>错误</th><th>操作</th></tr></thead>
              <tbody>${(S.data.queue.items || []).slice(0, 50).map((j) => `<tr>
                <td><span class="tiny mono">${esc(j.kind)}</span></td>
                <td class="tiny">${j.attempts}</td>
                <td class="tiny">${fmtTime(j.next_at)}</td>
                <td>${badge(j.status === 'dead' ? '死信' : '待重试', j.status === 'dead' ? 'red' : 'amber')}</td>
                <td class="tiny muted" style="max-width:280px;overflow:hidden;text-overflow:ellipsis">${esc(j.last_error || '—')}</td>
                <td><button class="icon-btn" data-action="retry-job" data-id="${j.id}">重试</button>
                    <button class="icon-btn" data-action="delete-job" data-id="${j.id}">删除</button></td>
              </tr>`).join('')}</tbody></table></div>` : `<div class="empty"><div class="big">✅</div>当前没有失败任务</div>`}
          </div>
        </div>

        <div class="card">
          <div class="card-head"><div><h2>备份与配置</h2><p>SQLite 数据库每日自动备份，保留最近 7 份；凭证已加密，导入需使用同一主密钥</p></div></div>
          <div class="card-body">
            <div class="row" style="flex-wrap:wrap;gap:10px">
              <button class="btn" data-action="backup-now">🗄️ 立即备份数据库</button>
              <button class="btn" data-action="export-config">📤 导出配置 JSON</button>
              <button class="btn" data-action="import-config">📥 导入配置 JSON</button>
              <button class="btn" data-action="change-password">🔑 修改登录密码</button>
              <input type="file" id="configFile" accept="application/json,.json" hidden>
            </div>
            <p class="hint" style="margin-top:14px">指标端点：<code class="mono">/metrics</code> · 健康检查：<code class="mono">/api/health</code></p>
          </div>
        </div>
      </div>`;
    },
  },

  logs: {
    title: '日志', crumb: '监控中心',
    render() {
      const f = S.logsFilter;
      let list = S.data.logs;
      if (f.level !== 'all') list = list.filter((l) => l.level === f.level);
      if (f.source !== 'all') list = list.filter((l) => l.source === f.source);
      if (f.q) list = list.filter((l) => `${l.message} ${l.source}`.toLowerCase().includes(f.q.toLowerCase()));
      list = list.slice(0, f.limit);
      const sources = [...new Set(S.data.logs.map((l) => l.source))].sort();
      return `<div class="stack">
        <div class="card">
          <div class="card-head"><div><h2>系统日志</h2><p>消息检测、规则匹配与投递结果的实时记录</p></div>
            <div class="row">${badge(S.data.runtime?.demo ? '演示运行' : '实时运行', S.data.runtime?.demo ? 'purple' : 'green')}
              <button class="btn btn-sm btn-danger" data-action="clear-logs">清空日志</button></div></div>
          <div class="filter-bar">
            <select class="select" id="logLevel"><option value="all">全部级别</option>${['info', 'warn', 'error', 'debug'].map((l) => `<option value="${l}" ${f.level === l ? 'selected' : ''}>${l.toUpperCase()}</option>`).join('')}</select>
            <select class="select" id="logSource"><option value="all">全部来源</option>${sources.map((s) => `<option value="${esc(s)}" ${f.source === s ? 'selected' : ''}>${esc(s)}</option>`).join('')}</select>
            <input class="input grow" id="logSearch" placeholder="搜索日志内容…" value="${esc(f.q)}">
            <select class="select" id="logLimit">${[100, 200, 500].map((n) => `<option value="${n}" ${f.limit === n ? 'selected' : ''}>最近 ${n} 条</option>`).join('')}</select>
          </div>
          <div class="card-head" style="border-top:1px solid var(--border)"><span class="tiny muted">显示 ${list.length} 条 · 共 ${S.data.logs.length} 条</span><span class="tiny muted">每 1 秒自动同步</span></div>
          <div class="log-list">
            ${list.length ? list.map((l) => `<div class="log-row">
              <span class="log-time">${fmtTime(l.ts, false)}</span>
              <span class="log-level ${l.level}">${l.level}</span>
              <span class="log-source">${esc(l.source)}</span>
              <span class="log-msg">${esc(l.message)}${l.demo ? ' <span class="badge purple" style="margin-left:6px">DEMO</span>' : ''}</span>
            </div>`).join('') : `<div class="empty"><div class="big">📋</div>没有匹配的日志</div>`}
          </div>
        </div>
      </div>`;
    },
  },

  'email-history': {
    title: '邮件历史', crumb: '历史记录',
    render() {
      const f = S.mailFilter;
      let list = S.data.emailHistory;
      if (f.status !== 'all') list = list.filter((m) => m.status === f.status);
      if (f.q) list = list.filter((m) => `${m.subject} ${(m.to || []).join(' ')} ${m.preview} ${m.author}`.toLowerCase().includes(f.q.toLowerCase()));
      list = list.slice(0, f.limit);
      return `<div class="stack">
        <div class="card">
          <div class="card-head"><div><h2>邮件发送历史</h2><p>所有由转发规则触发的邮件投递记录（点击行查看详情）</p></div>
            <button class="btn btn-sm btn-danger" data-action="clear-mail">清空历史</button></div>
          <div class="filter-bar">
            <select class="select" id="mailStatus"><option value="all">全部状态</option>${['success', 'demo', 'failed'].map((s) => `<option value="${s}" ${f.status === s ? 'selected' : ''}>${s}</option>`).join('')}</select>
            <input class="input grow" id="mailSearch" placeholder="搜索主题 / 收件人 / 内容…" value="${esc(f.q)}">
            <select class="select" id="mailLimit">${[100, 200, 500].map((n) => `<option value="${n}" ${f.limit === n ? 'selected' : ''}>最近 ${n} 条</option>`).join('')}</select>
          </div>
          <div class="table-wrap"><table>
            <thead><tr><th>发送时间</th><th>主题</th><th>收件人</th><th>触发规则</th><th>状态</th><th>消息 ID</th></tr></thead>
            <tbody>${list.length ? list.map((m) => `<tr style="cursor:pointer" data-action="view-mail" data-id="${m.id}">
              <td class="tiny muted">${fmtTime(m.ts)}<div class="cell-sub">${relTime(m.ts)}</div></td>
              <td><div class="cell-title">${esc(m.subject)}</div><div class="cell-sub" style="max-width:300px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(m.preview || '')}</div></td>
              <td class="tiny">${esc((m.to || []).join(', '))}</td>
              <td class="tiny muted">${esc(m.ruleName || '—')}</td>
              <td>${badge(m.status === 'success' ? '已投递' : m.status === 'demo' ? '演示' : '失败', m.status === 'success' ? 'green' : m.status === 'demo' ? 'purple' : 'red')}</td>
              <td class="tiny muted mono">${esc((m.messageId || '—').slice(0, 26))}</td>
            </tr>`).join('') : `<tr><td colspan="6"><div class="empty"><div class="big">📧</div>暂无邮件记录</div></td></tr>`}</tbody>
          </table></div>
        </div>
      </div>`;
    },
  },
};

/* ---------------- routing + rendering ---------------- */
const TITLES = Object.fromEntries(Object.entries(PAGES).map(([k, v]) => [k, v]));

function parseHash() {
  const raw = location.hash.replace(/^#\/?/, '') || 'overview';
  const [page, query = ''] = raw.split('?');
  return { page: TITLES[page] ? page : 'overview', params: new URLSearchParams(query) };
}

function renderPage(keepFocus = false) {
  if (!S.data) return;
  const { page, params } = parseHash();
  S.page = page; S.params = params;
  const meta = PAGES[page];
  const active = $(`.nav-item[data-page="${page}"]`);
  $$('.nav-item').forEach((n) => n.classList.remove('active'));
  if (active) active.classList.add('active');
  $('#pageTitle').textContent = meta.title;
  $('#crumbPage').textContent = meta.title;

  let focusId = null, caret = 0;
  if (keepFocus && document.activeElement && document.activeElement.id) {
    focusId = document.activeElement.id;
    caret = document.activeElement.selectionStart ?? 0;
  }
  if (page === 'accounts') S.chips.emailRecipients = S.data.accounts.email.recipients || [];
  if (page === 'add-rule') {
    const id = params.get('id');
    S.editingRule = id ? (S.data.rules.find((r) => r.id === id) || null) : null;
    const def = S.editingRule || {};
    S.chips = {
      sourceAccounts: def.sourceAccounts || [],
      sourceChannels: def.sourceChannels || ['*'],
      channelIds: def.channelIds || [],
      fromUsers: def.fromUsers || [],
      excludeKeywords: def.excludeKeywords || [],
      telegramChats: def.telegramChats || [],
      emailRecipients: def.emailRecipients || [],
    };
  }
  if (page === 'email') S.chips.emailRecipients = S.data.accounts.email.recipients || [];

  $('#content').innerHTML = meta.render();
  if (focusId) {
    const el = document.getElementById(focusId);
    if (el) { el.focus(); try { el.setSelectionRange(caret, caret); } catch {} }
  }
  updateLiveStatus();
}

function updateLiveStatus() {
  if (!S.data) return;
  const demo = S.data.runtime?.demo;
  $('#liveLabel').textContent = demo ? '演示模式运行中' : (S.data.runtime?.discord ? 'Discord 已连接' : '监听已就绪');
  $('#liveSub').textContent = demo ? '每 4.5s 注入模拟消息' : '实时检测中';
  $('.pulse').classList.toggle('off', !!demo);
}

async function loadData({ soft = false } = {}) {
  try {
    S.data = await api('bootstrap');
    try { S.data.queue = await api('queue'); } catch { S.data.queue = { items: [], stats: {} }; }
    renderPage(soft);
  } catch (err) { if (err.message !== '请先登录') toast('加载数据失败: ' + err.message, 'err'); }
}

function connectSSE() {
  if (S.sse) S.sse.close();
  const es = new EventSource('/api/events');
  S.sse = es;
  es.addEventListener('change', (e) => {
    try {
      const { type } = JSON.parse(e.data);
      const live = ['overview', 'logs', 'email-history'].includes(S.page);
      if (['log', 'rules', 'emailHistory', 'stats'].includes(type) && live) {
        clearTimeout(S.refreshTimer);
        S.refreshTimer = setTimeout(() => loadData({ soft: true }), 900);
      } else if (['settings', 'accounts'].includes(type)) {
        loadData({ soft: false });
      }
    } catch {}
  });
  es.onerror = () => { if (loginShown) { es.close(); if (S.sse === es) S.sse = null; } };
}

/* ---------------- form helpers ---------------- */
const val = (name) => { const el = $(`[name="${name}"]`, $('#content')); return el ? (el.type === 'checkbox' ? el.checked : el.value) : undefined; };
const checked = (name) => !!val(name);
const splitList = (str) => String(str || '').split(/[,，\n]/).map((s) => s.trim()).filter(Boolean);

async function saveRule() {
  const payload = {
    name: val('name') || '未命名规则',
    priority: Number(val('priority')) || 0,
    matchType: val('matchType'),
    keywords: splitList(val('keywords')),
    regex: val('regex') || '',
    enabled: checked('enabled'),
    sourceAccounts: $$('[data-source-account]:checked').map((el) => el.dataset.sourceAccount),
    sourceChannels: S.chips.sourceChannels || [],
    channelIds: S.chips.channelIds || [],
    fromUsers: S.chips.fromUsers || [],
    excludeKeywords: S.chips.excludeKeywords || [],
    telegram: checked('telegram'),
    telegramChats: S.chips.telegramChats || [],
    email: checked('email'),
    emailRecipients: S.chips.emailRecipients || [],
    template: val('template') || '{content}',
    useReplacements: checked('useReplacements'),
    cooldownSec: Number(val('cooldownSec')) || 0,
  };
  try {
    if (S.editingRule) await api('rules/' + S.editingRule.id, { method: 'PUT', body: payload });
    else await api('rules', { method: 'POST', body: payload });
    toast(S.editingRule ? '规则已更新' : '规则已创建', 'ok');
    location.hash = '#/rules';
    await loadData();
  } catch (err) { toast('保存失败: ' + err.message, 'err'); }
}

async function saveAccounts() {
  const payload = {
    discord: { token: val('discord_token'), guildId: val('discord_guildId') },
    telegram: { botToken: val('telegram_token'), chatId: val('telegram_chatId') },
    email: { host: val('email_host'), port: Number(val('email_port')) || 587, secure: checked('email_secure'), user: val('email_user'), pass: val('email_pass'), from: val('email_from'), recipients: S.chips.emailRecipients || [] },
  };
  try { await api('accounts', { method: 'PUT', body: payload }); toast('账户配置已保存并生效', 'ok'); await loadData(); }
  catch (err) { toast('保存失败: ' + err.message, 'err'); }
}

async function saveEmail() {
  const acc = S.data.accounts.email;
  const payload = { email: { ...acc, host: val('email_host'), port: Number(val('email_port')) || 587, secure: checked('email_secure'), user: val('email_user'), pass: val('email_pass'), from: val('email_from'), recipients: S.chips.emailRecipients || [] } };
  try { await api('accounts', { method: 'PUT', body: payload }); toast('邮件配置已保存', 'ok'); await loadData(); }
  catch (err) { toast('保存失败: ' + err.message, 'err'); }
}

async function saveSettings() {
  const payload = {
    demoMode: checked('demoMode'), strictWhitelist: checked('strictWhitelist'),
    includeAuthor: checked('includeAuthor'), includeTimestamp: checked('includeTimestamp'),
    forwardFormat: val('forwardFormat'), logLevel: val('logLevel'),
    dedupeWindowSec: Number(val('dedupeWindowSec')) || 0, retryCount: Number(val('retryCount')) || 0,
    rateLimitPerMin: Number(val('rateLimitPerMin')) || 30, maxLogs: Number(val('maxLogs')) || 2000,
    maxEmailHistory: Number(val('maxEmailHistory')) || 500, autoReconnect: checked('autoReconnect'),
  };
  try { await api('settings', { method: 'PUT', body: payload }); toast('设置已保存', 'ok'); await loadData(); }
  catch (err) { toast('保存失败: ' + err.message, 'err'); }
}

async function saveRep() {
  const body = {
    name: val('rep_name') || '未命名替换', mode: val('rep_mode'),
    find: val('rep_find'), replace: val('rep_replace'), flags: val('rep_flags') || '',
    order: Number(val('rep_order')) || 1, scope: val('rep_scope'), enabled: checked('rep_enabled'),
  };
  if (!body.find) return toast('请填写查找内容', 'err');
  try {
    if (S.editingRep) await api('replacements/' + S.editingRep.id, { method: 'PUT', body });
    else await api('replacements', { method: 'POST', body });
    S.editingRep = null; S.showRepForm = false;
    toast('替换规则已保存', 'ok'); await loadData();
  } catch (err) { toast('保存失败: ' + err.message, 'err'); }
}

async function saveWl() {
  const body = { type: val('wl_type'), value: val('wl_value'), note: val('wl_note'), enabled: checked('wl_enabled') };
  if (!body.value) return toast('请填写白名单值', 'err');
  try {
    if (S.editingWl) await api('whitelist/' + S.editingWl.id, { method: 'PUT', body });
    else await api('whitelist', { method: 'POST', body });
    S.editingWl = null; S.showWlForm = false;
    toast('白名单项已保存', 'ok'); await loadData();
  } catch (err) { toast('保存失败: ' + err.message, 'err'); }
}

/* ---------------- global event delegation ---------------- */
function bindShell() {
  $('#btnRefresh').onclick = async () => { await loadData(); toast('数据已刷新', 'ok'); };
  $('#btnLogout')?.addEventListener('click', async () => {
    try { await fetch('/api/auth/logout', { method: 'POST' }); } catch {}
    if (S.sse) { S.sse.close(); S.sse = null; }
    S.data = null;
    showLogin('已退出登录');
  });
  window.addEventListener('hashchange', () => renderPage());

  $('#content').addEventListener('click', async (e) => {
    const el = e.target.closest('[data-action]');
    if (!el) return;
    const action = el.dataset.action;
    const id = el.dataset.id;

    if (action === 'nav') { location.hash = '#/' + el.dataset.page; return; }
    if (action === 'close-modal') { closeModal(); return; }
    if (action === 'remove-chip') {
      const key = el.dataset.key;
      S.chips[key] = (S.chips[key] || []).filter((v) => v !== el.dataset.value);
      const box = el.closest('[data-chip-box]');
      box.outerHTML = chipBox(key, S.chips[key], $('input', box)?.placeholder || '');
      return;
    }
    if (action === 'add-da') { S.editingAccount = null; S.showAccountForm = true; return renderPage(); }
    if (action === 'cancel-da') { S.editingAccount = null; S.showAccountForm = false; return renderPage(); }
    if (action === 'edit-da') { S.editingAccount = S.data.accounts.discordAccounts.find((x) => x.id === id); S.showAccountForm = true; renderPage(); return $('#daForm')?.scrollIntoView({ behavior: 'smooth', block: 'center' }); }
    if (action === 'delete-da') return confirmDialog('删除 Discord 账户', '删除后该账户的监听与目标绑定将一并移除，确认继续？', async () => { await api('discord-accounts/' + id, { method: 'DELETE' }); toast('账户已删除', 'ok'); await loadData(); });
    if (action === 'toggle-da') { await api('discord-accounts/' + id + '/toggle', { method: 'PATCH' }); toast('账户状态已切换', 'ok'); return loadData(); }
    if (action === 'test-da') {
      try {
        const r = await api('discord-accounts/' + id + '/test', { method: 'POST' });
        showModal('Discord 账户测试结果', `<div style="white-space:pre-line;line-height:2">${r.ok === true ? '✅ 连接成功：' + esc(r.detail) : r.ok === false ? '❌ 连接失败：' + esc(r.detail) : '⚪ ' + esc(r.detail)}</div>`);
      } catch (err) { toast('测试失败: ' + err.message, 'err'); }
      return;
    }
    if (action === 'save-da') {
      const body = {
        name: val('da_name') || '未命名账户', token: val('da_token') || '', guildId: val('da_guildId') || '',
        tokenType: val('da_tokenType'), enabled: checked('da_enabled'),
        telegramTargets: $$('[data-da-tg]:checked').map((el) => el.dataset.daTg),
        emailTargets: $$('[data-da-em]:checked').map((el) => el.dataset.daEm),
      };
      try {
        if (S.editingAccount) await api('discord-accounts/' + S.editingAccount.id, { method: 'PUT', body });
        else await api('discord-accounts', { method: 'POST', body });
        S.editingAccount = null; S.showAccountForm = false;
        toast('Discord 账户已保存', 'ok'); await loadData();
      } catch (err) { toast('保存失败: ' + err.message, 'err'); }
      return;
    }

    if (action === 'add-tg') { S.editingTg = null; S.showTgForm = true; return renderPage(); }
    if (action === 'cancel-tg') { S.editingTg = null; S.showTgForm = false; return renderPage(); }
    if (action === 'edit-tg') { S.editingTg = S.data.accounts.telegram.targets.find((x) => x.id === id); S.showTgForm = true; renderPage(); return $('#tgForm')?.scrollIntoView({ behavior: 'smooth', block: 'center' }); }
    if (action === 'delete-tg') return confirmDialog('删除 Telegram 目标', '该目标会从所有 Discord 账户的绑定中移除，确认继续？', async () => { await api('telegram-targets/' + id, { method: 'DELETE' }); toast('目标已删除', 'ok'); await loadData(); });
    if (action === 'save-tg') {
      const body = { name: val('tg_name') || '未命名目标', chatId: val('tg_chatId') || '', enabled: checked('tg_enabled') };
      if (!body.chatId) return toast('请填写 Chat ID', 'err');
      try {
        if (S.editingTg) await api('telegram-targets/' + S.editingTg.id, { method: 'PUT', body });
        else await api('telegram-targets', { method: 'POST', body });
        S.editingTg = null; S.showTgForm = false; toast('Telegram 目标已保存', 'ok'); await loadData();
      } catch (err) { toast('保存失败: ' + err.message, 'err'); }
      return;
    }

    if (action === 'add-em') { S.editingEm = null; S.showEmForm = true; return renderPage(); }
    if (action === 'cancel-em') { S.editingEm = null; S.showEmForm = false; return renderPage(); }
    if (action === 'edit-em') { S.editingEm = S.data.accounts.email.targets.find((x) => x.id === id); S.showEmForm = true; renderPage(); return $('#emForm')?.scrollIntoView({ behavior: 'smooth', block: 'center' }); }
    if (action === 'delete-em') return confirmDialog('删除 Email 目标', '该收件人会从所有 Discord 账户的绑定中移除，确认继续？', async () => { await api('email-targets/' + id, { method: 'DELETE' }); toast('目标已删除', 'ok'); await loadData(); });
    if (action === 'save-em') {
      const body = { name: val('em_name') || '未命名收件人', address: val('em_address') || '', enabled: checked('em_enabled') };
      if (!body.address) return toast('请填写邮箱地址', 'err');
      try {
        if (S.editingEm) await api('email-targets/' + S.editingEm.id, { method: 'PUT', body });
        else await api('email-targets', { method: 'POST', body });
        S.editingEm = null; S.showEmForm = false; toast('Email 目标已保存', 'ok'); await loadData();
      } catch (err) { toast('保存失败: ' + err.message, 'err'); }
      return;
    }

    if (action === 'restart-all') { await api('accounts/restart-all', { method: 'POST' }); toast('已重启全部 Discord 账户', 'ok'); return loadData({ soft: true }); }
    if (action === 'restart-da') { await api('discord-accounts/' + id + '/restart', { method: 'POST' }); toast('账户已重启', 'ok'); return loadData({ soft: true }); }

    if (action === 'add-filter') { S.editingFilter = null; S.showFilterForm = true; return renderPage(); }
    if (action === 'cancel-filter') { S.editingFilter = null; S.showFilterForm = false; return renderPage(); }
    if (action === 'edit-filter') { S.editingFilter = id; S.showFilterForm = true; renderPage(); return $('#filterForm')?.scrollIntoView({ behavior: 'smooth', block: 'center' }); }
    if (action === 'save-filter') {
      const body = {
        enabled: checked('f_enabled'), mode: val('f_mode'), keywords: splitList(val('f_keywords')),
        regex: val('f_regex') || '', regexMode: val('f_regexMode'),
        minLength: Number(val('f_minLength')) || 0, maxLength: Number(val('f_maxLength')) || 0,
      };
      const ocrConfig = { enabled: checked('f_ocrEnabled'), keywords: splitList(val('f_ocrKeywords')), mode: val('f_ocrMode') };
      try { await api('rules/' + val('filter_rule'), { method: 'PUT', body: { filterConfig: body, ocrConfig } }); S.editingFilter = null; S.showFilterForm = false; toast('过滤器已保存', 'ok'); await loadData(); }
      catch (err) { toast('保存失败: ' + err.message, 'err'); }
      return;
    }
    if (action === 'save-filter-global') {
      try { await api('settings', { method: 'PUT', body: { enableFilters: checked('gf_enableFilters'), enableOCR: checked('gf_enableOCR'), autoReconnect: checked('gf_autoReconnect') } }); toast('全局过滤设置已保存', 'ok'); await loadData(); }
      catch (err) { toast('保存失败: ' + err.message, 'err'); }
      return;
    }

    if (action === 'add-wm') { S.editingWatermark = null; S.showWatermarkForm = true; return renderPage(); }
    if (action === 'cancel-wm') { S.editingWatermark = null; S.showWatermarkForm = false; return renderPage(); }
    if (action === 'edit-wm') { S.editingWatermark = id; S.showWatermarkForm = true; renderPage(); return $('#wmForm')?.scrollIntoView({ behavior: 'smooth', block: 'center' }); }
    if (action === 'save-wm') {
      const body = {
        enabled: checked('wm_enabled'), text: val('wm_text') || '', position: val('wm_position'),
        mode: val('wm_mode'), fontSize: Number(val('wm_fontSize')) || 24, color: val('wm_color') || '#FFFFFF',
        opacity: Number(val('wm_opacity')) || 0.7, rotation: Number(val('wm_rotation')) || 0, shadow: checked('wm_shadow'),
      };
      try { await api('rules/' + val('wm_rule'), { method: 'PUT', body: { watermarkConfig: body } }); S.editingWatermark = null; S.showWatermarkForm = false; toast('水印已保存', 'ok'); await loadData(); }
      catch (err) { toast('保存失败: ' + err.message, 'err'); }
      return;
    }
    if (action === 'save-wm-global') {
      try { await api('settings', { method: 'PUT', body: { enableWatermark: checked('gw_enableWatermark'), enableAttachments: checked('gw_enableAttachments'), maxAttachmentMB: Number(val('gw_maxAttachmentMB')) || 50 } }); toast('全局水印设置已保存', 'ok'); await loadData(); }
      catch (err) { toast('保存失败: ' + err.message, 'err'); }
      return;
    }

    if (action === 'save-proxy') {
      const body = { enabled: checked('p_enabled'), type: val('p_type'), host: val('p_host') || '127.0.0.1', port: Number(val('p_port')) || 1080, username: val('p_username') || '', password: val('p_password') || '', timeout: Number(val('p_timeout')) || 30000 };
      try { await api('settings', { method: 'PUT', body: { proxy: body } }); toast('代理配置已保存并生效', 'ok'); await loadData(); }
      catch (err) { toast('保存失败: ' + err.message, 'err'); }
      return;
    }
    if (action === 'test-proxy') {
      try { const r = await api('proxy/test', { method: 'POST' }); $('#proxyInfo').innerHTML = `${r.ok ? '✅' : '❌'} ${esc(r.detail)} · ${esc(r.info.type)}://${esc(r.info.host)}:${esc(r.info.port)} ${r.info.hasAuth ? '(带认证)' : ''}`; }
      catch (err) { $('#proxyInfo').textContent = '❌ ' + err.message; }
      return;
    }

    if (action === 'save-rule') return saveRule();
    if (action === 'save-accounts') return saveAccounts();
    if (action === 'save-email') return saveEmail();
    if (action === 'save-settings') return saveSettings();
    if (action === 'save-rep') return saveRep();
    if (action === 'save-wl') return saveWl();

    if (action === 'add-rep') { S.editingRep = null; S.showRepForm = true; return renderPage(); }
    if (action === 'cancel-rep') { S.editingRep = null; S.showRepForm = false; return renderPage(); }
    if (action === 'edit-rep') { S.editingRep = S.data.replacements.find((r) => r.id === id); S.showRepForm = true; renderPage(); return $('#repForm')?.scrollIntoView({ behavior: 'smooth', block: 'center' }); }
    if (action === 'delete-rep') return confirmDialog('删除替换规则', '确认删除这条替换规则？', async () => { await api('replacements/' + id, { method: 'DELETE' }); toast('已删除', 'ok'); await loadData(); });

    if (action === 'add-wl') { S.editingWl = null; S.showWlForm = true; return renderPage(); }
    if (action === 'cancel-wl') { S.editingWl = null; S.showWlForm = false; return renderPage(); }
    if (action === 'edit-wl') { S.editingWl = S.data.whitelist.find((w) => w.id === id); S.showWlForm = true; renderPage(); return $('#wlForm')?.scrollIntoView({ behavior: 'smooth', block: 'center' }); }
    if (action === 'delete-wl') return confirmDialog('删除白名单项', '确认删除这条白名单项？', async () => { await api('whitelist/' + id, { method: 'DELETE' }); toast('已删除', 'ok'); await loadData(); });

    if (action === 'toggle-rule') { await api('rules/' + id + '/toggle', { method: 'PATCH' }); toast('规则状态已切换', 'ok'); return loadData(); }
    if (action === 'edit-rule') { location.hash = '#/add-rule?id=' + encodeURIComponent(id); return; }
    if (action === 'delete-rule') return confirmDialog('删除规则', '删除后该规则将不再参与匹配，确认继续？', async () => { await api('rules/' + id, { method: 'DELETE' }); toast('规则已删除', 'ok'); await loadData(); });

    if (action === 'test-connections') {
      toast('正在测试连接…');
      try {
        const r = await api('accounts/test', { method: 'POST' });
        const mark = (v) => v.ok === true ? '✅ ' + v.detail : v.ok === false ? '❌ ' + v.detail : '⚪ ' + v.detail;
        const text = [
          ...(r.discord || []).map((d) => `Discord · ${d.name}: ${mark(d)}`),
          `Telegram: ${mark(r.telegram)}`,
          `Email: ${mark(r.email)}`,
        ].join('\n');
        showModal('连接测试结果', `<div style="white-space:pre-line;line-height:2">${esc(text)}</div>`);
      } catch (err) { toast('测试失败: ' + err.message, 'err'); }
      return;
    }
    if (action === 'trigger-demo') { await api('demo/trigger', { method: 'POST', body: {} }); toast('已注入一条演示消息', 'ok'); return loadData({ soft: true }); }
    if (action === 'send-test-email') {
      const to = $('#testMailTo')?.value?.trim();
      try { await api('email/test', { method: 'POST', body: { to } }); toast('测试邮件已发送', 'ok'); await loadData({ soft: true }); }
      catch (err) { toast('发送失败: ' + err.message, 'err'); }
      return;
    }
    if (action === 'clear-dead') return confirmDialog('清理死信箱', '确认删除全部死信任务？此操作不可撤销。', async () => {
      try { const r = await api('queue/dead', { method: 'DELETE' }); toast(`已清理 ${r.removed} 条死信`, 'ok'); await loadData(); }
      catch (err) { toast('清理失败: ' + err.message, 'err'); }
    });
    if (action === 'retry-job') {
      try { const r = await api('queue/' + id + '/retry', { method: 'POST' }); toast(r.ok ? '重试成功' : '重试失败，任务已保留', r.ok ? 'ok' : 'err'); await loadData(); }
      catch (err) { toast('重试失败: ' + err.message, 'err'); }
      return;
    }
    if (action === 'delete-job') {
      try { await api('queue/' + id, { method: 'DELETE' }); toast('任务已删除', 'ok'); await loadData(); }
      catch (err) { toast('删除失败: ' + err.message, 'err'); }
      return;
    }
    if (action === 'backup-now') {
      try { const r = await api('maintenance/backup', { method: 'POST' }); toast('备份完成：' + r.file.split(/[\\/]/).pop(), 'ok'); }
      catch (err) { toast('备份失败: ' + err.message, 'err'); }
      return;
    }
    if (action === 'export-config') {
      try {
        const res = await fetch('/api/config/export');
        if (!res.ok) throw new Error('导出失败');
        const j = await res.json();
        if (!j.ok) throw new Error(j.error || '导出失败');
        const blob = new Blob([JSON.stringify(j.data, null, 2)], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url; a.download = `drh-config-${new Date().toISOString().slice(0, 10)}.json`;
        a.click(); URL.revokeObjectURL(url);
        toast('配置已导出（含明文凭证，请妥善保管）', 'ok');
      } catch (err) { toast('导出失败: ' + err.message, 'err'); }
      return;
    }
    if (action === 'import-config') {
      const input = $('#configFile');
      if (!input) return;
      input.onchange = async () => {
        const file = input.files?.[0];
        if (!file) return;
        try {
          const data = JSON.parse(await file.text());
          if (!confirm('导入配置会覆盖当前规则、账户与设置，确认继续？')) return;
          await api('config/import', { method: 'POST', body: data });
          toast('配置已导入', 'ok'); await loadData();
        } catch (err) { toast('导入失败: ' + err.message, 'err'); }
        input.value = '';
      };
      input.click();
      return;
    }
    if (action === 'change-password') {
      showModal('修改登录密码', `<div class="form-grid">
        <div class="field full"><label>当前密码</label><input class="input" type="password" id="pwCurrent"></div>
        <div class="field full"><label>新密码（至少 8 位）</label><input class="input" type="password" id="pwNext"></div>
      </div>`, `<button class="btn" data-action="close-modal">取消</button><button class="btn btn-primary" id="pwSave">保存</button>`);
      $('#pwSave').onclick = async () => {
        try {
          await api('auth/password', { method: 'POST', body: { current: $('#pwCurrent').value, next: $('#pwNext').value } });
          closeModal(); toast('密码已修改', 'ok');
        } catch (err) { toast('修改失败: ' + err.message, 'err'); }
      };
      return;
    }
    if (action === 'clear-logs') return confirmDialog('清空日志', '确认清空全部日志？此操作不可撤销。', async () => { await api('maintenance/clear-logs', { method: 'POST' }); toast('日志已清空', 'ok'); await loadData(); });
    if (action === 'clear-mail') return confirmDialog('清空邮件历史', '确认清空全部邮件历史？此操作不可撤销。', async () => { await api('maintenance/clear-email-history', { method: 'POST' }); toast('邮件历史已清空', 'ok'); await loadData(); });
    if (action === 'view-mail') {
      const m = S.data.emailHistory.find((x) => x.id === id);
      if (!m) return;
      showModal('邮件详情', `<dl class="kv">
        <dt>发送时间</dt><dd>${fmtTime(m.ts)}</dd>
        <dt>主题</dt><dd>${esc(m.subject)}</dd>
        <dt>收件人</dt><dd>${esc((m.to || []).join(', '))}</dd>
        <dt>发件人</dt><dd>${esc(m.from)}</dd>
        <dt>触发规则</dt><dd>${esc(m.ruleName || '—')}</dd>
        <dt>来源账户</dt><dd>${esc(m.accountName || '默认账户')}</dd>
        <dt>消息来源</dt><dd>#${esc(m.channel)} · ${esc(m.author)}</dd>
        <dt>状态</dt><dd>${esc(m.status)}${m.error ? ' · ' + esc(m.error) : ''}</dd>
        <dt>消息 ID</dt><dd class="mono">${esc(m.messageId || '—')}</dd>
      </dl><div style="margin-top:16px;font-weight:600">邮件正文预览</div><div class="detail-pre">${esc(m.preview)}</div>`);
      return;
    }
  });

  $('#content').addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' || !e.target.matches('[data-chip-input]')) return;
    e.preventDefault();
    const key = e.target.dataset.chipInput;
    const v = e.target.value.trim();
    if (!v) return;
    S.chips[key] = [...(S.chips[key] || []), v];
    const box = e.target.closest('[data-chip-box]');
    const ph = e.target.placeholder;
    box.outerHTML = chipBox(key, S.chips[key], ph);
    const next = $(`[data-chip-box="${key}"] input`);
    if (next) next.focus();
  });

  $('#content').addEventListener('input', (e) => {
    const t = e.target;
    if (t.id === 'ruleSearch') { S._ruleQ = t.value; softList(); }
    else if (t.id === 'logSearch') { S.logsFilter.q = t.value; softList(); }
    else if (t.id === 'mailSearch') { S.mailFilter.q = t.value; softList(); }
  });
  $('#content').addEventListener('change', (e) => {
    const t = e.target;
    if (t.id === 'logLevel') { S.logsFilter.level = t.value; renderPage(); }
    else if (t.id === 'logSource') { S.logsFilter.source = t.value; renderPage(); }
    else if (t.id === 'logLimit') { S.logsFilter.limit = Number(t.value); renderPage(); }
    else if (t.id === 'mailStatus') { S.mailFilter.status = t.value; renderPage(); }
    else if (t.id === 'mailLimit') { S.mailFilter.limit = Number(t.value); renderPage(); }
  });
}

let softTimer = null;
function softList() {
  clearTimeout(softTimer);
  softTimer = setTimeout(() => renderPage(true), 250);
}

/* ---------------- boot ---------------- */
async function boot() {
  bindShell();
  const tick = () => { $('#clock').textContent = new Date().toLocaleString('zh-CN', { hour12: false, month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }); };
  tick(); setInterval(tick, 1000);
  await loadData();
  connectSSE();
  S.booted = true;
}

boot();
