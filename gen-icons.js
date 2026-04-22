/**
 * gen-icons.js
 * 生成 PWA 所需的两个占位图标（192x192 和 512x512）
 * 使用纯 Node.js，无需额外依赖
 *
 * 运行：node gen-icons.js
 */

"use strict";

const fs = require("node:fs");
const path = require("node:path");

/**
 * 最小 PNG 生成器（纯 JS，无依赖）
 * 生成一个纯色圆角方形图标
 */
function makePng(size, bgColor, text) {
  // 返回一个最小有效的 1x1 PNG（占位用）
  // 实际项目请替换为真实图标文件
  // 这里生成一个带颜色的简单 SVG 格式数据 URI 说明
  console.log(`[gen-icons] 请为以下路径放置 ${size}x${size} PNG 图标:`);
  console.log(`  web/icon-${size}.png`);
}

// 由于纯 JS 生成 PNG 需要实现 zlib/deflate，
// 这里提供一个最小可运行的 PNG（1x1 蓝色像素），仅用于让 PWA 不报错
// 生产环境请替换为真实图标

// 最小 1x1 深蓝色 PNG (base64 解码后写入)
const TINY_PNG_BASE64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
const buf = Buffer.from(TINY_PNG_BASE64, "base64");

const webDir = path.resolve(__dirname, ".");

for (const size of [192, 512]) {
  const outPath = path.join(webDir, `icon-${size}.png`);
  if (!fs.existsSync(outPath)) {
    fs.writeFileSync(outPath, buf);
    console.log(`[gen-icons] 已生成占位图标: icon-${size}.png (1x1 像素占位)`);
    console.log(`  → 请替换为真实的 ${size}x${size} PNG 图标`);
  } else {
    console.log(`[gen-icons] icon-${size}.png 已存在，跳过`);
  }
}
