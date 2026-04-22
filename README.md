# mobile-codex-push

手机端控制本地 Codex，任务完成后自动推送系统通知。

## 项目结构

```
mobile-codex-push/
├── server/
│   ├── package.json     后端依赖与启动脚本
│   └── index.js         Express + Codex SDK + Web Push 后端
└── web/
    ├── index.html       PWA 控制面板（原生 HTML/CSS/JS）
    ├── sw.js            Service Worker（处理 Push 通知）
    ├── manifest.webmanifest  PWA 配置
    ├── icon-192.png     PWA 图标（占位，可替换）
    └── icon-512.png     PWA 图标（占位，可替换）
```

---

## 快速启动

### 1. 安装依赖

```bash
cd server
npm install
```

### 2. 安装 Codex CLI（SDK 依赖本地 CLI）

```bash
npm install -g @openai/codex
```

> Codex SDK 本质上是对本地 `codex` CLI 的封装，必须先全局安装 CLI。

### 3. 生成 VAPID 密钥（Web Push 必须）

```bash
npx web-push generate-vapid-keys
```

输出示例：

```
=======================================
Public Key:
BNxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx

Private Key:
xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx
=======================================
```

保存好这两个值，下一步用到。

### 4. 配置环境变量

在 `server/` 目录下创建 `.env` 文件（或直接 export）：

```bash
# server/.env（或直接在终端 export）

# OpenAI API Key（必填）
OPENAI_API_KEY=sk-xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx

# 简单鉴权 Token（可选，设置后前端需要输入）
AUTH_TOKEN=my-secret-token-123

# Web Push VAPID（必填，从上面的 generate-vapid-keys 获取）
VAPID_PUBLIC_KEY=BNxxxxxx...
VAPID_PRIVATE_KEY=xxxxxx...
VAPID_SUBJECT=mailto:you@example.com

# 服务端口（可选，默认 3000）
PORT=3000

# Codex 工作目录（可选，默认当前目录）
WORKING_DIRECTORY=/path/to/your/project
```

**使用 `.env` 文件需要 dotenv，或用以下方式直接传入环境变量：**

```bash
# Windows PowerShell
$env:OPENAI_API_KEY="sk-xxx"
$env:VAPID_PUBLIC_KEY="BNxxx"
$env:VAPID_PRIVATE_KEY="xxx"
$env:VAPID_SUBJECT="mailto:you@example.com"
node index.js

# 或用 cross-env（跨平台）
npx cross-env OPENAI_API_KEY=sk-xxx VAPID_PUBLIC_KEY=BN... node index.js
```

### 5. 启动服务

```bash
cd server
node index.js
```

启动后输出：

```
🚀 mobile-codex-push 服务已启动
   本地访问:  http://localhost:3000
   局域网访问: http://192.168.x.x:3000
```

---

## 手机访问

### Android Chrome

1. 手机和电脑连接同一 Wi-Fi
2. 打开 Chrome，访问 `http://192.168.x.x:3000`（替换为你的局域网 IP）
3. 点击"启用推送通知"按钮

> **查看本机 IP：** Windows 运行 `ipconfig`，找 IPv4 地址

### iPhone Safari

> ⚠️ **iOS 16.4+ 才支持 Web Push**（Safari on iOS/iPadOS）

1. 手机和电脑连接同一 Wi-Fi
2. 打开 Safari，访问 `http://192.168.x.x:3000`
3. **必须先添加到主屏幕**，Web Push 才能生效：
   - 点击 Safari 底部工具栏的"分享"按钮（方框+箭头图标）
   - 向下滚动，选择"添加到主屏幕"
   - 点击"添加"
4. 从主屏幕打开 App
5. 点击"启用推送通知"，同意通知权限

> **重要：** 在 iOS 上，必须以独立 App 模式（从主屏幕打开）才支持 Web Push，直接在 Safari 标签页中不支持。

---

## HTTPS 说明

Web Push 协议要求 HTTPS（本地 `localhost` 除外）。在局域网中有以下选项：

### 方案一：使用 ngrok（推荐快速测试）

```bash
# 安装 ngrok（https://ngrok.com/download）
ngrok http 3000
# 得到 https://xxxx.ngrok.io，用这个地址在手机上访问
```

### 方案二：自签名证书 + mkcert

```bash
npm install -g mkcert
mkcert create-ca
mkcert create-cert --domains 192.168.x.x --key key.pem --cert cert.pem
```

然后在 `server/index.js` 改用 HTTPS：

```js
const https = require("https");
const fs = require("fs");
https.createServer({
  key: fs.readFileSync("key.pem"),
  cert: fs.readFileSync("cert.pem"),
}, app).listen(3000);
```

iOS 还需要在设备上信任该 CA。

---

## API 接口说明

| 方法 | 路径 | 说明 |
|------|------|------|
| GET  | `/api/config` | 获取服务配置（VAPID 公钥等） |
| POST | `/api/push/subscribe` | 注册 Push 订阅 |
| POST | `/api/push/unsubscribe` | 取消 Push 订阅 |
| GET  | `/api/tasks` | 获取所有任务 |
| GET  | `/api/tasks/:id` | 获取单个任务详情 |
| POST | `/api/tasks` | 创建新任务（异步执行） |
| POST | `/api/tasks/:id/reply` | 追加指令到已有任务 |

**鉴权：** 若设置了 `AUTH_TOKEN`，所有 `/api/` 请求需携带 header：`x-auth-token: <your-token>`

---

## 常见问题

### Q: 任务一直是 queued/running 状态

- 检查 `OPENAI_API_KEY` 是否正确
- 检查网络是否能访问 OpenAI API
- 查看终端日志（`server/index.js` 会打印错误）

### Q: 推送不生效

- 确认已配置 VAPID keys
- 确认手机已允许通知权限
- iOS 用户确认是从主屏幕 App 打开（非 Safari 标签页）
- 检查是否使用 HTTPS（localhost 除外）

### Q: Codex SDK 报错 "codex not found"

```bash
npm install -g @openai/codex
```

### Q: Codex SDK 报错 git 相关

Codex 默认要求工作目录是 Git 仓库。已在代码中设置 `skipGitRepoCheck: true`，若仍报错，手动初始化：

```bash
git init /path/to/working/directory
```

---

## 开发说明

- 任务和订阅均存储在内存中，重启服务后丢失
- 生产环境建议替换为 Redis/SQLite 等持久化存储
- 图标文件（`icon-192.png` / `icon-512.png`）为 1x1 占位像素，建议替换为真实图标
- `WORKING_DIRECTORY` 建议设为你的代码仓库路径
