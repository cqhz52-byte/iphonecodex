/**
 * mobile-codex-push - 后端服务
 *
 * 功能：
 *   - 通过 @openai/codex-sdk 管理 Codex 任务（thread）
 *   - 支持 Web Push 通知（任务完成/失败时推送到手机）
 *   - 提供 REST API 给前端控制面板使用
 *   - 静态托管 web/ 目录（PWA 前端）
 *   - 可选 AUTH_TOKEN 简单 header 鉴权
 *
 * 环境变量：
 *   OPENAI_API_KEY       - OpenAI API Key（必填，Codex SDK 自动读取）
 *   AUTH_TOKEN           - 可选，设置后所有 API 需要 x-auth-token header
 *   VAPID_PUBLIC_KEY     - Web Push 公钥
 *   VAPID_PRIVATE_KEY    - Web Push 私钥
 *   VAPID_SUBJECT        - Web Push subject（如 mailto:you@example.com）
 *   PORT                 - 监听端口，默认 3000
 *   WORKING_DIRECTORY    - Codex 工作目录，默认当前目录
 */

"use strict";

const express = require("express");
const cors = require("cors");
const path = require("node:path");
const crypto = require("node:crypto");
const webpush = require("web-push");

// ─── Codex SDK ────────────────────────────────────────────────────────────────
// @openai/codex-sdk 是 ESM 包，用动态 import() 加载
// 注意：Codex SDK 包装了本地 codex CLI，需要系统里已安装 @openai/codex
let CodexClass = null;
async function getCodex() {
  if (!CodexClass) {
    const mod = await import("@openai/codex-sdk");
    CodexClass = mod.Codex;
  }
  return CodexClass;
}

// ─── 配置 ─────────────────────────────────────────────────────────────────────
const PORT = process.env.PORT || 3000;
const AUTH_TOKEN = process.env.AUTH_TOKEN || "";          // 为空则不鉴权
const VAPID_PUBLIC_KEY = process.env.VAPID_PUBLIC_KEY || "";
const VAPID_PRIVATE_KEY = process.env.VAPID_PRIVATE_KEY || "";
const VAPID_SUBJECT = process.env.VAPID_SUBJECT || "mailto:admin@example.com";
const WORKING_DIR = process.env.WORKING_DIRECTORY || process.cwd();

// 静态文件目录（相对于本文件的 ../web）
const WEB_DIR = path.resolve(__dirname, "../web");

// ─── 内存存储 ──────────────────────────────────────────────────────────────────
/**
 * tasks: Map<id, TaskRecord>
 * TaskRecord {
 *   id, title, status, createdAt, updatedAt,
 *   promptHistory: string[],
 *   result: any,
 *   error: string|null,
 *   _thread: Thread 对象 (不序列化给前端)
 * }
 */
const tasks = new Map();

/**
 * pushSubscriptions: Map<endpoint, PushSubscription>
 */
const pushSubscriptions = new Map();

// ─── Web Push 初始化 ───────────────────────────────────────────────────────────
let pushEnabled = false;
if (VAPID_PUBLIC_KEY && VAPID_PRIVATE_KEY) {
  webpush.setVapidDetails(VAPID_SUBJECT, VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY);
  pushEnabled = true;
  console.log("[push] Web Push 已启用");
} else {
  console.warn("[push] 未配置 VAPID keys，Web Push 已禁用");
}

// ─── Express 应用 ──────────────────────────────────────────────────────────────
const app = express();

// 允许跨域（开发时手机通过局域网 IP 访问）
app.use(cors());
app.use(express.json());

// 静态托管前端文件
app.use(express.static(WEB_DIR));

// ─── 鉴权中间件 ────────────────────────────────────────────────────────────────
function authMiddleware(req, res, next) {
  // 如果没有配置 AUTH_TOKEN，直接放行
  if (!AUTH_TOKEN) {
    return next();
  }
  const token = req.headers["x-auth-token"];
  if (!token || token !== AUTH_TOKEN) {
    return res.status(401).json({ error: "Unauthorized: invalid or missing x-auth-token" });
  }
  next();
}

// 所有 /api/* 路由都经过鉴权
app.use("/api", authMiddleware);

// ─── 工具函数 ──────────────────────────────────────────────────────────────────

