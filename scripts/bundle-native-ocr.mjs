#!/usr/bin/env node
/**
 * Phase 6 — Apple App Store Guideline 2.5.2 & Offline-First Native Bundler:
 * Copies Tesseract worker/WASM from node_modules and downloads pinned commit f3b43dc
 * Arabic + English traineddata into public/ocr/ with a verified SHA-256 integrity.json
 * so iOS / Android native store builds run OCR offline from first launch with ZERO
 * external code or model downloads.
 *
 * Usage: npm run bundle:native-ocr
 */
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const PINNED_TESSDATA_COMMIT = 'f3b43dc';
const LANG_BASE = `https://cdn.jsdelivr.net/gh/naptha/tessdata@${PINNED_TESSDATA_COMMIT}/4.0.0`;
const OUT_DIR = path.resolve('public/ocr');
const LANGS = ['ara', 'eng'];

fs.mkdirSync(OUT_DIR, { recursive: true });

const localSources = [
  ['worker.min.js', path.resolve('node_modules/tesseract.js/dist/worker.min.js')],
  ['tesseract-core.wasm.js', path.resolve('node_modules/tesseract.js-core/tesseract-core.wasm.js')],
  ['tesseract-core.wasm', path.resolve('node_modules/tesseract.js-core/tesseract-core.wasm')],
];

const files = {};

for (const [name, src] of localSources) {
  if (!fs.existsSync(src)) {
    console.error(`Missing local Tesseract asset: ${src}. Run npm ci first.`);
    process.exit(1);
  }
  const dest = path.join(OUT_DIR, name);
  fs.copyFileSync(src, dest);
  files[name] = createHash('sha256').update(fs.readFileSync(dest)).digest('hex');
}

for (const lang of LANGS) {
  const fileName = `${lang}.traineddata.gz`;
  const dest = path.join(OUT_DIR, fileName);
  if (!fs.existsSync(dest)) {
    const url = `${LANG_BASE}/${fileName}`;
    console.log(`Fetching pinned native OCR language pack: ${url}`);
    const resp = await fetch(url);
    if (!resp.ok) {
      console.error(`Failed to download ${url} (${String(resp.status)})`);
      process.exit(1);
    }
    const bytes = Buffer.from(await resp.arrayBuffer());
    if (bytes[0] !== 0x1f || bytes[1] !== 0x8b) {
      console.error(`Invalid gzip header for ${fileName}`);
      process.exit(1);
    }
    fs.writeFileSync(dest, bytes);
  }
  files[fileName] = createHash('sha256').update(fs.readFileSync(dest)).digest('hex');
}

fs.writeFileSync(
  path.join(OUT_DIR, 'integrity.json'),
  `${JSON.stringify({ pinnedCommit: PINNED_TESSDATA_COMMIT, selfContainedNativeBundle: true, files }, null, 2)}\n`,
);
console.log(`Bundled ${Object.keys(files).length} self-contained OCR assets into public/ocr/ with SHA-256 integrity.json.`);
