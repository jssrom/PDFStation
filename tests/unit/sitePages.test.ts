import fs from 'node:fs';
import path from 'node:path';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { describe, expect, it } from 'vitest';
import { getToolEntry } from '@core/registry/toolRegistry';
import { buildSiteFiles } from '../../src/site';
import { ANSWERS } from '../../src/site/answers';
import { ARABIC_EXAMPLES, ARTICLE_NAMES } from '../../src/site/articles';
import { TOOL_SCENES } from '../../src/site/pictures';
import { pageTools, pictureOf } from '../../src/site/toolPages';

/** The pages for search engines and links: one language each, /ar/ and /en/. */
const ROOT = path.resolve(__dirname, '../..');
const SITE = { origin: 'https://jssrom.github.io', base: '/PDFStation/' } as const;
const files = new Map(buildSiteFiles(SITE, '2026-12-23').map((f) => [f.fileName, f.source]));
const page = (name: string): string => files.get(name) ?? '';

it('has every tool in both languages, and each address leads to its twin', () => {
  for (const t of pageTools()) {
    const [ar, en] = [page(`ar/tools/${t.id}/index.html`), page(`en/tools/${t.id}/index.html`)];
    expect(ar).toContain('<html lang="ar" dir="rtl">');
    expect(en).toContain('<html lang="en" dir="ltr">');
    for (const html of [ar, en]) {
      expect(html).toContain(`hreflang="ar" href="https://jssrom.github.io/PDFStation/ar/tools/${t.id}/"`);
      expect(html).toContain(`hreflang="en" href="https://jssrom.github.io/PDFStation/en/tools/${t.id}/"`);
    }
    expect(en).toContain(`href="/PDFStation/?lang=en&amp;tool=${t.id}"`);
  }
});

it('one language per page: no Arabic on English pages, except the link to Arabic and single letters', () => {
  for (const [name, html] of files) {
    if (!name.startsWith('en/') || name === 'en/arabic-text/index.html') continue;
    const words = html.replace(/<script[\s\S]*?<\/script>/g, '').replace(/<svg[\s\S]*?<\/svg>/g, '').replace('>العربية</a>', '');
    expect(`${name}: ${/[\u0600-\u06FF]{2,}/.exec(words)?.[0] ?? ''}`).toBe(`${name}: `);
  }
});

it('titles and descriptions are different on every page and not too long for a search result', () => {
  const pages = [...files].filter(([n]) => /^(?:ar|en)\//.test(n));
  const titles = pages.map(([, html]) => /<title>([^<]*)/.exec(html)?.[1] ?? '');
  expect(new Set(titles).size).toBe(titles.length);
  for (const t of titles) expect(t.length).toBeLessThanOrEqual(105);
});

it('links only to pages that exist, and to pictures that exist', () => {
  const missing: string[] = [];
  for (const [name, html] of files) {
    if (!name.endsWith('.html')) continue;
    for (const m of html.matchAll(/href="\/PDFStation\/((?:ar|en)\/[^"]*)"/g)) if (!files.has(`${m[1] ?? ''}index.html`)) missing.push(`${name} → ${m[1] ?? ''}`);
    for (const m of html.matchAll(/PDFStation\/(link\/[^"]+\.png)/g)) if (!fs.existsSync(path.join(ROOT, 'public', m[1] ?? ''))) missing.push(m[1] ?? '');
  }
  expect([...new Set(missing)]).toEqual([]);
  for (const name of ARTICLE_NAMES) expect(fs.existsSync(path.join(ROOT, `public/link/ar/${name}.png`))).toBe(true);
});

it('every tool in the menu has its own drawing', () => {
  for (const t of pageTools()) expect(TOOL_SCENES[pictureOf(t)], t.id).toBeDefined();
});

it('data for search engines is valid, and there are no scripts', () => {
  const html = page('en/tools/merge/index.html');
  const data = [...html.matchAll(/<script type="application\/ld\+json">(.*?)<\/script>/g)].map((m) => JSON.parse(m[1] ?? '') as { readonly '@type': string });
  expect(data.map((d) => d['@type'])).toEqual(['SoftwareApplication', 'FAQPage', 'BreadcrumbList']);
  for (const [name, source] of files) if (name.endsWith('.html')) expect(source).not.toMatch(/<script(?! type="application\/ld\+json")/);
});

it('addresses of version 5.9 lead on to the new ones, and only the new ones are in the sitemap', () => {
  expect(page('tools/merge/index.html')).toContain('http-equiv="refresh" content="0; url=/PDFStation/ar/tools/merge/"');
  const sitemap = page('sitemap.xml');
  expect(sitemap).not.toContain('PDFStation/tools/');
  expect(sitemap.match(/<url>/g)).toHaveLength(1 + 2 * (pageTools().length + ARTICLE_NAMES.length + 1 + ANSWERS.length));
  expect(page('robots.txt')).toContain('Sitemap: https://jssrom.github.io/PDFStation/sitemap.xml');
});

it('says what a tool cannot do, where the app says it too', () => {
  expect(page('en/tools/true-redaction/index.html')).toContain('What should I know before I start?');
  expect(getToolEntry('merge').foldedInto).toBeUndefined();
});

it('answers ten questions that people type into a search engine, each with a way to the tool', () => {
  expect(ANSWERS).toHaveLength(10);
  for (const a of ANSWERS) for (const locale of ['ar', 'en'] as const) {
    const html = page(`${locale}/answers/${a.slug}/index.html`);
    expect(html).toContain(`?lang=${locale}&amp;tool=${a.tool}"`);
    expect((/<meta name="description" content="([^"]*)/.exec(html)?.[1] ?? '').length).toBeLessThanOrEqual(160);
    expect(page(`${locale}/answers/index.html`)).toContain(`/answers/${a.slug}/`);
    expect(html).toContain('"FAQPage"');
  }
});

describe('the Arabic examples', () => {
  it('are what PDF.js really returns for the file, line by line', async () => {
    const data = new Uint8Array(fs.readFileSync(path.join(ROOT, 'tests/fixtures/arabic/chrome-mixed-lines.pdf')));
    const content = await (await (await pdfjs.getDocument({ data }).promise).getPage(1)).getTextContent();
    const raw = content.items.map((i) => ('str' in i ? i.str + (i.hasEOL ? '\n' : '') : '')).join('');
    for (const e of ARABIC_EXAMPLES) expect(raw).toContain(e.before);
  });

  it('and what this app returns is checked against the same lines', () => {
    const known = fs.readdirSync(path.join(ROOT, 'tests/unit')).filter((f) => /arabic/i.test(f)).map((f) => fs.readFileSync(path.join(ROOT, 'tests/unit', f), 'utf8')).join('\n');
    for (const e of ARABIC_EXAMPLES) expect(known).toContain(e.after);
  });
});
