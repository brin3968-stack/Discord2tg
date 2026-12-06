#!/usr/bin/env bash
# Discord Relay Hub — 部署前安全自检
# 用法：cd /opt/discord-relay-hub && sudo bash deploy/preflight.sh
# 退出码：0 = 全部通过，1 = 存在阻断项（必须修复），2 = 存在警告（建议修复）
set -uo pipefail

APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$APP_DIR"

RED=$'\033[0;31m'; YEL=$'\033[0;33m'; GRN=$'\033[0;32m'; DIM=$'\033[2m'; RST=$'\033[0m'
BLOCK=0; WARN=0

pass() { printf '%s  [通过]%s %s\n' "$GRN" "$RST" "$1"; }
fail() { printf '%s  [阻断]%s %s\n' "$RED" "$RST" "$1"; BLOCK=$((BLOCK+1)); }
warn() { printf '%s  [警告]%s %s\n' "$YEL" "$RST" "$1"; WARN=$((WARN+1)); }
info() { printf '%s  · %s%s\n' "$DIM" "$1" "$RST"; }

echo "=============================================="
echo " Discord Relay Hub — 部署前自检"
echo " 目录：$APP_DIR"
echo "=============================================="
echo

# ── 1. 环境配置文件 ───────────────────────────────
echo "── 环境配置 ──"
if [[ ! -f .env ]]; then
  fail ".env 不存在。请先运行 deploy/deploy.sh 或复制 .env.example"
