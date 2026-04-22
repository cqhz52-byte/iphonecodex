/**
 * sw.js - Service Worker
 *
 * 职责：
 *   1. 接收后端推送的 Web Push 通知（push 事件）
 *   2. 调用 showNotification 弹出系统通知
 *   3. 监听 notificationclick：点击通知后打开对应任务页面
 *
 * 注意：Service Worker 无法访问 DOM，不能使用 alert/console.log（在移动端无效）
 */

"use strict";

const CACHE_NAME = "codex-push-v1";

// ── 安装：缓存核心静态资源 ─────────────────────────────────────────────────────
self.addEventListener("install", (event) => {
  // 立即激活，不等旧 SW 退出
  self.skipWaiting();

  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) =>
      // 只缓存最小必要资源，确保离线可用基础框架
      cache.addAll(["/", "/index.html", "/manifest.webmanifest"])
    )
  );
});

// ── 激活：清理旧缓存 ───────────────────────────────────────────────────────────
self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((k) => k !== CACHE_NAME)
            .map((k) => caches.delete(k))
        )
      )
      .then(() => self.clients.claim()) // 立即接管所有页面
  );
});

// ── fetch：对 /api/ 走网络，其余走 cache-first ────────────────────────────────
self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);

  // API 请求不缓存，直接走网络
  if (url.pathname.startsWith("/api/")) {
    event.respondWith(fetch(event.request));
    return;
  }

  // 静态资源：先用缓存，若无则请求网络并缓存
  event.respondWith(
    caches.match(event.request).then((cached) => {
      if (cached) return cached;
      return fetch(event.request).then((response) => {
        // 只缓存成功的 GET 请求
        if (
          response &&
          response.status === 200 &&
          event.request.method === "GET"
        ) {
          const cloned = response.clone();
          caches.open(CACHE_NAME).then((cache) =>
            cache.put(event.request, cloned)
          );
        }
        return response;
      });
    })
  );
});

// ── push：接收推送通知 ────────────────────────────────────────────────────────
self.addEventListener("push", (event) => {
  let data = {};

  // 解析 payload（服务端发送的是 JSON 字符串）
  if (event.data) {
    try {
      data = event.data.json();
    } catch {
      data = { title: "Codex 通知", body: event.data.text(), url: "/" };
    }
  }

  const title = data.title || "Codex 通知";
  const options = {
    body: data.body || "",
    icon: "/icon-192.png",
    badge: "/icon-192.png",
    // 存储 url，供 notificationclick 使用
    data: { url: data.url || "/" },
    // 振动模式（200ms 振 / 100ms 停 / 200ms 振）
    vibrate: [200, 100, 200],
    // 相同 tag 的通知会合并（避免多条重叠）
    tag: "codex-task-" + (data.url || "").replace(/\W/g, ""),
    // 通知到达后重新显示（替换旧通知）
    renotify: true,
    // 允许在锁屏上显示通知内容
    requireInteraction: false,
  };

  event.waitUntil(
    self.registration.showNotification(title, options)
  );
});

// ── notificationclick：点击通知打开对应任务页 ─────────────────────────────────
self.addEventListener("notificationclick", (event) => {
  event.notification.close();

  const targetUrl = (event.notification.data && event.notification.data.url)
    ? event.notification.data.url
    : "/";

  event.waitUntil(
    // 查找已打开的同域窗口
    self.clients
      .matchAll({ type: "window", includeUncontrolled: true })
      .then((clientList) => {
        // 如果已有窗口，聚焦并导航
        for (const client of clientList) {
          const clientUrl = new URL(client.url);
          const origin = self.location.origin;
          if (clientUrl.origin === origin) {
            client.focus();
            return client.navigate(origin + targetUrl);
          }
        }
        // 没有已打开的窗口，新开一个
        return self.clients.openWindow(targetUrl);
      })
  );
});
