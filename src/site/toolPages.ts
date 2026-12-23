import { TOOL_JOB_GROUPS, TOOL_REGISTRY, getToolEntry, type ToolRegistryEntry } from '../core/registry/toolRegistry';
import { HONEST_TOOL_LIMITS } from '../core/utils/toolLimitsAndRecovery';
import { TOOL_MICRO_GUIDES } from '../core/utils/toolMicroGuides';
import { button, escapeHtml, pageHref, questions, renderPage, type PageLocale, type SiteFile, type SiteInfo } from './layout';
import { toolPicture } from './pictures';

/** Tools that get a page: everything a person can open, also those that are a tab of another tool. */
export function pageTools(): readonly ToolRegistryEntry[] {
  return TOOL_REGISTRY.filter((t) => t.desktopOnly !== true);
}
export const toolPath = (id: string): string => `tools/${id}/`;
export const nameOf = (t: ToolRegistryEntry, isAr: boolean): string => (isAr ? t.nameAr : t.nameEn);
const purposeOf = (t: ToolRegistryEntry, isAr: boolean): string => (isAr ? t.purposeAr : t.purposeEn);
/** A tab of another tool shares the drawing of that tool. */
export const pictureOf = (t: ToolRegistryEntry): string => t.foldedInto ?? t.id;

const READS_SCANS: ReadonlySet<string> = new Set(['offline-ocr', 'photo-to-text']);

export function toolCards(site: SiteInfo, locale: PageLocale, tools: readonly ToolRegistryEntry[]): string {
  const isAr = locale === 'ar';
  return `<ul class="cards">\n${tools.map((t) => `<li><a href="${pageHref(site, locale, toolPath(t.id))}"><b>${escapeHtml(nameOf(t, isAr))}</b><small>${escapeHtml(purposeOf(t, isAr))}</small></a></li>`).join('\n')}\n</ul>`;
}

function stepsFor(tool: ToolRegistryEntry, isAr: boolean): readonly string[] {
  const guide = TOOL_MICRO_GUIDES[tool.id];
  const makes = tool.isGenerator === true || tool.hideDropzone === true;
  const first = makes
    ? (isAr ? 'افتح الأداة. لا تحتاج إلى حساب.' : 'Open the tool. You don’t need an account.')
    : tool.isMultiDoc === true
      ? (isAr ? 'افتح الأداة واختر ملفاتك. تبقى على جهازك.' : 'Open the tool and choose your files. They stay on your device.')
      : (isAr ? 'افتح الأداة واختر ملفك. يبقى على جهازك.' : 'Open the tool and choose your file. It stays on your device.');
  const last = tool.isReadOnly === true
    ? (isAr ? 'اقرأ النتيجة على الشاشة مباشرة.' : 'Read the result right on the screen.')
    : (isAr ? 'اضغط الزر واحفظ الملف الجديد. ملفك الأصلي لا يتغير.' : 'Press the button and save the new file. Your own file does not change.');
  return [first, isAr ? guide.ar : guide.en, last];
}

