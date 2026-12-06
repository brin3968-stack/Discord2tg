#!/usr/bin/env bash
# Discord Relay Hub — Ubuntu / Debian 生产部署脚本
# 用法：sudo bash deploy/deploy.sh
set -euo pipefail

APP_DIR=/opt/discord-relay-hub
SERVICE=discord-relay-hub
SRC_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

if [[ $EUID -ne 0 ]]; then
  echo "请以 root 运行：sudo bash deploy/deploy.sh" >&2
  exit 1
fi

if ! command -v node >/dev/null 2>&1 || [[ $(node -v | sed 's/v//' | cut -d. -f1) -lt 20 ]]; then
  echo "==> 安装 Node.js 22"
  curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
  apt-get install -y nodejs
else
  echo "==> Node.js 已就绪：$(node -v)"
fi

if ! command -v openssl >/dev/null 2>&1; then
  apt-get install -y openssl
fi

echo "==> 创建服务用户与目录"
id -u drh >/dev/null 2>&1 || useradd --system --home-dir "$APP_DIR" --shell /usr/sbin/nologin drh
mkdir -p "$APP_DIR/data/backups"

echo "==> 复制应用文件（保留现有 data）"
tar --exclude='./node_modules' --exclude='./data' --exclude='./.git' \
    --exclude='./preview-*.png' -cf - -C "$SRC_DIR" . | tar -xf - -C "$APP_DIR"

echo "==> 安装生产依赖"
cd "$APP_DIR"
npm ci --omit=dev --no-audit --no-fund

if [[ ! -f "$APP_DIR/.env" ]]; then
  echo "==> 生成生产配置"
  read -rsp "设置管理员密码（至少 8 位）: " ADMIN_PASS
  echo
  if [[ ${#ADMIN_PASS} -lt 8 ]]; then echo "密码过短" >&2; exit 1; fi
  MASTER_KEY=$(openssl rand -hex 32)
  SESSION_SECRET=$(openssl rand -hex 32)
  cat > "$APP_DIR/.env" <<EOF
NODE_ENV=production
PORT=3780
HOST=0.0.0.0
TZ=Asia/Shanghai
ADMIN_USER=admin
ADMIN_PASS=$ADMIN_PASS
DRH_MASTER_KEY=$MASTER_KEY
DRH_SESSION_SECRET=$SESSION_SECRET
DEMO_MODE=false
COOKIE_SECURE=false
DRH_METRICS_TOKEN=
EOF
  chmod 600 "$APP_DIR/.env"
  echo "已生成 .env（权限 600）"
else
  echo "==> 保留现有 .env"
fi

chown -R drh:drh "$APP_DIR"
chmod 700 "$APP_DIR/data"

echo "==> 安装 systemd 服务"
cp "$APP_DIR/deploy/discord-relay-hub.service" /etc/systemd/system/$SERVICE.service
systemctl daemon-reload
systemctl enable $SERVICE
systemctl restart $SERVICE

sleep 3
echo
echo "==> 部署完成"
systemctl --no-pager status $SERVICE | head -12
echo
echo "控制台地址：http://$(hostname -I | awk '{print $1}'):3780"
echo "用户名：admin"
echo "密码：$(grep '^ADMIN_PASS=' "$APP_DIR/.env" | cut -d= -f2-)"
echo
echo "常用命令："
echo "  sudo systemctl status $SERVICE"
echo "  sudo journalctl -u $SERVICE -f"
echo "  curl http://127.0.0.1:3780/api/health"
echo "  curl http://127.0.0.1:3780/metrics"
