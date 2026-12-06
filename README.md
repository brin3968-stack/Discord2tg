# Discord Relay Hub

一套可直接用于生产环境的 **Discord → Telegram + Email** 实时检测与转发系统，包含后端转发引擎与 Web 控制台。

## 功能

| 模块 | 说明 |
| --- | --- |
| 📊 概览 | 检测量/转发量/投递成功率、60 分钟流量图、规则命中排行、实时日志、快捷操作 |
| 👤 账户 | **多个 Discord 账户** + Telegram/Email 目标的**多对多绑定**、全局 Bot/SMTP 凭证与连通性测试 |
| 📋 规则 | 按优先级匹配消息，支持关键词、正则、全量三种模式，可设置来源频道、发送者、排除词、冷却期 |
| ➕ 添加规则 | 可视化新建/编辑规则，配置 Telegram 会话、邮件收件人、消息模板、变量占位符 |
| 🔄 替换规则 | 转发前按顺序执行正则/文本替换，可用于手机号、邮箱脱敏与格式统一，可限定作用范围 |
| 👥 白名单 | 用户 / 频道 / 角色 / 关键词白名单，含用户与机器人黑名单；支持「严格白名单」 |
| 📧 Email | SMTP 参数、默认收件人管理、测试邮件发送、投递统计 |
| 🔍 过滤器 | 每规则关键词/正则/长度过滤、用户与机器人黑白名单、图片 OCR 关键词过滤 |
| 🖼️ 水印 | sharp 图片水印（平铺/四角/多位置、字号/颜色/透明度/旋转/描边）+ 文本水印 |
| 🌐 代理 | HTTP / HTTPS / SOCKS4 / SOCKS5，作用于 Discord、Telegram、附件下载与测试请求 |
| ⚙️ 设置 | 演示模式、去重窗口、失败重试、每分钟限流、日志级别、日志/历史容量等 |
| 📋 日志 | 分级日志实时滚动，可按级别/来源/关键词过滤 |
| 📧 邮件历史 | 每封转发邮件的主题、收件人、规则、状态、正文预览与详情 |
| 🔐 安全 | 密码登录、HttpOnly 签名会话、CSRF 防护、凭证 AES-256-GCM 加密落盘 |
| 🛠️ 运维 | SQLite WAL 持久化、每日自动备份、持久化失败重试队列与死信箱、Prometheus 指标 |

## 数据流

```
Discord Gateway (discord.js / selfbot-v13)
        │  messageCreate
        ▼
去重 → 白名单 → 规则匹配(优先级) → 过滤器/OCR → 替换 → 模板 → 限流
        │                                          │
        ▼                                          ▼
Telegram Bot API (文本 + 附件)            Nodemailer (SMTP)
        │                                          │
        └──── 日志 / 邮件历史 / 统计 / 失败队列 ────┘
                              │
                              ▼
                   Web 控制台 (SSE 实时推送)
```

无 Discord Token 时自动进入**演示模式**：每 4.5 秒注入一条模拟 Discord 消息，完整跑通链路，便于体验全部功能。生产环境请在「设置」中关闭演示模式。

---

## 一、本地开发启动

```bash
cd discord-relay-hub
npm install
ADMIN_USER=admin ADMIN_PASS='your-strong-password' npm start
```

打开 <http://localhost:3780>，使用上面设置的用户名密码登录。若未指定 `ADMIN_PASS`，首次启动会在控制台打印一个随机初始密码。

测试：

```bash
npm test          # 12 项核心逻辑单测
npm run dev       # 开发模式（文件变更自动重启）
```

---

## 二、Linux 生产部署

### 方式 A：从 GitHub 克隆 + 一键部署（推荐）

代码托管在 GitHub，Linux 服务器只需拉取后运行部署脚本。

**本机推送代码**（首次）：

```bash
cd discord-relay-hub
git init
git add .
git commit -m "Initial production release"
git branch -M main
git remote add origin https://github.com/<你的用户名>/<仓库名>.git
git push -u origin main
```