export function renderToolPage(site: SiteInfo, locale: PageLocale, tool: ToolRegistryEntry): SiteFile {
  const isAr = locale === 'ar';
  const name = nameOf(tool, isAr);
  const purpose = purposeOf(tool, isAr);
  const limit = HONEST_TOOL_LIMITS[tool.id];
  const parent = tool.foldedInto === undefined ? null : getToolEntry(tool.foldedInto);
  const near = pageTools().filter((t) => t.id !== tool.id && (t.foldedInto === (tool.foldedInto ?? tool.id) || (t.group === tool.group && t.foldedInto === undefined))).slice(0, 8);
  const group = TOOL_JOB_GROUPS.find((g) => g.id === tool.group);

  const faq = questions([
    [
      isAr ? 'هل تُرفع ملفاتي إلى الإنترنت؟' : 'Are my files uploaded?',
      READS_SCANS.has(tool.id)
        ? (isAr ? 'لا. تُقرأ الصفحات على جهازك. تُنزَّل ملفات اللغة مرة واحدة فقط، وبعد موافقتك.' : 'No. The pages are read on your device. Only the language files are downloaded, once, and after you allow it.')
        : (isAr ? 'لا. يعمل كل شيء داخل متصفحك على جهازك، ولا يوجد خادم يستقبل الملفات. يمكنك قطع الإنترنت بعد فتح الأداة والاستمرار في استخدامها.' : 'No. Everything happens in your browser, on your device, and there is no server that takes files. You can switch off your internet connection after opening the tool and keep using it.'),
    ],
    [
      isAr ? 'هل هي مجانية فعلاً؟' : 'Is it really free?',
      isAr ? 'نعم. لا حساب، ولا حد لعدد الملفات، ولا علامة مائية. الشفرة مفتوحة المصدر.' : 'Yes. There is no account, no limit on the number of files, and no watermark. The code is open source.',
    ],
    [
      isAr ? 'هل تعمل على الهاتف؟' : 'Does it work on a phone?',
      isAr ? 'نعم، على آيفون وأندرويد وعلى الحاسوب. وبعد أول زيارة تعمل دون إنترنت أيضاً.' : 'Yes, on iPhone, Android and computers. After the first visit it also works without internet.',
    ],
    ...(limit === undefined ? [] : [[isAr ? 'ما الذي يجب أن أعرفه قبل البدء؟' : 'What should I know before I start?', isAr ? limit.ar : limit.en] as const]),
  ], isAr);

  const picture = toolPicture(pictureOf(tool), isAr);
  return renderPage(site, locale, {
    title: isAr ? `${name}: مجاناً ودون رفع ملفك | محطة PDF` : `${name}: free, without uploading your file | PDF Station`,
    description: isAr ? `${purpose} مجاناً، على جهازك، ودون رفع أي ملف.` : `${purpose} Free, on your device, and nothing is uploaded.`,
    path: toolPath(tool.id),
    picture: pictureOf(tool),
    crumbs: parent === null ? [{ name, path: toolPath(tool.id) }] : [{ name: nameOf(parent, isAr), path: toolPath(parent.id) }, { name, path: toolPath(tool.id) }],
    body: `<h1>${escapeHtml(name)}</h1>
<p class="lead">${escapeHtml(purpose)}</p>
${button(site, locale, isAr ? 'افتح الأداة' : 'Open the tool', tool.id)}
${picture === null ? '' : `<div class="picture">${picture}</div>`}
<h2>${isAr ? 'كيف تستخدمها' : 'How to use it'}</h2>
<ol>
${stepsFor(tool, isAr).map((s) => `<li>${escapeHtml(s)}</li>`).join('\n')}
</ol>
${faq.html}
<h2>${isAr ? 'أدوات قريبة' : 'Related tools'}${group === undefined ? '' : `: ${escapeHtml(isAr ? group.titleAr : group.titleEn)}`}</h2>
${toolCards(site, locale, near)}`,
    jsonLd: [
      {
        '@context': 'https://schema.org', '@type': 'SoftwareApplication', name, description: purpose, url: `${site.origin}${pageHref(site, locale, toolPath(tool.id))}`,
        applicationCategory: 'UtilitiesApplication', operatingSystem: 'Web, Android, iOS, Windows, macOS, Linux', inLanguage: locale, isAccessibleForFree: true,
        offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' },
      },
      faq.jsonLd,
    ],
  });
}

/** The addresses of version 5.9 (/tools/merge/) lead to the Arabic pages, which they were first of all. */
export function renderOldToolPage(site: SiteInfo, tool: ToolRegistryEntry): SiteFile {
  const to = pageHref(site, 'ar', toolPath(tool.id));
  return {
    fileName: `${toolPath(tool.id)}index.html`,
    source: `<!doctype html>
<html lang="ar" dir="rtl">
<head>
<meta charset="utf-8" />
<title>${escapeHtml(tool.nameAr)} | محطة PDF</title>
<link rel="canonical" href="${escapeHtml(`${site.origin}${to}`)}" />
<meta http-equiv="refresh" content="0; url=${escapeHtml(to)}" />
</head>
<body><p><a href="${escapeHtml(to)}">${escapeHtml(tool.nameAr)}</a> · <a lang="en" href="${escapeHtml(pageHref(site, 'en', toolPath(tool.id)))}">${escapeHtml(tool.nameEn)}</a></p></body>
</html>
`,
  };
}