else
  pass ".env 存在"
  PERM=$(stat -c '%a' .env 2>/dev/null || echo '?')
  if [[ "$PERM" == "600" || "$PERM" == "400" ]]; then
    pass ".env 权限为 $PERM"
  else
    warn ".env 权限为 $PERM，建议 chmod 600 .env"
  fi
  # 逐行读取，避免 source 执行任意命令
  get() { grep -E "^$1=" .env | tail -1 | cut -d= -f2- | sed 's/^"//; s/"$//' | tr -d '\r'; }

  USER_VAL=$(get ADMIN_USER); PASS_VAL=$(get ADMIN_PASS)
  MK=$(get DRH_MASTER_KEY); SS=$(get DRH_SESSION_SECRET)
  DEMO=$(get DEMO_MODE); HOSTV=$(get HOST); SECURE=$(get COOKIE_SECURE)
  METRICS=$(get DRH_METRICS_TOKEN); NODEENV=$(get NODE_ENV)

  [[ "$USER_VAL" == "admin" || -z "$USER_VAL" ]] && warn "管理员用户名为默认值 admin，建议改用不易猜测的名称"

  if [[ -z "$PASS_VAL" || "$PASS_VAL" == "change-this-to-a-strong-password" || "$PASS_VAL" == "Admin@123456" || ${#PASS_VAL} -lt 8 ]]; then
    fail "ADMIN_PASS 仍为默认值/过短（必须至少 8 位且非示例密码）"
  else
    pass "ADMIN_PASS 已自定义（长度 ${#PASS_VAL}）"
  fi

  for pair in "DRH_MASTER_KEY:$MK" "DRH_SESSION_SECRET:$SS"; do
    name=${pair%%:*}; val=${pair#*:}
    if [[ -z "$val" || "$val" =~ ^0+$ || "$val" == change-this* ]]; then
      fail "$name 仍为默认值/空值（用 openssl rand -hex 32 生成）"
    elif [[ ${#val} -lt 32 ]]; then
      fail "$name 长度不足 32（当前 ${#val}）"
    else
      pass "$name 已设置为随机值（长度 ${#val}）"
    fi
  done

  [[ "$NODEENV" == "production" ]] && pass "NODE_ENV=production" || warn "NODE_ENV 非 production"

  if [[ "$DEMO" == "false" ]]; then
    pass "DEMO_MODE=false，不会注入模拟消息"
  else
    fail "DEMO_MODE 未设为 false，生产环境会持续注入模拟消息"
  fi

  if [[ "$SECURE" == "true" ]]; then
    if [[ "$HOSTV" == "127.0.0.1" || "$HOSTV" == "localhost" ]]; then
      pass "COOKIE_SECURE=true 且 HOST 本地绑定（配合反向代理 TLS 正确）"
    else
      warn "COOKIE_SECURE=true 但 HOST=$HOSTV：无 TLS 时浏览器将拒绝 Cookie，导致无法登录"
    fi
  else
    if [[ "$HOSTV" == "0.0.0.0" || -z "$HOSTV" ]]; then
      warn "HOST 暴露且 COOKIE_SECURE=false：登录 Cookie 可在明文 HTTP 下传输，建议前置 TLS 后改为 true"
    else
      pass "HOST 本地绑定，Cookie 未强制 Secure 可接受"
    fi
  fi

  [[ -z "$METRICS" ]] && warn "/metrics 未设令牌，公网可访问内部运行指标" \
                      || pass "DRH_METRICS_TOKEN 已设置"
fi

# ── 2. 数据与权限 ─────────────────────────────────
echo
echo "── 数据与权限 ──"
if [[ -d data ]]; then
  DPERM=$(stat -c '%a' data 2>/dev/null || echo '?')
  [[ "$DPERM" == "700" ]] && pass "data 目录权限 700" || warn "data 目录权限 $DPERM，建议 chmod 700 data"
  if [[ -f data/hub.sqlite ]]; then
    pass "SQLite 数据库已初始化"
    if command -v node >/dev/null 2>&1; then
      DBDEMO=$(node -e "try{const D=require('better-sqlite3');const d=new D('data/hub.sqlite',{readonly:true});const r=d.prepare(\"select value from kv where key='settings'\").get();console.log(r?JSON.parse(r.value).demoMode:'unknown')}catch(e){console.log('error')}" 2>/dev/null)
      [[ "$DBDEMO" == "false" ]] && pass "数据库内 demoMode=false" \
        || [[ "$DBDEMO" == "true" ]] && warn "数据库内 demoMode=true（若 .env 设了 DEMO_MODE=false 则运行时仍会关闭）" \
        || warn "无法读取数据库 demoMode 状态：$DBDEMO"
    fi
  else
    info "数据库尚未创建，首次启动时自动生成"
  fi
else
  fail "data 目录不存在"
fi

# ── 3. 运行依赖 ───────────────────────────────────
echo
echo "── 运行环境 ──"
if command -v node >/dev/null 2>&1; then
  NODE_MAJOR=$(node -v | sed 's/v//' | cut -d. -f1)
  [[ "$NODE_MAJOR" -ge 20 ]] && pass "Node.js $(node -v)" || fail "Node.js 版本过低：$(node -v)，需要 >= 20"
else
  fail "未找到 node"
fi
if [[ -d node_modules ]]; then
  pass "node_modules 已安装"
  MISSING=$(node -e "for(const p of ['express','better-sqlite3','nodemailer','discord.js','discord.js-selfbot-v13','sharp','tesseract.js','socks-proxy-agent','https-proxy-agent','http-proxy-agent']){try{require.resolve(p)}catch(e){console.log(p)}}" 2>/dev/null)
  [[ -z "$MISSING" ]] && pass "核心依赖齐全" || fail "缺少依赖：$(echo $MISSING | tr '\n' ' ')"
else
  fail "node_modules 不存在，请先 npm ci --omit=dev"
fi

# ── 4. 端口与服务 ─────────────────────────────────
echo
echo "── 端口与服务 ──"
PORTV=$(get PORT 2>/dev/null); PORTV=${PORTV:-3780}
if command -v ss >/dev/null 2>&1 && ss -ltn 2>/dev/null | grep -qE ":${PORTV}[[:space:]]"; then
  pass "端口 $PORTV 已被监听（服务可能正在运行）"
  HEALTH=$(curl -s -m 3 "http://127.0.0.1:${PORTV}/api/health" 2>/dev/null)
  [[ "$HEALTH" == *'"ok":true'* ]] && pass "健康检查通过" || warn "端口已占用但健康检查未通过"
else
  info "端口 $PORTV 当前未监听（正常，部署后由 systemd 启动）"
fi
if command -v systemctl >/dev/null 2>&1; then
  if systemctl is-enabled discord-relay-hub >/dev/null 2>&1; then
    pass "systemd 服务已设置开机自启"
  else
    warn "systemd 服务未设置开机自启"
  fi
fi

# ── 汇总 ──────────────────────────────────────────
echo
echo "=============================================="
if [[ $BLOCK -gt 0 ]]; then
  printf '%s  阻断项 %d 个，警告 %d 个 —— 请先修复阻断项再启动服务%s\n' "$RED" "$BLOCK" "$WARN" "$RST"
  exit 1
elif [[ $WARN -gt 0 ]]; then
  printf '%s  阻断项 0 个，警告 %d 个 —— 可以部署，建议处理警告%s\n' "$YEL" "$WARN" "$RST"
  exit 2
else
  printf '%s  全部检查通过 —— 可以安全部署%s\n' "$GRN" "$RST"
  exit 0
fi