**Linux 服务器部署**（Ubuntu / Debian）：

```bash
sudo apt update && sudo apt install -y git
sudo git clone https://github.com/<你的用户名>/<仓库名>.git /opt/discord-relay-hub-src
cd /opt/discord-relay-hub-src
sudo bash deploy/deploy.sh          # 交互设置密码，自动生成密钥，安装 systemd 服务
cd /opt/discord-relay-hub
sudo bash deploy/preflight.sh       # 部署前安全自检，退出码 0 才安全
```

脚本会自动：安装 Node.js 22 → 创建 `drh` 系统用户 → 复制文件到 `/opt/discord-relay-hub` → `npm ci --omit=dev` → 交互式设置管理员密码 → 生成主密钥与会话密钥 → 安装并启动 systemd 服务。

**后续更新版本**：

```bash
cd /opt/discord-relay-hub-src
sudo git pull
sudo bash deploy/deploy.sh          # 会保留现有 data 与 .env，只更新代码
cd /opt/discord-relay-hub && sudo bash deploy/preflight.sh
```

> `deploy.sh` 使用 tar 复制并排除 `data/`、`node_modules/`、`.git/`，因此升级不会覆盖数据库和配置。

### 方式 B：直接上传 + 一键部署脚本

把项目目录上传到服务器，然后执行：

```bash
sudo bash deploy/deploy.sh
cd /opt/discord-relay-hub && sudo bash deploy/preflight.sh
```

### 方式 C：Docker Compose

```bash
cp .env.example .env
# 编辑 .env：修改 ADMIN_PASS、DRH_MASTER_KEY、DRH_SESSION_SECRET
mkdir -p data && chmod 700 data
docker compose up -d --build
docker compose logs -f
```

数据卷 `./data` 持久化 SQLite 数据库、备份和主密钥。容器以非 root 用户 `drh` 运行，带健康检查。

### 方式 D：手动 systemd 部署

```bash
sudo useradd --system --home-dir /opt/discord-relay-hub --shell /usr/sbin/nologin drh
sudo mkdir -p /opt/discord-relay-hub/data/backups
sudo cp -r . /opt/discord-relay-hub/ && sudo rm -rf /opt/discord-relay-hub/node_modules
cd /opt/discord-relay-hub && sudo npm ci --omit=dev
sudo cp .env.example .env && sudo nano .env       # 务必修改密码与密钥
sudo chmod 600 .env && sudo chown -R drh:drh /opt/discord-relay-hub
sudo cp deploy/discord-relay-hub.service /etc/systemd/system/
sudo systemctl daemon-reload && sudo systemctl enable --now discord-relay-hub
```

### 常用运维命令

```bash
sudo systemctl status discord-relay-hub
sudo journalctl -u discord-relay-hub -f
curl http://127.0.0.1:3780/api/health
curl http://127.0.0.1:3780/metrics          # 若设置 DRH_METRICS_TOKEN，需带 -H "Authorization: Bearer <token>"
```

### 环境变量

| 变量 | 必需 | 说明 |
| --- | --- | --- |
| `PORT` | 否 | 监听端口，默认 `3780` |
| `HOST` | 否 | 监听地址，默认 `0.0.0.0`；配合 Nginx 反代时可设为 `127.0.0.1` |
| `ADMIN_USER` | 否 | 控制台用户名，默认 `admin` |
| `ADMIN_PASS` | 是 | 控制台密码，设置后每次启动都会同步；至少 8 位 |
| `DRH_MASTER_KEY` | 是 | 32 字节十六进制字符串（`openssl rand -hex 32`），用于凭证加密。变更会导致已存凭证无法解密 |
| `DRH_SESSION_SECRET` | 是 | 会话签名密钥（`openssl rand -hex 32`） |
| `DRH_METRICS_TOKEN` | 否 | `/metrics` 的 Bearer 令牌，留空则公开 |
| `DEMO_MODE` | 否 | 设为 `false` 强制关闭模拟消息注入（优先级高于数据库设置）。生产必填 |
| `COOKIE_SECURE` | 否 | 反向代理 HTTPS 时设为 `true`，强制 Secure Cookie |
| `DRH_DATA_DIR` | 否 | 数据目录，默认项目内 `data/` |

