import { TOOL_JOB_GROUPS, TOOL_REGISTRY, type ToolRegistryEntry } from './toolRegistry';

/**
 * Suggestion 9 (v5.9): one static, crawlable page per tool, plus sitemap.xml and robots.txt.
 *
 * The app is a single page, so search engines only ever saw the home page: an Arabic search such
 * as "دمج PDF بدون رفع" could not lead to the Merge tool. Each page has the tool's Arabic and
 * English name and purpose, a link that opens the tool (`?tool=<id>`) and links to related tools.
 * The pages are plain HTML with no script, written at build time into dist/tools/<id>/index.html.
 */

export interface LandingPageSite {
  /** e.g. https://jssrom.github.io */
  readonly origin: string;
  /** Vite base, e.g. /PDFStation/ */
  readonly base: string;
}

export interface LandingPageFile {
  readonly fileName: string;
  readonly source: string;
}

const escapeHtml = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function groupOf(tool: ToolRegistryEntry): { readonly ar: string; readonly en: string } {
  const g = TOOL_JOB_GROUPS.find((x) => x.id === tool.group);
  return { ar: g?.titleAr ?? '', en: g?.titleEn ?? '' };
}

/** Tools that get a page: everything a user can open, including tools folded into another as a tab. */
export function landingPageTools(): readonly ToolRegistryEntry[] {
  return TOOL_REGISTRY.filter((t) => t.desktopOnly !== true);
}

export function toolPagePath(id: string): string {
  return `tools/${id}/`;
}

const STYLE = `
:root{color-scheme:light dark;--bg:#10132b;--card:#181c3a;--text:#eef0ff;--muted:#b8bde0;--accent:#8b6cf5}
@media (prefers-color-scheme: light){:root{--bg:#f6f5ff;--card:#fff;--text:#16183a;--muted:#4b4f75;--accent:#6835df}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--text);font:17px/1.7 system-ui,"Segoe UI",Tahoma,sans-serif}
main{max-width:760px;margin:0 auto;padding:28px 20px 60px}
.crumb{color:var(--muted);font-size:.9rem}.crumb a{color:inherit}
h1{font-size:1.9rem;line-height:1.3;margin:.4rem 0}h2{font-size:1.2rem;margin-top:2rem}
.lead{font-size:1.1rem;color:var(--muted)}
.cta{display:inline-block;margin:1rem 0;padding:.8rem 1.4rem;border-radius:12px;background:var(--accent);color:#fff;font-weight:700;text-decoration:none}
.facts{list-style:none;padding:0;display:grid;gap:.5rem}.facts li{background:var(--card);padding:.7rem 1rem;border-radius:10px}
.en{margin-top:2.4rem;padding-top:1rem;border-top:1px solid color-mix(in srgb,var(--muted) 30%,transparent)}
.related{columns:2;padding-inline-start:1.1rem}.related a{color:var(--text)}
`.trim();

export function renderToolLandingPage(tool: ToolRegistryEntry, site: LandingPageSite): string {
  const group = groupOf(tool);
  const appUrl = `${site.base}?tool=${encodeURIComponent(tool.id)}`;
  const canonical = `${site.origin}${site.base}${toolPagePath(tool.id)}`;
  const title = `${tool.nameAr} — مجاناً ودون رفع الملفات | محطة PDF`;
  const description = `${tool.purposeAr} ${tool.purposeEn}`;
  const related = landingPageTools()
    .filter((t) => t.group === tool.group && t.id !== tool.id && t.foldedInto === undefined)
    .slice(0, 10);
  const jsonLd = JSON.stringify({
    '@context': 'https://schema.org',
    '@type': 'SoftwareApplication',
    name: `${tool.nameAr} | ${tool.nameEn}`,
    description,
    url: canonical,
    applicationCategory: 'UtilitiesApplication',
    operatingSystem: 'Web, Android, iOS, Windows, macOS',
    inLanguage: ['ar', 'en'],
    offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' },
  }).replace(/</g, '\\u003c');

  return `<!doctype html>
<html lang="ar" dir="rtl">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${escapeHtml(title)}</title>
<meta name="description" content="${escapeHtml(description)}" />
<link rel="canonical" href="${escapeHtml(canonical)}" />
<link rel="icon" href="${site.base}favicon.svg" type="image/svg+xml" />
<meta property="og:type" content="website" />
<meta property="og:title" content="${escapeHtml(`${tool.nameAr} | ${tool.nameEn}`)}" />
<meta property="og:description" content="${escapeHtml(description)}" />
<meta property="og:url" content="${escapeHtml(canonical)}" />
<meta property="og:image" content="${escapeHtml(`${site.origin}${site.base}og-preview.png`)}" />
<meta property="og:locale" content="ar_AR" />
<meta property="og:locale:alternate" content="en_US" />
<script type="application/ld+json">${jsonLd}</script>
<style>${STYLE}</style>
</head>
<body>
<main>
<p class="crumb"><a href="${site.base}">محطة PDF</a> › ${escapeHtml(group.ar)}</p>
<h1>${escapeHtml(tool.nameAr)}</h1>
<p class="lead">${escapeHtml(tool.purposeAr)}</p>
<a class="cta" href="${escapeHtml(appUrl)}">افتح الأداة الآن ←</a>
<ul class="facts">
<li>مجانية بالكامل، دون تسجيل.</li>
<li>ملفاتك لا تُرفع إلى أي خادم: كل المعالجة تتم على جهازك.</li>
<li>تعمل دون إنترنت بعد أول زيارة، على الهاتف والحاسوب.</li>
</ul>
<section class="en" lang="en" dir="ltr">
<h2>${escapeHtml(tool.nameEn)}</h2>
<p>${escapeHtml(tool.purposeEn)} Free, no sign-up, and your files never leave your device.</p>
<a class="cta" href="${escapeHtml(appUrl)}">Open the tool →</a>
</section>
${
  related.length > 0
    ? `<h2>أدوات قريبة · ${escapeHtml(group.en)}</h2>
<ul class="related">
${related.map((t) => `<li><a href="${site.base}${toolPagePath(t.id)}">${escapeHtml(t.nameAr)}</a></li>`).join('\n')}
</ul>`
    : ''
}
</main>
</body>
</html>
`;
}

export function renderSitemap(site: LandingPageSite, lastModified: string): string {
  const urls = [`${site.origin}${site.base}`, ...landingPageTools().map((t) => `${site.origin}${site.base}${toolPagePath(t.id)}`)];
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.map((u) => `  <url><loc>${escapeHtml(u)}</loc><lastmod>${lastModified}</lastmod></url>`).join('\n')}
</urlset>
`;
}

export function renderRobotsTxt(site: LandingPageSite): string {
  return `User-agent: *\nAllow: /\nSitemap: ${site.origin}${site.base}sitemap.xml\n`;
}

export function buildLandingPageFiles(site: LandingPageSite, lastModified: string): readonly LandingPageFile[] {
  return [
    ...landingPageTools().map((t) => ({ fileName: `${toolPagePath(t.id)}index.html`, source: renderToolLandingPage(t, site) })),
    { fileName: 'sitemap.xml', source: renderSitemap(site, lastModified) },
    { fileName: 'robots.txt', source: renderRobotsTxt(site) },
  ];
}
