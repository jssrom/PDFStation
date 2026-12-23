#!/usr/bin/env node
/**
 * Draws the pictures that chat apps and social networks show under a link: one per tool and
 * article, in Arabic and English, into public/link/. Run it after changing a tool's name or drawing:
 *   node scripts/link-pictures.mjs            (needs Playwright's Chromium, or Chrome with CHANNEL=chrome)
 * If ImageMagick is installed, the files are made smaller.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from '@playwright/test';
import { createServer } from 'vite';

const root = path.resolve(import.meta.dirname, '..');
const vite = await createServer({ root, configFile: false, logLevel: 'error', server: { middlewareMode: true }, appType: 'custom', optimizeDeps: { noDiscovery: true }, resolve: { alias: { '@core': path.join(root, 'src/core') } } });
const { pageTools, nameOf } = await vite.ssrLoadModule('/src/site/toolPages.ts');
const { ARTICLE_NAMES, articleCard } = await vite.ssrLoadModule('/src/site/articles.ts');
const { toolPicture } = await vite.ssrLoadModule('/src/site/pictures.ts');

const font = (file) => `data:font/woff2;base64,${fs.readFileSync(path.join(root, 'src/ui/styles/fonts', file)).toString('base64')}`;
const logo = `data:image/svg+xml;base64,${fs.readFileSync(path.join(root, 'public/favicon.svg')).toString('base64')}`;
const page = (title, line, scene, isAr) => `<!doctype html><html dir="${isAr ? 'rtl' : 'ltr'}" lang="${isAr ? 'ar' : 'en'}"><style>
@font-face{font-family:DM;src:url(${font('dm-sans-latin-wght-normal.woff2')});font-weight:100 1000}
@font-face{font-family:Alexandria;src:url(${font('alexandria-arabic-wght-normal.woff2')});font-weight:100 900}
*{box-sizing:border-box}body{margin:0;width:1200px;height:630px;padding:56px 72px;background:#f4f1ff;color:#191b39;font-family:DM,Alexandria,sans-serif;display:flex;flex-direction:column}
.brand{display:flex;align-items:center;gap:16px;font-size:34px;font-weight:750}.brand img{width:56px;height:56px}
.art{flex:1;display:grid;place-items:center}.art svg{width:860px;height:263px}
h1{margin:0;font-size:${title.length > 34 ? 50 : 60}px;line-height:1.25;font-weight:800;letter-spacing:${isAr ? 0 : '-.02em'}}p{margin:10px 0 0;font-size:31px;color:#50567a;font-weight:520}
</style><div class="brand"><img src="${logo}"><span>${isAr ? 'محطة PDF' : 'PDF Station'}</span></div><div class="art">${toolPicture(scene, isAr)}</div><h1>${title}</h1><p>${line}</p></html>`;

const browser = await chromium.launch(process.env.CHANNEL !== undefined ? { channel: process.env.CHANNEL } : {});
const tab = await browser.newPage({ viewport: { width: 1200, height: 630 } });
const escape = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
let count = 0;
for (const locale of ['ar', 'en']) {
  const isAr = locale === 'ar';
  const folder = path.join(root, 'public/link', locale);
  fs.rmSync(folder, { recursive: true, force: true });
  fs.mkdirSync(folder, { recursive: true });
  const cards = [
    ...ARTICLE_NAMES.map((name) => ({ name, ...articleCard(name, isAr) })),
    ...pageTools().filter((t) => t.foldedInto === undefined).map((t) => ({ name: t.id, title: nameOf(t, isAr), line: isAr ? 'مجاناً، على جهازك، ودون رفع ملفك' : 'Free, on your device, nothing is uploaded', scene: t.id })),
  ];
  for (const card of cards) {
    await tab.setContent(page(escape(card.title), escape(card.line), card.scene, isAr));
    await tab.evaluate(() => document.fonts.ready.then(() => undefined));
    const file = path.join(folder, `${card.name}.png`);
    await tab.screenshot({ path: file });
    try { execFileSync('convert', [file, '+dither', '-colors', '160', '-define', 'png:compression-level=9', `PNG8:${file}`]); } catch { /* larger files work too */ }
    count += 1;
  }
}
await browser.close();
await vite.close();
console.log(`${count} pictures in public/link/`);
