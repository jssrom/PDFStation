#!/usr/bin/env node
/**
 * Suggestion #54: Synchronizes semver (X.Y.Z) and Android appVersionCode (X*10000+Y*100+Z)
 * across all 7 manifests/configs and release unit tests in one command.
 * Usage: node scripts/bump-version.mjs 5.5.0
 */
import fs from 'node:fs';
import path from 'node:path';

const target = process.argv[2]?.trim() ?? '';
const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(target);
if (!match) {
  console.error('Usage: node scripts/bump-version.mjs <major.minor.patch> (e.g. 5.5.0)');
  process.exit(1);
}

const versionCode = Number(match[1]) * 10000 + Number(match[2]) * 100 + Number(match[3]);

const jsonUpdates = [
  ['package.json', (o) => { o.version = target; }],
  ['package-lock.json', (o) => { o.version = target; o.packages[''].version = target; }],
  ['src-tauri/tauri.conf.json', (o) => { o.version = target; }],
  ['src-tauri/ios-shortcuts-intents.json', (o) => { o.version = target; }],
  ['store/app-store-metadata.json', (o) => { o.version = target; }],
  ['twa/twa-manifest.json', (o) => { o.appVersionName = target; o.appVersionCode = versionCode; }],
];

for (const [rel, mutator] of jsonUpdates) {
  const full = path.resolve(rel);
  const parsed = JSON.parse(fs.readFileSync(full, 'utf8'));
  mutator(parsed);
  fs.writeFileSync(full, `${JSON.stringify(parsed, null, 2)}\n`);
}

const regexUpdates = [
  ['src/core/utils/preferencesStore.ts', /export const CURRENT_WHATS_NEW_VERSION = '[^']+';/, `export const CURRENT_WHATS_NEW_VERSION = '${target}';`],
  ['README.md', /(^# .*?— v)\d+\.\d+\.\d+/, `$1${target}`],
  ['tests/unit/releases/v58Phase6StoreReadiness.test.ts', /(pkg|storeMeta)\.version\)\.toBe\('[^']+'\)/g, `$1.version).toBe('${target}')`],
  ['src-tauri/Cargo.toml', /version = "[^"]+"/, `version = "${target}"`],
  ['tests/unit/releases/v55Batch5ReleaseHardening.test.ts', /pkg\.version\)\.toBe\('[^']+'\)/, `pkg.version).toBe('${target}')`],
  ['tests/unit/releases/v4Stage8ReleaseAndMobile.test.ts', /toBe\('\d+\.\d+\.\d+'\)/g, `toBe('${target}')`],
  ['tests/unit/releases/v52Stage6PolishAndRelease.test.ts', /toBe\('\d+\.\d+\.\d+'\)/g, `toBe('${target}')`],
  ['tests/unit/releases/v52Stage6PolishAndRelease.test.ts', /toBe\(\d{5,}\)/g, `toBe(${String(versionCode)})`],
  ['tests/unit/releases/v5Stage6DesignerAndRelease.test.ts', /toBe\('\d+\.\d+\.\d+'\)/g, `toBe('${target}')`],
  ['tests/unit/releases/v6StageDVisualAndUx.test.ts', /CURRENT_WHATS_NEW_VERSION\)\.toBe\('[^']+'\)/, `CURRENT_WHATS_NEW_VERSION).toBe('${target}')`],
  ['tests/unit/releases/clipDraftStage7Final.test.ts', /intentsJson\.version\)\.toBe\('[^']+'\)/, `intentsJson.version).toBe('${target}')`],
];

for (const [rel, rx, repl] of regexUpdates) {
  const full = path.resolve(rel);
  const txt = fs.readFileSync(full, 'utf8');
  fs.writeFileSync(full, txt.replace(rx, repl));
}

console.log(`Synchronized PDF Station to v${target} (Android appVersionCode ${String(versionCode)}).`);
