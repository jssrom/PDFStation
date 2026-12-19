#!/usr/bin/env node
/**
 * Suggestion #43: Enforces strict initial entry gzip budgets (< 300 KB),
 * guards against eager leaks of heavy WASM/PDF/OCR engines into index.html,
 * and generates a chunk treemap report (`dist/bundle-report.json` & `dist/bundle-treemap.md`).
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const DIST_DIR = path.resolve('dist');
const INDEX_HTML = path.join(DIST_DIR, 'index.html');
const ASSETS_DIR = path.join(DIST_DIR, 'assets');
const ENTRY_BUDGET_BYTES = 300 * 1024;
const FORBIDDEN_ENTRY_CHUNKS = ['engine-mupdf-wasm', 'engine-pdfjs', 'engine-ocr', 'mupdf'];

if (!fs.existsSync(INDEX_HTML)) {
  console.error('dist/index.html not found. Run `npm run build` first.');
  process.exit(1);
}

const html = fs.readFileSync(INDEX_HTML, 'utf8');
const refs = [...new Set([...html.matchAll(/(?:src|href)="(\/?assets\/[^"]+\.(?:js|css))"/g)].map((m) => m[1]))];

let entryGzipTotal = 0;
const entryAssets = [];

for (const ref of refs) {
  for (const forbidden of FORBIDDEN_ENTRY_CHUNKS) {
    if (ref.toLowerCase().includes(forbidden)) {
      console.error(`Heavy engine leaked into initial HTML load: ${ref}`);
      process.exit(1);
    }
  }
  const rel = ref.startsWith('/') ? ref.slice(1) : ref;
  const fullPath = path.join(DIST_DIR, rel);
  const raw = fs.readFileSync(fullPath);
  if (ref.endsWith('.js')) {
    const jsText = raw.toString('utf8');
    const staticImportRx = /(?:^|[;{}])\s*import\s*(?:[^("'`;\n]+?\bfrom\s*)?["'](\.\/[^"']+\.js)["']/g;
    for (const m of jsText.matchAll(staticImportRx)) {
      const dep = m[1];
      for (const forbidden of FORBIDDEN_ENTRY_CHUNKS) {
        if (dep.toLowerCase().includes(forbidden)) {
          console.error(`Entry JS (${ref}) statically imports heavy engine chunk: ${dep}`);
          console.error(`  Matched statement: ${m[0].slice(0, 140)}`);
          process.exit(1);
        }
      }
    }
  }
  const gz = zlib.gzipSync(raw).length;
  entryGzipTotal += gz;
  entryAssets.push({ ref, rawBytes: raw.length, gzipBytes: gz });
}

const allChunks = [];
if (fs.existsSync(ASSETS_DIR)) {
  for (const name of fs.readdirSync(ASSETS_DIR)) {
    const full = path.join(ASSETS_DIR, name);
    if (!fs.statSync(full).isFile()) continue;
    const raw = fs.readFileSync(full);
    const gz = zlib.gzipSync(raw).length;
    allChunks.push({ name, rawBytes: raw.length, gzipBytes: gz });
  }
}
allChunks.sort((a, b) => b.gzipBytes - a.gzipBytes);

const report = {
  generatedAt: new Date().toISOString(),
  entryBudgetBytes: ENTRY_BUDGET_BYTES,
  entryGzipBytes: entryGzipTotal,
  entryBudgetPassed: entryGzipTotal <= ENTRY_BUDGET_BYTES,
  entryAssets,
  allChunks,
};

fs.writeFileSync(path.join(DIST_DIR, 'bundle-report.json'), JSON.stringify(report, null, 2));

const mdLines = [
  '# PDF Station — Bundle Size & Chunk Treemap',
  '',
  `- **Initial Entry Load (gzip):** ${(entryGzipTotal / 1024).toFixed(2)} KB / ${(ENTRY_BUDGET_BYTES / 1024).toFixed(0)} KB budget`,
  `- **Lazy Engine Isolation:** PASS (0 heavy engine leaks in \`index.html\`)`,
  '',
  '| Asset | Raw KB | Gzip KB |',
  '| :--- | ---: | ---: |',
  ...allChunks.slice(0, 25).map((c) => `| \`${c.name}\` | ${(c.rawBytes / 1024).toFixed(1)} | ${(c.gzipBytes / 1024).toFixed(1)} |`),
];
fs.writeFileSync(path.join(DIST_DIR, 'bundle-treemap.md'), `${mdLines.join('\n')}\n`);

console.log(`Initial Critical Load (gzip): ${(entryGzipTotal / 1024).toFixed(2)} KB (${entryAssets.length} entry assets)`);
if (entryGzipTotal > ENTRY_BUDGET_BYTES) {
  console.error(`Entry budget exceeded: ${(entryGzipTotal / 1024).toFixed(2)} KB > 300 KB`);
  process.exit(1);
}