/**
 * 生成任务 ID
 */
function newId() {
  return crypto.randomUUID();
}

/**
 * 序列化任务（去掉内部 Thread 对象，安全返回给前端）
 */
function serializeTask(task) {
  return {
    id: task.id,
    title: task.title,
    status: task.status,
    createdAt: task.createdAt,
    updatedAt: task.updatedAt,
    promptHistory: task.promptHistory,
    result: task.result,
    error: task.error,
  };
}

/**
 * 向所有已订阅的设备发送 Push 通知
 * @param {object} payload - { title, body, url }
 */
async function sendPushToAll(payload) {
  if (!pushEnabled || pushSubscriptions.size === 0) return;

  const deadEndpoints = [];
  const payloadStr = JSON.stringify(payload);

  for (const [endpoint, subscription] of pushSubscriptions) {
    try {
      await webpush.sendNotification(subscription, payloadStr);
    } catch (err) {
      // 410 Gone = 订阅已失效，自动清理
      if (err.statusCode === 410 || err.statusCode === 404) {
        console.log(`[push] 清理失效订阅: ${endpoint}`);
        deadEndpoints.push(endpoint);
      } else {
        console.error(`[push] 发送失败 (${endpoint}):`, err.message);
      }
    }
  }

  for (const ep of deadEndpoints) {
    pushSubscriptions.delete(ep);
  }
}

/**
 * 运行 Codex 任务（异步，不阻塞 HTTP 响应）
 * @param {object} task - TaskRecord
 * @param {string} prompt - 用户输入
 */
async function runCodexTask(task, prompt) {
  task.status = "running";
  task.updatedAt = new Date().toISOString();
  task.promptHistory.push(prompt);

  try {
    // 延迟初始化 Codex（ESM 动态加载）
    if (!task._thread) {
      const Codex = await getCodex();
      const codexInstance = new Codex({
        // 从环境变量继承，SDK 会自动读取 OPENAI_API_KEY
        config: {
          // 跳过 git 仓库检查，允许在任意目录运行
          // （实际行为取决于底层 codex CLI 版本）
        },
      });
      task._thread = codexInstance.startThread({
        workingDirectory: WORKING_DIR,
        skipGitRepoCheck: true,
      });
      console.log(`[codex] 创建新 thread，任务: ${task.id}`);
    }

    // 执行对话（阻塞等待结果）
    const turn = await task._thread.run(prompt);

    // 保存结果
    task.result = {
      finalResponse: turn.finalResponse,
      items: turn.items,
    };
    task.status = "done";
    task.updatedAt = new Date().toISOString();
    console.log(`[codex] 任务完成: ${task.id}`);

    // 推送通知
    await sendPushToAll({
      title: "✅ Codex 任务完成",
      body: `${task.title}: ${String(turn.finalResponse || "").slice(0, 80)}`,
      url: `/?taskId=${task.id}`,
    });
  } catch (err) {
    task.status = "failed";
    task.error = err.message || String(err);
    task.updatedAt = new Date().toISOString();
    console.error(`[codex] 任务失败: ${task.id}`, err);

    // 推送失败通知
    await sendPushToAll({
      title: "❌ Codex 任务失败",
      body: `${task.title}: ${task.error.slice(0, 80)}`,
      url: `/?taskId=${task.id}`,
    });
  }
}

// ─── API 路由 ──────────────────────────────────────────────────────────────────

/**
 * GET /api/config
 * 返回前端需要的配置：VAPID 公钥、鉴权是否启用
 * （注意：VAPID 公钥可以公开，私钥绝对不能暴露）
 */
app.get("/api/config", (req, res) => {
  res.json({
    vapidPublicKey: VAPID_PUBLIC_KEY,
    authEnabled: Boolean(AUTH_TOKEN),
    pushEnabled,
  });
});

/**
 * POST /api/push/subscribe
 * 保存 Push subscription
 * body: { subscription: PushSubscription }
 */
app.post("/api/push/subscribe", (req, res) => {
  const { subscription } = req.body;
  if (!subscription || !subscription.endpoint) {
    return res.status(400).json({ error: "缺少 subscription.endpoint" });
  }
  pushSubscriptions.set(subscription.endpoint, subscription);
  console.log(`[push] 新订阅: ${subscription.endpoint.slice(0, 60)}...`);
  res.json({ ok: true, message: "已订阅推送通知" });
});

