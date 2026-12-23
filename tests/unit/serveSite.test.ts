import fs from 'node:fs';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterAll, beforeAll, expect, it } from 'vitest';

/** scripts/serve.mjs hands out the built site for people who host it themselves. */
let server: Server;
let site = '';
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pdfstation-site-'));

beforeAll(async () => {
  fs.mkdirSync(path.join(root, 'dist/assets'), { recursive: true });
  fs.mkdirSync(path.join(root, 'dist/tools/merge'), { recursive: true });
  fs.writeFileSync(path.join(root, 'secret.txt'), 'not for visitors');
  fs.writeFileSync(path.join(root, 'dist/index.html'), `<meta http-equiv="Content-Security-Policy" content="default-src 'self'; object-src 'none'" /><p>home</p>`);
  fs.writeFileSync(path.join(root, 'dist/tools/merge/index.html'), '<p>merge</p>');
  fs.writeFileSync(path.join(root, 'dist/assets/app-1a2b.js'), 'export const a = 1;');
  const script = pathToFileURL(path.resolve(__dirname, '../../scripts/serve.mjs')).href;
  const { startServer } = (await import(/* @vite-ignore */ script)) as { startServer: (o: { root: string; port: number; host: string }) => Promise<Server> };
  server = await startServer({ root: path.join(root, 'dist'), port: 0, host: '127.0.0.1' });
  site = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`;
});
afterAll(() => { server.close(); fs.rmSync(root, { recursive: true, force: true }); });

it('sends the policy of the page as a header, and refuses to be shown inside another site', async () => {
  const res = await fetch(`${site}/`);
  expect(await res.text()).toContain('home');
  expect(res.headers.get('content-security-policy')).toBe("default-src 'self'; object-src 'none'; frame-ancestors 'none'");
  expect(res.headers.get('x-content-type-options')).toBe('nosniff');
  expect(res.headers.get('cache-control')).toBe('no-cache');
});

it('finds the page of a tool, keeps versioned files for good, and answers 404 for the rest', async () => {
  expect(await (await fetch(`${site}/tools/merge/`)).text()).toContain('merge');
  const script = await fetch(`${site}/assets/app-1a2b.js`);
  expect(script.headers.get('content-type')).toContain('text/javascript');
  expect(script.headers.get('cache-control')).toContain('immutable');
  expect((await fetch(`${site}/nothing-here`)).status).toBe(404);
  expect((await fetch(`${site}/`, { method: 'POST' })).status).toBe(405);
});

it('never leaves its folder', async () => {
  for (const way of ['/%2e%2e/secret.txt', '/..%2fsecret.txt', '/assets/..%2f..%2fsecret.txt', '/%2e%2e%5csecret.txt', '/%00']) {
    const res = await fetch(site + way);
    expect(res.status).toBe(404);
    expect(await res.text()).not.toContain('visitors');
  }
});
