/** Suggestion 9 (v5.9): a crawlable page per tool, plus sitemap.xml and robots.txt. */
import { describe, expect, it } from 'vitest';
import { buildLandingPageFiles, landingPageTools, renderToolLandingPage } from '@core/registry/toolLandingPages';
import { getToolEntry } from '@core/registry/toolRegistry';

const SITE = { origin: 'https://jssrom.github.io', base: '/PDFStation/' } as const;

describe('tool landing pages', () => {
  const files = buildLandingPageFiles(SITE, '2026-12-21');

  it('writes one page per tool, a sitemap listing them all and robots.txt pointing to it', () => {
    const pages = files.filter((f) => f.fileName.startsWith('tools/'));
    expect(pages).toHaveLength(landingPageTools().length);
    expect(pages.length).toBeGreaterThan(120);
    const sitemap = files.find((f) => f.fileName === 'sitemap.xml')?.source ?? '';
    expect(sitemap).toContain('<loc>https://jssrom.github.io/PDFStation/tools/merge/</loc>');
    expect(sitemap.match(/<url>/g)).toHaveLength(pages.length + 1);
    expect(files.find((f) => f.fileName === 'robots.txt')?.source).toContain('Sitemap: https://jssrom.github.io/PDFStation/sitemap.xml');
  });

  it('gives each page Arabic and English text, a canonical URL and a link that opens the tool', () => {
    const html = renderToolLandingPage(getToolEntry('merge'), SITE);
    expect(html).toContain('<html lang="ar" dir="rtl">');
    expect(html).toContain('<title>دمج ملفات PDF');
    expect(html).toContain('<link rel="canonical" href="https://jssrom.github.io/PDFStation/tools/merge/" />');
    expect(html).toContain('href="/PDFStation/?tool=merge"');
    expect(html).toContain('lang="en" dir="ltr"');
    expect(html).not.toMatch(/<script(?! type="application\/ld\+json")/);
  });
});
