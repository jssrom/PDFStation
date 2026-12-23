#!/usr/bin/env node
/**
 * Builds the site for the Android app into dist-android/site, where android/app/build.gradle.kts takes it from.
 * Everything is inside, also the files for reading text in Arabic and English scans, because the app cannot
 * reach the internet.
 *
 * Usage: npm run build:android
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, renameSync, rmSync, statSync } from 'node:fs';
import path from 'node:path';

const OUT = path.resolve('dist-android/site');
const OCR = path.resolve('public/ocr');
// The language files at the pinned commit f3b43dc. A changed file stops the build.
const LANGUAGE_FILES = JSON.parse(readFileSync(new URL('./ocr-languages.json', import.meta.url), 'utf8'));

const run = (file, args, env = {}) => execFileSync(process.execPath, [file, ...args], { stdio: 'inherit', env: { ...process.env, ...env } });

const hadOcr = existsSync(OCR);
try {
  run('scripts/bundle-native-ocr.mjs', []);
  for (const [name, expected] of Object.entries(LANGUAGE_FILES)) {
    const actual = createHash('sha256').update(readFileSync(path.join(OCR, name))).digest('hex');
    if (actual !== expected) throw new Error(`${name} is not the file we expect: ${actual}`);
  }
  run('node_modules/vite/bin/vite.js', ['build', '--outDir', OUT, '--emptyOutDir'], { PDFSTATION_TARGET: 'android' });
} finally {
  if (!hadOcr) rmSync(OCR, { recursive: true, force: true }); // the website downloads these only when they are needed
}

// Files that only the website uses.
for (const name of ['link', 'og-preview.png', 'manifest.webmanifest', 'sw-worker-csp.js', 'bundle-report.json', 'bundle-treemap.md', 'robots.txt']) {
  rmSync(path.join(OUT, name), { recursive: true, force: true });
}

let bytes = 0;
let count = 0;
for (const entry of readdirSync(OUT, { recursive: true, withFileTypes: true })) {
  if (!entry.isFile()) continue;
  const file = path.join(entry.parentPath, entry.name);
  // Android's build would unpack .gz files and drop the ending; SiteFiles.java adds the "_" back.
  if (entry.name.endsWith('.gz')) renameSync(file, `${file}_`);
  bytes += statSync(entry.name.endsWith('.gz') ? `${file}_` : file).size;
  count += 1;
}
const page = readFileSync(path.join(OUT, 'index.html'), 'utf8');
if (/registerSW|rel="manifest"/.test(page)) throw new Error('index.html still asks for the service worker');
console.log(`${String(count)} files, ${(bytes / 1_000_000).toFixed(1)} MB in dist-android/site`);
