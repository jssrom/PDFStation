import fs from 'node:fs';
import path from 'node:path';
import postcss from 'postcss';
import { describe, expect, it } from 'vitest';
import { ERRAND_RECIPES } from '@core/utils/uxPolishBatch1Utils';
import { loadThemePreference } from '@core/utils/preferencesStore';

const ROOT = path.resolve(__dirname, '../..');
const styles = ['base', 'components', 'utilities', 'studio'].map((f) => ({ file: f, css: postcss.parse(fs.readFileSync(path.join(ROOT, `src/ui/styles/${f}.css`), 'utf8')) }));

function sourceText(dir: string): string {
  return fs.readdirSync(dir, { withFileTypes: true }).map((e) => {
    const full = path.join(dir, e.name);
    return e.isDirectory() ? sourceText(full) : /\.(tsx?|html)$/.test(e.name) ? fs.readFileSync(full, 'utf8') : '';
  }).join('\n');
}

describe('styles stay small and even', () => {
  it('text comes in the six sizes of tokens.css, except the big words of the home page', () => {
    const odd: string[] = [];
    for (const { file, css } of styles) {
      css.walkDecls(/^font(-size)?$/, (d) => {
        const fixed = /(?:^|\s)(\d*\.?\d+)(px|rem)\b/.exec(d.value);
        if (fixed !== null && !d.value.includes('clamp') && Number(fixed[1]) * (fixed[2] === 'rem' ? 16 : 1) < 25) odd.push(`${file}: ${d.toString()}`);
      });
    }
    expect(odd).toEqual([]);
  });

  it('every class with a style is used somewhere', () => {
    const src = sourceText(path.join(ROOT, 'src')) + fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
    const used = (name: string): boolean => {
      const made = /^(.*--)[^-].*$/.exec(name);
      return src.includes(name) || (made?.[1] !== undefined && src.includes(`${made[1]}\${`));
    };
    const dead = new Set<string>();
    for (const { css } of styles) css.walkRules((r) => { for (const m of r.selector.matchAll(/\.([A-Za-z_][\w-]*)/g)) if (m[1] !== undefined && !used(m[1])) dead.add(m[1]); });
    expect([...dead]).toEqual([]);
  });
});

it('the first visit follows the light or dark setting of the device', () => {
  expect(loadThemePreference()).toBe('system');
});

it('ready-made jobs have names people would say themselves', () => {
  for (const r of ERRAND_RECIPES) {
    expect(`${r.titleEn} ${r.summaryEn} ${r.steps.map((s) => s.labelEn).join(' ')}`).not.toMatch(/cleanroom|metadata|flatten|grayscale|perspective|4-up|portal/i);
  }
});