/**
 * POST /api/push/unsubscribe
 * 删除 Push subscription
 * body: { endpoint: string }
 */
app.post("/api/push/unsubscribe", (req, res) => {
  const { endpoint } = req.body;
  if (!endpoint) {
    return res.status(400).json({ error: "缺少 endpoint" });
  }
  pushSubscriptions.delete(endpoint);
  console.log(`[push] 取消订阅: ${endpoint.slice(0, 60)}...`);
  res.json({ ok: true, message: "已取消推送订阅" });
});

/**
 * GET /api/tasks
 * 返回所有任务列表（按创建时间倒序）
 */
app.get("/api/tasks", (req, res) => {
  const list = Array.from(tasks.values())
    .map(serializeTask)
    .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
  res.json(list);
});

/**
 * GET /api/tasks/:id
 * 返回单个任务详情
 */
app.get("/api/tasks/:id", (req, res) => {
  const task = tasks.get(req.params.id);
  if (!task) return res.status(404).json({ error: "任务不存在" });
  res.json(serializeTask(task));
});

/**
 * POST /api/tasks
 * 创建并异步执行新任务
 * body: { prompt: string, title?: string }
 */
app.post("/api/tasks", async (req, res) => {
  const { prompt, title } = req.body;
  if (!prompt || typeof prompt !== "string" || !prompt.trim()) {
    return res.status(400).json({ error: "prompt 不能为空" });
  }

  const id = newId();
  const now = new Date().toISOString();
  const task = {
    id,
    title: (title || prompt).slice(0, 80),
    status: "queued",
    createdAt: now,
    updatedAt: now,
    promptHistory: [],
    result: null,
    error: null,
    _thread: null, // 内部 Thread 对象，不暴露给前端
  };
  tasks.set(id, task);

  // 异步执行，不等待结果
  runCodexTask(task, prompt.trim()).catch((err) => {
    console.error(`[codex] runCodexTask 未预期错误: ${err.message}`);
  });

  res.status(202).json(serializeTask(task));
});

/**
 * POST /api/tasks/:id/reply
 * 对已有任务追加一条指令（在同一个 thread 上继续对话）
 * body: { prompt: string }
 */
app.post("/api/tasks/:id/reply", async (req, res) => {
  const task = tasks.get(req.params.id);
  if (!task) return res.status(404).json({ error: "任务不存在" });

  // 只有 done/failed 的任务才能追加（running 的等它结束）
  if (task.status === "running" || task.status === "queued") {
    return res.status(409).json({ error: "任务正在运行中，请等待完成后再追加" });
  }

  const { prompt } = req.body;
  if (!prompt || typeof prompt !== "string" || !prompt.trim()) {
    return res.status(400).json({ error: "prompt 不能为空" });
  }

  // 重置状态，继续在同一个 thread 上运行
  task.result = null;
  task.error = null;

  // 异步执行
  runCodexTask(task, prompt.trim()).catch((err) => {
    console.error(`[codex] reply runCodexTask 未预期错误: ${err.message}`);
  });

  res.status(202).json(serializeTask(task));
});

// ─── SPA fallback：所有非 /api/ 的请求都返回 index.html ─────────────────────
app.get("*", (req, res) => {
  res.sendFile(path.join(WEB_DIR, "index.html"));
});

// ─── 启动 ──────────────────────────────────────────────────────────────────────
app.listen(PORT, "0.0.0.0", () => {
  console.log(`\n🚀 mobile-codex-push 服务已启动`);
  console.log(`   本地访问:  http://localhost:${PORT}`);
  console.log(`   局域网访问: http://<本机IP>:${PORT}`);
  console.log(`   鉴权: ${AUTH_TOKEN ? "已启用 (AUTH_TOKEN 已设置)" : "未启用 (AUTH_TOKEN 未设置)"}`);
  console.log(`   Push: ${pushEnabled ? "已启用" : "未启用 (请配置 VAPID keys)"}`);
  console.log(`   Codex 工作目录: ${WORKING_DIR}`);
  console.log();
});
