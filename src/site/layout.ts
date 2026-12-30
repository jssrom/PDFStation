/** The frame around every page for search engines: plain HTML without scripts, one language per page. */

export type PageLocale = 'ar' | 'en';

export interface SiteInfo {
  /** For example https://jssrom.github.io */
  readonly origin: string;
  /** The folder the app is served from, for example /PDFStation/ */
  readonly base: string;
}

export interface SiteFile {
  readonly fileName: string;
  readonly source: string;
}

export interface PageContent {
  readonly title: string;
  readonly description: string;
  /** Path after the language, for example tools/merge/ ("" for the start page of a language). */
  readonly path: string;
  /** Name of the picture for links, in public/link/<language>/ */
  readonly picture: string;
  readonly crumbs: readonly { readonly name: string; readonly path: string }[];
  readonly body: string;
  readonly jsonLd: readonly object[];
}

export const LOCALES: readonly PageLocale[] = ['ar', 'en'];

export const escapeHtml = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export const pageUrl = (site: SiteInfo, locale: PageLocale, path: string): string => `${site.origin}${site.base}${locale}/${path}`;
export const pageHref = (site: SiteInfo, locale: PageLocale, path: string): string => `${site.base}${locale}/${path}`;
export const appHref = (site: SiteInfo, locale: PageLocale, tool?: string): string =>
  `${site.base}?lang=${locale}${tool === undefined ? '' : `&tool=${encodeURIComponent(tool)}`}`;

const STYLE = `
:root{color-scheme:light dark;--bg:#10132b;--card:#181c3a;--soft:#1f2449;--text:#f2f3ff;--muted:#bcc2e6;--line:#30385d;--accent:#7c5cf0;--link:#c4b5fd}
@media (prefers-color-scheme:light){:root{--bg:#fff;--card:#f6f4ff;--soft:#efebff;--text:#191b39;--muted:#50567a;--line:#dedff0;--accent:#6835df;--link:#5828c9}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--text);font:17px/1.75 system-ui,"Segoe UI",Tahoma,sans-serif}
header,main,footer{max-width:820px;margin:0 auto;padding-inline:20px}
header{display:flex;align-items:center;justify-content:space-between;gap:16px;padding-block:16px}
.home{display:flex;align-items:center;gap:10px;color:var(--text);font-weight:750;font-size:20px;text-decoration:none}.home img{width:32px;height:32px}
a{color:var(--link)}.other{font-size:15px}
.crumb{color:var(--muted);font-size:15px;margin:0 0 4px}.crumb a{color:inherit}
h1{font-size:clamp(28px,5vw,40px);line-height:1.25;margin:.2em 0 .4em;letter-spacing:-.01em}h2{font-size:23px;line-height:1.35;margin:1.8em 0 .5em}h3{font-size:18px;margin:1.3em 0 .2em}
.lead{font-size:19px;color:var(--muted);margin:0 0 1em}
.cta{display:inline-block;margin:.2em 0 .4em;padding:13px 24px;border-radius:12px;background:var(--accent);color:#fff;font-weight:700;text-decoration:none}
.promise{color:var(--muted);font-size:15px;margin:0}
.picture{margin:22px 0;padding:22px;border-radius:18px;background:linear-gradient(120deg,#f3f0ff,#fff1ea);text-align:center}.picture svg{width:min(100%,520px);height:auto}
ol,ul{padding-inline-start:1.3em}li{margin:.35em 0}
.cards{list-style:none;padding:0;display:grid;grid-template-columns:repeat(auto-fill,minmax(230px,1fr));gap:10px}
.cards a{display:block;height:100%;padding:13px 16px;border:1px solid var(--line);border-radius:13px;background:var(--card);color:var(--text);text-decoration:none}.cards a:hover{border-color:var(--link)}
.cards small{display:block;color:var(--muted);line-height:1.5}
.note{padding:14px 18px;border-radius:13px;background:var(--soft)}
table{width:100%;border-collapse:collapse;font-size:16px}th,td{padding:10px 12px;border-bottom:1px solid var(--line);text-align:start;vertical-align:top}.wide{overflow-x:auto}
.pair{display:grid;gap:4px;margin:14px 0;padding:14px 18px;border:1px solid var(--line);border-radius:13px}.pair p{margin:0}.bad{color:#d9343f}.good{font-weight:650}
@media (prefers-color-scheme:dark){.bad{color:#ff929b}}
footer{margin-top:48px;padding-block:22px 40px;border-top:1px solid var(--line);color:var(--muted);font-size:15px}footer a{color:inherit;margin-inline-end:16px}
`.trim();

