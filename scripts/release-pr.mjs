#!/usr/bin/env node
/**
 * Suggestion 14 (v5.9): automatic version numbers and changelog.
 *
 * Reads the commits since the version in package.json was last changed and, if any of them is a
 * feature or a fix, works out the next version (feat → minor, fix/perf → patch, "!" or
 * "BREAKING CHANGE" → major), runs scripts/bump-version.mjs and adds a section to CHANGELOG.md.
 *
 *   node scripts/release-pr.mjs            # change the files, print the new version
 *   node scripts/release-pr.mjs --dry-run  # only print what would happen
 *
 * Writes `version=X.Y.Z` and `notes=<file>` to $GITHUB_OUTPUT when run in GitHub Actions.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const DRY = process.argv.includes('--dry-run');
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim();

const pkg = JSON.parse(fs.readFileSync('package.json', 'utf8'));
const current = pkg.version;
const [maj, min, pat] = current.split('.').map(Number);

// The commit that last changed the version line in package.json is where this version started.
const base = git('log', '-1', '--format=%H', '-G', '"version":', '--', 'package.json');
const range = base ? `${base}..HEAD` : 'HEAD';
const raw = git('log', range, '--no-merges', '--format=%s%x1f%b%x1e');
const commits = raw
  .split('\x1e')
  .map((c) => c.trim())
  .filter(Boolean)
  .map((c) => {
    const [subject = '', body = ''] = c.split('\x1f');
    const m = /^(\w+)(?:\(([^)]*)\))?(!)?:\s*(.+)$/.exec(subject);
    return {
      type: m ? m[1].toLowerCase() : 'other',
      scope: m?.[2] ?? '',
      breaking: Boolean(m?.[3]) || /BREAKING CHANGE/.test(body),
      text: m ? m[4] : subject,
    };
  })
  .filter((c) => !/^v?\d+\.\d+\.\d+$/.test(c.text) && !(c.type === 'chore' && c.scope === 'release'));

const features = commits.filter((c) => c.type === 'feat');
const fixes = commits.filter((c) => c.type === 'fix' || c.type === 'perf');
const breaking = commits.some((c) => c.breaking);

let next = null;
if (breaking) next = `${maj + 1}.0.0`;
else if (features.length > 0) next = `${maj}.${min + 1}.0`;
else if (fixes.length > 0) next = `${maj}.${min}.${pat + 1}`;

if (next === null) {
  console.log(`No feature or fix since ${current}; nothing to release.`);
  process.exit(0);
}

const date = new Date().toISOString().slice(0, 10);
const bullets = (list) => list.map((c) => `- ${c.text.charAt(0).toUpperCase()}${c.text.slice(1)}`).join('\n');
const sections = [
  breaking ? '### Breaking changes\n\n' + bullets(commits.filter((c) => c.breaking)) : '',
  features.length > 0 ? '### New\n\n' + bullets(features) : '',
  fixes.length > 0 ? '### Fixes\n\n' + bullets(fixes) : '',
].filter(Boolean);
const notes = `## [${next}] — ${date}\n\n${sections.join('\n\n')}\n`;

console.log(`Next version: ${current} → ${next}\n\n${notes}`);
if (DRY) process.exit(0);

execFileSync('node', ['scripts/bump-version.mjs', next], { stdio: 'inherit' });
const changelog = fs.readFileSync('CHANGELOG.md', 'utf8');
const header = '# Changelog\n';
const rest = changelog.startsWith(header) ? changelog.slice(header.length).replace(/^\n+/, '') : changelog;
fs.writeFileSync('CHANGELOG.md', `${header}\n${notes}\n---\n\n${rest}`);

const notesFile = path.join(os.tmpdir(), `release-notes-${next}.md`);
fs.writeFileSync(notesFile, notes);
if (process.env.GITHUB_OUTPUT) {
  fs.appendFileSync(process.env.GITHUB_OUTPUT, `version=${next}\nnotes=${notesFile}\n`);
}
