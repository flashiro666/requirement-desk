/**
 * serve.mjs — 本地静态服务器（仅用于开发和验收）
 *
 * 线上不需要它：site/ 目录可以直接托管到 Qoder Sites 等静态平台。
 * 运行：node scripts/serve.mjs  （或 npm start）
 */

import http from 'node:http';
import { createReadStream, existsSync, statSync } from 'node:fs';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = fileURLToPath(new URL('.', import.meta.url));
export const PROJECT_ROOT = resolve(__dirname, '..');
export const SITE_ROOT = join(PROJECT_ROOT, 'site');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.woff2': 'font/woff2',
};

function safePath(urlPath) {
  const decoded = decodeURIComponent(urlPath.split('?')[0].split('#')[0]);
  const normalized = normalize(decoded).replace(/^([/\\])+/, '');
  const candidate = join(SITE_ROOT, normalized || 'index.html');
  if (!candidate.startsWith(SITE_ROOT + sep) && candidate !== SITE_ROOT) return null;
  return candidate;
}

function handler(request, response) {
  let path = safePath(request.url || '/');
  if (!path) {
    response.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
    response.end('403 路径不合法');
    return;
  }
  if (existsSync(path) && statSync(path).isDirectory()) {
    path = join(path, 'index.html');
  }
  if (!existsSync(path)) {
    // 静态站只有三条 hash 路由；找不到的实体文件给一个可读的 404。
    response.writeHead(404, { 'Content-Type': 'text/html; charset=utf-8' });
    response.end(`<!doctype html><meta charset="utf-8"><title>404</title><body style="font-family:system-ui;padding:40px"><h1>404</h1><p>没有找到 ${request.url}。请从 <a href="/">首页</a> 开始。</p></body>`);
    return;
  }
  const type = MIME[extname(path).toLowerCase()] || 'application/octet-stream';
  response.writeHead(200, {
    'Content-Type': type,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  createReadStream(path).pipe(response);
}

/**
 * 启动服务器；port=0 时由系统分配。
 * @returns {Promise<{server: import('node:http').Server, url: string, port: number, close: () => Promise<void>}>}
 */
export function startServer({ port = 0, host = '127.0.0.1' } = {}) {
  return new Promise((resolvePromise, reject) => {
    const server = http.createServer(handler);
    server.on('error', reject);
    server.listen(port, host, () => {
      const address = server.address();
      const actualPort = typeof address === 'object' && address ? address.port : port;
      resolvePromise({
        server,
        port: actualPort,
        url: `http://${host}:${actualPort}/`,
        close: () => new Promise((done) => server.close(() => done())),
      });
    });
  });
}

const isDirectRun = process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
if (isDirectRun) {
  const portArg = process.argv.find((value) => value.startsWith('--port='));
  const port = portArg ? Number(portArg.split('=')[1]) : Number(process.env.PORT || 4173);
  const { url } = await startServer({ port });
  console.log(`要求对照台本地预览：${url}`);
  console.log('按 Ctrl+C 停止。线上部署时不需要这个服务器，直接托管 site/ 目录即可。');
}
