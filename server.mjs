#!/usr/bin/env node
/**
 * WhiteSoft — local whiteboard application server.
 *
 * Zero runtime dependencies, and deliberately dumb: it hosts ./public and
 * answers a health check.  Every file operation — opening a `.note`, writing it
 * back, compaction, PDF import — happens in the browser against the user's own
 * files (File System Access where available, a download otherwise), so the
 * server never sees a whiteboard and needs no directory of its own.
 *
 * Usage:  node server.mjs [--port 8787] [--host 127.0.0.1]
 */
import http from 'node:http';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

/* ------------------------------------------------------------------ *
 * CLI
 * ------------------------------------------------------------------ */
const argv = process.argv.slice(2);
function arg(name, dflt) {
  const i = argv.indexOf('--' + name);
  if (i >= 0 && i + 1 < argv.length) return argv[i + 1];
  const eq = argv.find((a) => a.startsWith('--' + name + '='));
  if (eq) return eq.slice(name.length + 3);
  return dflt;
}
const PORT = Number(arg('port', process.env.PORT || 8787));
const HOST = arg('host', '127.0.0.1');
const PUBLIC_DIR = path.join(__dirname, 'public');
if (!Number.isInteger(PORT) || PORT < 0 || PORT > 65535 || !HOST) {
  console.error('请指定有效的监听地址和端口（0–65535）');
  process.exit(1);
}

/* ------------------------------------------------------------------ *
 * HTTP helpers
 * ------------------------------------------------------------------ */
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.pdf': 'application/pdf',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.ico': 'image/x-icon',
  '.map': 'application/json',
  '.wasm': 'application/wasm',
};

function send(res, status, body, headers = {}) {
  const buf = Buffer.isBuffer(body) ? body : Buffer.from(String(body));
  res.writeHead(status, { 'Content-Length': buf.length, ...headers });
  res.end(res.req.method === 'HEAD' ? undefined : buf);
}
const sendJson = (res, obj, status = 200) =>
  send(res, status, JSON.stringify(obj), { 'Content-Type': 'application/json; charset=utf-8' });

/* ------------------------------------------------------------------ *
 * Static files
 * ------------------------------------------------------------------ */
async function serveStatic(req, res, urlPath) {
  let rel;
  try { rel = decodeURIComponent(urlPath); } catch { return send(res, 400, 'Invalid path'); }
  if (rel === '/' || rel === '') rel = '/index.html';
  const abs = path.resolve(PUBLIC_DIR, '.' + rel);
  const relative = path.relative(PUBLIC_DIR, abs);
  if (relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative)) {
    return send(res, 403, 'Forbidden');
  }
  let st;
  try { st = await fsp.stat(abs); } catch { return send(res, 404, 'Not found: ' + rel); }
  if (!st.isFile()) return send(res, 404, 'Not found');
  const ext = path.extname(abs).toLowerCase();
  const tag = `W/"${st.size.toString(16)}-${Math.trunc(st.mtimeMs).toString(16)}"`;
  const headers = {
    'Content-Type': MIME[ext] || 'application/octet-stream',
    'Cache-Control': 'no-cache',
    ETag: tag,
    'Accept-Ranges': 'bytes',
  };
  const known = req.headers['if-none-match']?.split(',').map((value) => value.trim().replace(/^W\//, ''));
  if (known?.some((value) => value === '*' || value === tag.slice(2))) {
    res.writeHead(304, headers);
    return res.end();
  }
  const range = req.method === 'GET' && !req.headers['if-range']
    ? /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '') : null;
  if (range && (range[1] || range[2])) {
    const suffix = !range[1];
    const start = suffix ? Math.max(0, st.size - Number(range[2])) : Number(range[1]);
    const end = suffix || !range[2] ? st.size - 1 : Math.min(Number(range[2]), st.size - 1);
    if (start > end || start >= st.size) {
      return send(res, 416, 'Range not satisfiable', { ...headers, 'Content-Range': `bytes */${st.size}` });
    }
    res.writeHead(206, { ...headers, 'Content-Range': `bytes ${start}-${end}/${st.size}`, 'Content-Length': end - start + 1 });
    return pipeline(fs.createReadStream(abs, { start, end }), res);
  }
  res.writeHead(200, { ...headers, 'Content-Length': st.size });
  if (req.method === 'HEAD') return res.end();
  return pipeline(fs.createReadStream(abs), res);
}

/* ------------------------------------------------------------------ *
 * Server
 * ------------------------------------------------------------------ */
const server = http.createServer(async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'Method not allowed', { Allow: 'GET, HEAD' });
  try {
    const url = new URL(req.url, 'http://localhost');
    // The desktop launcher polls this to know when the UI is reachable.
    if (url.pathname === '/api/health') {
      return sendJson(res, { ok: true, version: 1, pid: process.pid });
    }
    if (url.pathname.startsWith('/api/')) {
      return sendJson(res, { error: '这个服务只托管界面：文件都在你自己的机器上由浏览器读写。' }, 404);
    }
    return await serveStatic(req, res, url.pathname);
  } catch (err) {
    if (res.destroyed) return;
    if (!res.headersSent) sendJson(res, { error: '请求失败' }, 500);
    else res.end();
  }
});

server.on('error', (err) => {
  if (err.code === 'EADDRINUSE') {
    console.error(`端口 ${PORT} 已被占用，请换一个端口，例如：node server.mjs --port 8788`);
  } else {
    console.error('[server error]', err);
  }
  process.exit(1);
});

server.listen(PORT, HOST, () => {
  const displayHost = HOST.includes(':') ? `[${HOST}]` : HOST;
  const url = `http://${displayHost}:${server.address().port}/`;
  console.log(`WhiteSoft 已启动  →  ${url}`);
  console.log(`界面目录:   ${PUBLIC_DIR}`);
  console.log('文件读写由浏览器直接完成，服务端不保存任何白板。');
});

process.on('SIGINT', () => { console.log('\nshutting down'); server.close(() => process.exit(0)); });
process.on('SIGTERM', () => server.close(() => process.exit(0)));
process.on('uncaughtException', (err) => console.error('[uncaught]', err));
process.on('unhandledRejection', (err) => console.error('[unhandled rejection]', err));