export function renderPage(site: SiteInfo, locale: PageLocale, page: PageContent): SiteFile {
  const isAr = locale === 'ar';
  const other: PageLocale = isAr ? 'en' : 'ar';
  const url = pageUrl(site, locale, page.path);
  const image = `${site.origin}${site.base}link/${locale}/${page.picture}.png`;
  const crumbs = [{ name: isAr ? 'محطة PDF' : 'PDF Station', path: '' }, ...page.crumbs];
  const breadcrumb = {
    '@context': 'https://schema.org', '@type': 'BreadcrumbList',
    itemListElement: crumbs.map((c, i) => ({ '@type': 'ListItem', position: i + 1, name: c.name, item: pageUrl(site, locale, c.path) })),
  };
  const data = [...page.jsonLd, ...(page.path === '' ? [] : [breadcrumb])]
    .map((d) => `<script type="application/ld+json">${JSON.stringify(d).replace(/</g, '\\u003c')}</script>`).join('\n');
  const footer: readonly (readonly [string, string])[] = isAr
    ? [['كل الأدوات', ''], ['للمعلمين', 'teachers/'], ['للطلاب', 'students/'], ['النص العربي', 'arabic-text/'], ['أسئلة وأجوبة', 'answers/'], ['مقارنة', 'compare/']]
    : [['All tools', ''], ['For teachers', 'teachers/'], ['For students', 'students/'], ['Arabic text', 'arabic-text/'], ['Answers', 'answers/'], ['Comparison', 'compare/']];
  return {
    fileName: `${locale}/${page.path}index.html`,
    source: `<!doctype html>
<html lang="${locale}" dir="${isAr ? 'rtl' : 'ltr'}">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${escapeHtml(page.title)}</title>
<meta name="description" content="${escapeHtml(page.description)}" />
<link rel="canonical" href="${escapeHtml(url)}" />
<link rel="alternate" hreflang="ar" href="${escapeHtml(pageUrl(site, 'ar', page.path))}" />
<link rel="alternate" hreflang="en" href="${escapeHtml(pageUrl(site, 'en', page.path))}" />
<link rel="alternate" hreflang="x-default" href="${escapeHtml(pageUrl(site, 'en', page.path))}" />
<link rel="icon" href="${site.base}favicon.svg" type="image/svg+xml" />
<meta property="og:type" content="website" />
<meta property="og:site_name" content="PDF Station" />
<meta property="og:title" content="${escapeHtml(page.title)}" />
<meta property="og:description" content="${escapeHtml(page.description)}" />
<meta property="og:url" content="${escapeHtml(url)}" />
<meta property="og:image" content="${escapeHtml(image)}" />
<meta property="og:image:width" content="1200" />
<meta property="og:image:height" content="630" />
<meta property="og:locale" content="${isAr ? 'ar_AR' : 'en_US'}" />
<meta property="og:locale:alternate" content="${isAr ? 'en_US' : 'ar_AR'}" />
<meta name="twitter:card" content="summary_large_image" />
${data}
<style>${STYLE}</style>
</head>
<body>
<header>
<a class="home" href="${appHref(site, locale)}"><img src="${site.base}favicon.svg" alt="" width="32" height="32" /><span>${isAr ? 'محطة PDF' : 'PDF Station'}</span></a>
<a class="other" lang="${other}" hreflang="${other}" href="${pageHref(site, other, page.path)}">${isAr ? 'English' : 'العربية'}</a>
</header>
<main>
${page.crumbs.length > 0 ? `<p class="crumb">${crumbs.slice(0, -1).map((c) => `<a href="${pageHref(site, locale, c.path)}">${escapeHtml(c.name)}</a>`).join(' › ')}</p>` : ''}
${page.body}
</main>
<footer>
${footer.map(([name, path]) => `<a href="${pageHref(site, locale, path)}">${name}</a>`).join('')}<a href="https://github.com/jssrom/PDFStation">GitHub</a>
</footer>
</body>
</html>
`,
  };
}

/** What every page repeats beside the button. */
export const promise = (isAr: boolean): string =>
  isAr ? 'بلا رفع للملفات، ولا تسجيل، ولا حدود، ولا علامة مائية.' : 'No upload, no sign-up, no limits, no watermark.';

export const button = (site: SiteInfo, locale: PageLocale, label: string, tool?: string): string =>
  `<a class="cta" href="${escapeHtml(appHref(site, locale, tool))}">${escapeHtml(label)} ${locale === 'ar' ? '←' : '→'}</a>\n<p class="promise">${promise(locale === 'ar')}</p>`;

export function questions(list: readonly (readonly [string, string])[], isAr: boolean): { readonly html: string; readonly jsonLd: object } {
  return {
    html: `<h2>${isAr ? 'أسئلة شائعة' : 'Questions'}</h2>\n${list.map(([q, a]) => `<h3>${escapeHtml(q)}</h3>\n<p>${escapeHtml(a)}</p>`).join('\n')}`,
    jsonLd: { '@context': 'https://schema.org', '@type': 'FAQPage', mainEntity: list.map(([q, a]) => ({ '@type': 'Question', name: q, acceptedAnswer: { '@type': 'Answer', text: a } })) },
  };
}
