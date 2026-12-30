import { ANSWERS, renderAnswerList, renderAnswerPage } from './answers';
import { renderArabicPage, renderComparePage, renderStartPage, renderStudentsPage, renderTeachersPage } from './articles';
import { LOCALES, pageUrl, type SiteFile, type SiteInfo } from './layout';
import { pageTools, renderOldToolPage, renderToolPage, toolPath } from './toolPages';

export type { SiteFile, SiteInfo } from './layout';

/** Every address in both languages, so that search engines show each person the right one. */
function renderSitemap(site: SiteInfo, paths: readonly string[], lastModified: string): string {
  const entry = (path: string, locale: (typeof LOCALES)[number]): string => `  <url><loc>${pageUrl(site, locale, path)}</loc><lastmod>${lastModified}</lastmod>${LOCALES.map((l) => `<xhtml:link rel="alternate" hreflang="${l}" href="${pageUrl(site, l, path)}"/>`).join('')}</url>`;
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">
  <url><loc>${site.origin}${site.base}</loc><lastmod>${lastModified}</lastmod></url>
${paths.flatMap((p) => LOCALES.map((l) => entry(p, l))).join('\n')}
</urlset>
`;
}

/** All pages for search engines and links, written into dist/ at build time (see vite.config.ts). */
export function buildSiteFiles(site: SiteInfo, lastModified: string): readonly SiteFile[] {
  const tools = pageTools();
  const articles = [renderStartPage, renderTeachersPage, renderStudentsPage, renderArabicPage, renderComparePage, renderAnswerList];
  const pages = LOCALES.flatMap((locale) => [...articles.map((render) => render(site, locale)), ...ANSWERS.map((a) => renderAnswerPage(site, locale, a)), ...tools.map((t) => renderToolPage(site, locale, t))]);
  const paths = pages.filter((p) => p.fileName.startsWith('en/')).map((p) => p.fileName.slice(3).replace(/index\.html$/, ''));
  return [
    ...pages,
    ...tools.map((t) => renderOldToolPage(site, t)),
    { fileName: 'sitemap.xml', source: renderSitemap(site, paths, lastModified) },
    { fileName: 'robots.txt', source: `User-agent: *\nAllow: /\nSitemap: ${site.origin}${site.base}sitemap.xml\n` },
  ];
}

export { toolPath };
