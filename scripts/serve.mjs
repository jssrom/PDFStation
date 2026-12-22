#!/usr/bin/env node
/**
 * Serves the built site (dist/) on your own computer or server, with the security headers that a
 * page alone cannot set. No dependencies. Usage: node scripts/serve.mjs [folder], PORT and HOST
 * from the environment. Put it behind something that adds HTTPS: browsers only allow installing the
 * app and working offline over HTTPS or on localhost.
 */
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { gzipSync } from 'node:zlib';

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.wasm': 'application/wasm', '.woff2': 'font/woff2', '.ttf': 'font/ttf',
  '.txt': 'text/plain; charset=utf-8', '.xml': 'application/xml; charset=utf-8',
};
const PACKED = new Set(['.html', '.js', '.mjs', '.css', '.json', '.webmanifest', '.svg', '.txt', '.xml', '.wasm', '.ttf']);

/** The page carries its own policy; the server sends the same one and adds what only a server can. */
async function readPolicy(root) {
  const html = await readFile(path.join(root, 'index.html'), 'utf8');
  const policy = /http-equiv="Content-Security-Policy" content="([^"]+)"/.exec(html)?.[1];
  return `${policy ?? "default-src 'self'"}; frame-ancestors 'none'`;
}

export async function startServer({ root, port = 8080, host = '0.0.0.0' }) {
  const folder = path.resolve(root);
  const headers = {
    'Content-Security-Policy': await readPolicy(folder),
    'Cross-Origin-Opener-Policy': 'same-origin',
    'Permissions-Policy': 'camera=(self), geolocation=(), microphone=(), payment=(), usb=()',
    'Referrer-Policy': 'no-referrer',
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
  };
  const packed = new Map();

  const server = createServer((req, res) => {
    void (async () => {
      if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405, { ...headers, Allow: 'GET, HEAD' }).end(); return; }
      let name;
      try { name = decodeURIComponent(new URL(req.url ?? '/', 'http://site').pathname); } catch { res.writeHead(400, headers).end(); return; }
      let file = path.join(folder, path.normalize(name));
      if (name.includes('\0') || (file !== folder && !file.startsWith(folder + path.sep))) { res.writeHead(404, headers).end('Not found'); return; }
      let info = await stat(file).catch(() => null);
      if (info?.isDirectory() === true) { file = path.join(file, 'index.html'); info = await stat(file).catch(() => null); }
      if (info === null) { res.writeHead(404, { ...headers, 'Content-Type': 'text/plain' }).end('Not found'); return; }

      const kind = path.extname(file);
      const etag = `"${createHash('sha1').update(`${file}:${info.size}:${info.mtimeMs}`).digest('hex').slice(0, 16)}"`;
      const own = {
        ...headers,
        'Content-Type': TYPES[kind] ?? 'application/octet-stream',
        // File names in assets/ change with their content; everything else is asked for again.
        'Cache-Control': name.includes('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache',
        ETag: etag,
        Vary: 'Accept-Encoding',
      };
      if (req.headers['if-none-match'] === etag) { res.writeHead(304, own).end(); return; }
      if (PACKED.has(kind) && String(req.headers['accept-encoding'] ?? '').includes('gzip')) {
        let small = packed.get(etag);
        if (small === undefined) { small = gzipSync(await readFile(file)); packed.set(etag, small); }
        res.writeHead(200, { ...own, 'Content-Encoding': 'gzip', 'Content-Length': small.length });
        res.end(req.method === 'HEAD' ? undefined : small);
        return;
      }
      res.writeHead(200, { ...own, 'Content-Length': info.size });
      if (req.method === 'HEAD') res.end(); else createReadStream(file).pipe(res);
    })().catch(() => { if (!res.headersSent) res.writeHead(500, headers); res.end(); });
  });
  await new Promise((resolve) => { server.listen(port, host, resolve); });
  return server;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const port = Number(process.env.PORT ?? 8080);
  await startServer({ root: process.argv[2] ?? 'dist', port, ...(process.env.HOST !== undefined ? { host: process.env.HOST } : {}) });
  console.log(`PDF Station is ready on port ${port}.`);
}