> 生产环境强烈建议在前面放 Nginx/Caddy 终止 TLS，并把 `HOST` 设为 `127.0.0.1`、`COOKIE_SECURE=true`。若直接暴露端口，请配置防火墙只放行可信 IP。

---

## 三、接入真实服务

1. **Discord**：在 [Discord Developer Portal](https://discord.com/developers/applications) 为每个 Bot 创建应用，开启 `Message Content Intent`，邀请入服务器后，在「账户」页逐个添加 Token。可添加任意多个账户，独立启停、测试、重启。
2. **Telegram**：用 [@BotFather](https://t.me/BotFather) 创建 Bot 获取 Token；把 Bot 拉进目标群组，填入 Chat ID（可用 `@userinfobot` 查询）。
3. **Email**：在「Email」页填写 SMTP 主机、端口、账号与授权码（QQ 邮箱常用 `smtp.qq.com:465` + 授权码），添加默认收件人后点击「验证 SMTP」。
4. **目标绑定**：在「Telegram 目标」「Email 目标」添加可复用条目，再到每个 Discord 账户上勾选绑定。同一目标可给多个账户用，一个账户也可绑定多个目标。
5. 配置转发规则后，在「概览」点击「测试全部连接」确认链路，再到「设置」关闭演示模式。

### 多对多关系

```
Discord 账户 A ──┬── Telegram 目标 1 ── 被账户 A、B 共用
                ├── Telegram 目标 2 ── 仅账户 A
                ├── Email 目标 X   ── 被账户 A、C 共用
                └── Email 目标 Y   ── 仅账户 A
Discord 账户 B ──┬── Telegram 目标 1
                └── Email 目标 Z
```

消息从哪个 Discord 账户进来，就使用该账户绑定的目标投递，并叠加规则中显式目标与全局默认目标（自动去重）。删除目标时自动清理所有账户上的引用。

> 用户 Token（selfbot）属于 Discord 非官方用法，有封号风险，建议优先使用 Bot Token。

---

## 四、持久化、备份与失败重试

- **SQLite + WAL**：`data/hub.sqlite` 存储配置、规则、日志、邮件历史与失败队列；所有写入走事务，进程崩溃不丢数据。旧版 `data/db.json` 会在首次启动时自动迁移。
- **凭证加密**：Discord / Telegram / SMTP 凭证及代理密码使用 AES-256-GCM 加密后落库，密钥来自 `DRH_MASTER_KEY` 或 `data/master.key`（权限 600）。SQLite 文件中看不到明文。
- **自动备份**：首次启动及每天首次运行时生成 `data/backups/hub-*.sqlite`，保留最近 7 份。也可通过「设置」页或 API 手动备份。
- **失败重试**：Telegram 文本、附件和邮件投递失败后写入持久化队列，后台 Worker 每 15 秒按指数退避重试；超过 `retryCount` 进入死信箱，可在「设置」页查看并手动重试。
- **Prometheus 指标**：`/metrics` 暴露检测量、转发量、投递成功/失败数、队列深度、死信数、在线账户数与运行时长。

---

## 五、规则要点

- `matchType`：`keyword`（关键词包含，不区分大小写）、`regex`（正则）、`all`（全部消息）。
- `sourceChannels` 为空或包含 `*` 表示监听所有频道；可填频道名或频道 ID。
- 优先级高的规则先匹配；默认命中一条后停止，除非设置了 `all` 类型规则或开启严格白名单。
- `cooldownSec` 可防止同一规则在短时间内重复转发。
- 模板变量：`{content}` `{channel}` `{channelId}` `{author}` `{authorId}` `{rule}`。
- 白名单默认语义：命中白名单的消息跳过关键词过滤但仍转发；开启「严格白名单」后仅白名单来源会被处理。

---

## 六、REST API

除标记「公开」的接口外，均需登录会话 Cookie。

| 方法 | 路径 | 用途 |
| --- | --- | --- |
| GET | `/api/health` | 健康检查（公开） |
| GET | `/metrics` | Prometheus 指标（可用 Bearer 令牌保护） |
| POST | `/api/auth/login` `/api/auth/logout` | 登录 / 登出（公开） |
| GET | `/api/auth/me` | 当前会话 |
| POST | `/api/auth/password` | 修改管理员密码 |
| GET | `/api/bootstrap` | 一次性获取全部状态 |
| GET | `/api/stats` `/api/logs` `/api/email-history` | 统计 / 日志 / 邮件历史 |
| GET/POST/PUT/DELETE | `/api/rules` `/api/replacements` `/api/whitelist` | 规则与配置 CRUD |
| GET/POST/PUT/DELETE | `/api/discord-accounts` `/api/telegram-targets` `/api/email-targets` | 多账户与目标 CRUD |
| PATCH | `/api/rules/:id/toggle` `/api/discord-accounts/:id/toggle` | 启停 |
| POST | `/api/accounts/test` `/api/email/test` `/api/discord-accounts/:id/test` | 连通性测试 |
| GET | `/api/queue` | 失败队列与统计 |
| POST | `/api/queue/:id/retry` | 立即重试某任务 |
| DELETE | `/api/queue/dead` `/api/queue/:id` | 清空死信 / 删除任务 |
| GET | `/api/config/export` | 导出配置 JSON |
| POST | `/api/config/import` | 导入配置 |
| POST | `/api/maintenance/backup` | 手动备份数据库 |
| GET | `/api/maintenance/backups` | 备份列表 |
| POST | `/api/demo/trigger` | 注入演示消息 |
| GET | `/api/events` | SSE 实时事件流 |

---

## 七、从参考项目移植的能力

以桌面项目 `discord-tg-forward` 为参照，已把它的核心能力搬进本控制台：

| 参考项目能力 | 本系统对应实现 |
| --- | --- |
| 多个 Discord 用户账号并行 | 「账户」页可添加任意多个账户，支持用户 Token 与 Bot Token，独立启停/测试/重启 |
| 一个频道 → 多个 Telegram 频道 | 规则「频道 ID」+「Telegram 目标」多选，多规则复用同一目标形成多对多映射 |
| 每账户独立规则 | 规则「来源 Discord 账户」勾选后仅对指定账户生效 |
| 关键词/长度/正则过滤 | 「过滤器」页按规则配置，含包含/排除两种模式 |
| 用户/机器人黑白名单 | 「白名单」页新增黑名单用户、机器人白名单/黑名单类型 |
| 图片文字水印 | 「水印」页按规则配置，sharp 合成 SVG 水印 |
| 文本水印 | 同一水印配置自动附加到转发文本末尾 |
| 图片 OCR 过滤 | 「过滤器」页启用 OCR 并按识别文字关键词过滤（chi_sim + eng 语言包已内置） |
| 附件转发 | Discord 图片/文件自动下载并转发到 Telegram，支持水印与大小上限 |
| HTTP/HTTPS/SOCKS 代理 | 「代理」页统一配置，作用于 Discord、Telegram API、附件下载与测试请求 |
| 一键重启 | 「账户」页支持重启单个账户或全部账户 |
| 实时日志 | 「日志」页 + SSE 实时推送 |

---

## 技术栈

Node.js 22 · Express 4 · better-sqlite3 (WAL) · discord.js 14 / discord.js-selfbot-v13 · Telegram Bot API · Nodemailer · sharp · tesseract.js · AES-256-GCM · Prometheus 文本指标 · HTTP/HTTPS/SOCKS 代理 · 原生 SPA（无前端构建）· Server-Sent Events · systemd / Docker Compose。
