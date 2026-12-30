import { TOOL_JOB_GROUPS, getToolEntry, isForSpecialists } from '../core/registry/toolRegistry';
import type { ActiveWorkspaceTool } from '../core/types.unified';
import { button, escapeHtml, pageHref, promise, questions, renderPage, type PageLocale, type SiteFile, type SiteInfo } from './layout';
import { toolPicture } from './pictures';
import { nameOf, pageTools, toolCards, toolPath } from './toolPages';

type Render = (site: SiteInfo, locale: PageLocale) => SiteFile;
const tools = (ids: readonly ActiveWorkspaceTool[]) => ids.map(getToolEntry);
const picture = (id: string, isAr: boolean): string => `<div class="picture">${toolPicture(id, isAr) ?? ''}</div>`;

export const renderStartPage: Render = (site, locale) => {
  const isAr = locale === 'ar';
  const menu = pageTools().filter((t) => t.foldedInto === undefined);
  return renderPage(site, locale, {
    title: isAr ? 'محطة PDF: أدوات PDF مجانية تعمل على جهازك دون رفع الملفات' : 'PDF Station: free PDF tools that work on your device, without uploads',
    description: isAr
      ? 'ادمج واضغط ووقّع وحوّل ملفات PDF على جهازك. بلا رفع ولا تسجيل ولا علامة مائية، مع دعم حقيقي للعربية.'
      : 'Merge, compress, sign and convert PDFs on your own device. No upload, no sign-up, no watermark, and Arabic that comes out right.',
    path: '', picture: 'home', crumbs: [],
    body: `<h1>${isAr ? 'أدوات PDF تعمل على جهازك' : 'PDF tools that work on your device'}</h1>
<p class="lead">${isAr ? 'ملفاتك لا تغادر هاتفك أو حاسوبك. افتح الصفحة، اختر ملفك، واحفظ النتيجة.' : 'Your files never leave your phone or computer. Open the page, choose a file, save the result.'}</p>
${button(site, locale, isAr ? 'افتح محطة PDF' : 'Open PDF Station')}
<h2>${isAr ? 'قبل أن ترسل ملفاً فيه مربعات سوداء' : 'Before you send a file with black boxes'}</h2>
<p>${isAr ? 'كثيراً ما يبقى الاسم أو الرقم تحت المربع ويمكن نسخه.' : 'The name or number is often still there under the box and can be copied.'} <a href="${pageHref(site, locale, toolPath('check-redaction'))}">${isAr ? 'فحص الطمس يكشفه ويحذفه نهائياً.' : 'Check Redaction finds it and removes it for good.'}</a></p>
${picture('check-redaction', isAr)}
${TOOL_JOB_GROUPS.map((g) => {
    const list = menu.filter((t) => t.group === g.id && !isForSpecialists(t.id));
    return list.length === 0 ? '' : `<h2>${escapeHtml(isAr ? g.titleAr : g.titleEn)}</h2>\n${toolCards(site, locale, list)}`;
  }).join('\n')}
<h2>${isAr ? 'أدوات أخرى للمتخصصين' : 'More tools for specialists'}</h2>
${toolCards(site, locale, menu.filter((t) => isForSpecialists(t.id)))}`,
    jsonLd: [{ '@context': 'https://schema.org', '@type': 'WebSite', name: 'PDF Station', alternateName: 'محطة PDF', url: `${site.origin}${site.base}`, inLanguage: ['ar', 'en'] }],
  });
};

export const renderTeachersPage: Render = (site, locale) => {
  const isAr = locale === 'ar';
  return renderPage(site, locale, {
    title: isAr ? 'أدوات PDF للمعلمين: اختبارات وتصحيح وأوراق تظليل | محطة PDF' : 'PDF tools for teachers: exams, marking and bubble sheets | PDF Station',
    description: isAr ? 'أعدّ نماذج اختبار، وصحّح باللمس، واقرأ أوراق التظليل، وافصل أوراق الطلاب. أسماء طلابك ودرجاتهم تبقى على جهازك.' : 'Make exam versions, mark by tapping, read bubble sheets and split scanned papers. Student names and marks stay on your device.',
    path: 'teachers/', picture: 'teachers', crumbs: [{ name: isAr ? 'للمعلمين' : 'For teachers', path: 'teachers/' }],
    body: `<h1>${isAr ? 'للمعلمين' : 'For teachers'}</h1>
<p class="lead">${isAr ? 'من ورقة الاختبار إلى كشف الدرجات، وأسماء طلابك لا تغادر جهازك.' : 'From the exam paper to the list of marks, and your students’ names never leave your device.'}</p>
<h2>${isAr ? 'قبل الاختبار' : 'Before the exam'}</h2>
${toolCards(site, locale, tools(['exam-builder', 'bubble-answer-sheet', 'class-list-personalize', 'exam-room-labels']))}
<h2>${isAr ? 'بعد جمع الأوراق' : 'When the papers are in'}</h2>
<ol>
<li>${isAr ? 'امسح كل الأوراق في ملف واحد، ثم افصلها إلى ملف لكل طالب.' : 'Scan all papers into one file, then split it into a file for each student.'}</li>
<li>${isAr ? 'أخفِ الأسماء إن أردت تصحيحاً بلا أسماء، ثم أعد لكل طالب ملاحظاته وحده.' : 'Hide the names if you want to mark without them, then give each student their own feedback.'}</li>
<li>${isAr ? 'صحّح باللمس، أو دع الأداة تقرأ أوراق التظليل. راجع ما تشك فيه بنفسك.' : 'Mark by tapping, or let the tool read the bubble sheets. It shows you the doubtful ones to check yourself.'}</li>
<li>${isAr ? 'اصنع تقرير الدرجات من جدولك.' : 'Make the report of marks from your table.'}</li>
</ol>
${toolCards(site, locale, tools(['split-submissions', 'anonymous-marking', 'tap-to-grade', 'grade-report-pdf']))}
<h2>${isAr ? 'كل أسبوع' : 'Every week'}</h2>
${toolCards(site, locale, tools(['ministry-plan-template', 'practice-paper', 'signin-sheet-generator', 'nup-handout']))}
<h2>${isAr ? 'لماذا يهم أن تبقى الملفات على جهازك؟' : 'Why it matters that files stay with you'}</h2>
<p>${isAr ? 'أوراق الطلاب فيها أسماء ودرجات. حين لا تُرفع الملفات، لا يوجد من تسأله عن مكان حفظها أو موعد حذفها. ومع ذلك، اتبع قواعد مدرستك في حفظ بيانات الطلاب.' : 'Student papers hold names and marks. When nothing is uploaded, there is nobody to ask where it is stored or when it is deleted. Your school’s own rules for student data still apply.'}</p>
${button(site, locale, isAr ? 'افتح محطة PDF' : 'Open PDF Station')}`,
    jsonLd: [],
  });
};

export const renderStudentsPage: Render = (site, locale) => {
  const isAr = locale === 'ar';
  const faq = questions([
    [isAr ? 'النظام يرفض ملفي لأنه كبير. ماذا أفعل؟' : 'The portal refuses my file because it is too big. What now?', isAr ? 'اكتب الحد المطلوب في البحث، مثل «أقل من 2 ميجا»، وستفتح أداة الضغط بهذا الحجم مباشرة. تأكد من الحد المكتوب في صفحة التسليم في جامعتك.' : 'Type the limit into the search, for example “under 2 MB”, and the compress tool opens with that size filled in. Look up the limit on your university’s submission page.'],
    [isAr ? 'النص العربي يخرج مقلوباً حين أنسخه. هل يمكن إصلاحه؟' : 'Arabic text comes out backwards when I copy it. Can that be fixed?', isAr ? 'نعم في أغلب الملفات. أداة إصلاح النص العربي تعيد الترتيب والحروف، ويمكنك حفظ النص أو ملف Word.' : 'Yes, for most files. “Fix Broken Arabic Text” puts letters and words back in order, and you can save the text or a Word file.'],
    [isAr ? 'هل لمحطة PDF علاقة بجامعتي؟' : 'Is PDF Station connected to my university?', isAr ? 'لا. هي مشروع مستقل ومفتوح المصدر. المتطلبات الرسمية للتنسيق والتسليم هي ما تنشره جامعتك.' : 'No. It is an independent open-source project. The official rules for format and submission are the ones your university publishes.'],
  ], isAr);
  return renderPage(site, locale, {
    title: isAr ? 'أدوات PDF لطلاب الجامعات في عُمان: تسليم ورسائل ومذاكرة | محطة PDF' : 'PDF tools for university students in Oman: submissions, theses and study | PDF Station',
    description: isAr ? 'صغّر الملف لنظام التسليم، وجهّز رسالتك بترقيم وفهرس، وانسخ النص العربي سليماً، واطبع الشرائح بحبر أقل. مجاناً وعلى جهازك.' : 'Shrink a file for the submission portal, number and bookmark your thesis, copy Arabic text correctly and print slides with less ink. Free, on your device.',
    path: 'students/', picture: 'students', crumbs: [{ name: isAr ? 'للطلاب' : 'For students', path: 'students/' }],
    body: `<h1>${isAr ? 'لطلاب الجامعات في عُمان وكل مكان' : 'For university students in Oman and everywhere'}</h1>
<p class="lead">${isAr ? 'سواء كنت في جامعة السلطان قابوس أو جامعة التقنية والعلوم التطبيقية أو أي جامعة أخرى: هذه الأدوات للأيام التي تسبق التسليم.' : 'Whether you study at Sultan Qaboos University, the University of Technology and Applied Sciences or anywhere else: these tools are for the days before a deadline.'}</p>
<h2>${isAr ? 'يوم التسليم' : 'Submission day'}</h2>
${toolCards(site, locale, tools(['lms-submission-check', 'compress-target-size', 'merge', 'office-to-pdf']))}
<h2>${isAr ? 'الرسالة ومشروع التخرج' : 'Thesis and graduation project'}</h2>
${toolCards(site, locale, tools(['thesis-wizard', 'edit-bookmarks', 'bibtex-references', 'chapter-word-count']))}
<h2>${isAr ? 'المذاكرة' : 'Studying'}</h2>
${toolCards(site, locale, tools(['highlights-to-notes', 'cheat-sheet-builder', 'nup-handout', 'offline-ocr']))}
<h2>${isAr ? 'المراجع والنصوص العربية' : 'Arabic sources'}</h2>
<p>${isAr ? 'هل تنسخ من مرجع عربي فتخرج الكلمات مقلوبة أو مقطعة؟' : 'Do words come out reversed or in pieces when you copy from an Arabic source?'} <a href="${pageHref(site, locale, 'arabic-text/')}">${isAr ? 'شاهد أمثلة قبل الإصلاح وبعده.' : 'See examples before and after.'}</a></p>
${faq.html}
${button(site, locale, isAr ? 'افتح محطة PDF' : 'Open PDF Station')}`,
    jsonLd: [faq.jsonLd],
  });
};

/**
 * What PDF.js, the reader in Firefox and many websites, returns for lines of a real file, and the
 * same lines from this app. tests/unit/sitePages.test.ts reads both again from the file.
 */
export const ARABIC_EXAMPLES: readonly { readonly before: string; readonly after: string }[] = [
  { before: 'ﺎﺣًﺎﺒﺻ 9:30 ﺔﻋﺎﺴﻟا ﻲﻓ 2027 رسﺎﻣ 14 مﻮﻳ ﺔﻨﺠﻠﻟع اﺎﻤﺘﺟا', after: 'اجتماع اللجنة يوم 14 مارس 2027 في الساعة 9:30 صباحًا' },
  { before: '.ﻒﻠﻤﻟا ﺢﺘﻔﻟ Microsoft Word 2021 ﺞﻣﺎﻧﺮﺑ مﺪﺨﺘﺳا', after: 'استخدم برنامج Microsoft Word 2021 لفتح الملف.' },
  { before: '.%15 ﻲﻗﺎﺒﻟ، واﺔﻄﺨﻟا ﻦﻣ %85 زﺎﺠﻧﻹا ﺔﺒﺴﻧ', after: 'نسبة الإنجاز 85% من الخطة، والباقي 15%.' },
];

export const renderArabicPage: Render = (site, locale) => {
  const isAr = locale === 'ar';
  return renderPage(site, locale, {
    title: isAr ? 'إصلاح النص العربي المقلوب في PDF: قبل وبعد | محطة PDF' : 'Fix reversed Arabic text from a PDF: before and after | PDF Station',
    description: isAr ? 'لماذا يخرج النص العربي مقلوباً أو مقطعاً حين تنسخه من PDF، وكيف تصلحه على جهازك مجاناً. أمثلة من ملف حقيقي.' : 'Why Arabic comes out reversed or in pieces when you copy it from a PDF, and how to fix it for free on your device. With lines from a real file.',
    path: 'arabic-text/', picture: 'arabic-text', crumbs: [{ name: isAr ? 'النص العربي' : 'Arabic text', path: 'arabic-text/' }],
    body: `<h1>${isAr ? 'النص العربي من PDF، قبل وبعد' : 'Arabic text from a PDF, before and after'}</h1>
<p class="lead">${isAr ? 'يبدو الملف سليماً على الشاشة، لكن النسخ منه يعطي كلمات مقلوبة أو حروفاً مقطعة.' : 'The page looks right, but copying from it gives reversed words or loose letters.'}</p>
${ARABIC_EXAMPLES.map((e) => `<div class="pair" lang="ar" dir="rtl"><p class="bad"><bdi>${escapeHtml(e.before)}</bdi></p><p class="good"><bdi>${escapeHtml(e.after)}</bdi></p></div>`).join('\n')}
<p class="promise">${isAr ? 'السطر الأول من كل زوج هو ما يعيده PDF.js، وهو قارئ متصفح فايرفوكس. والثاني ما تعيده محطة PDF من الملف نفسه، الذي حُفظ من متصفح كروم.' : 'The first line of each pair is what PDF.js returns, the reader inside Firefox. The second is what PDF Station returns from the same file, which was saved from Chrome.'}</p>
${button(site, locale, isAr ? 'أصلح نصاً عربياً' : 'Fix Arabic text', 'bayan-arabic-studio')}
<h2>${isAr ? 'لماذا يحدث هذا؟' : 'Why does this happen?'}</h2>
<p>${isAr ? 'يحفظ ملف PDF أشكال الحروف وأماكنها على الصفحة، لا الكلمات. وكثير من البرامج تحفظها من اليسار إلى اليمين كما رُسمت. فإذا قرأها برنامج بالترتيب نفسه خرجت الكلمات مقلوبة، وانفصلت النقاط والحركات عن حروفها.' : 'A PDF keeps the shapes of letters and their places on the page, not the words. Many programs store them from left to right, the way they were drawn. A reader that follows that order gets the words backwards, with dots and vowel marks apart from their letters.'}</p>
<h2>${isAr ? 'ما الذي نفعله' : 'What we do about it'}</h2>
<p>${isAr ? 'نقرأ مكان كل حرف على الصفحة، ونعيد بناء السطر من اليمين إلى اليسار، ونبقي الأرقام والكلمات الإنجليزية في مكانها الصحيح. يستفيد من ذلك النسخ والبحث والتحويل إلى Word والطمس بالبحث.' : 'We read where each letter stands, rebuild the line from right to left, and keep numbers and English words in their place. Copying, searching, PDF to Word and redacting by search all use this.'}</p>
${toolCards(site, locale, tools(['bayan-arabic-studio', 'pdf-to-word', 'offline-ocr', 'redact-by-search']))}
<h2>${isAr ? 'وما الذي لا نستطيعه؟' : 'And what can’t we do?'}</h2>
<p>${isAr ? 'بعض الملفات لا تذكر أي حرف يمثله كل شكل. تخبرك الأداة بذلك صفحةً صفحة، ويمكنك حينها قراءة الصفحة كصورة بأداة قراءة النص. وقد تخطئ تلك في بعض الكلمات، فراجع النتيجة.' : 'Some files do not say which letter a shape stands for. The tool tells you so, page by page, and you can then read the page as a picture with the text reader. That one can get words wrong, so check the result.'}</p>`,
    jsonLd: [],
  });
};

const SOURCES = {
  ilovepdf: 'https://www.ilovepdf.com/blog/delete-file-from-ilovepdf',
  ilovepdfDesktop: 'https://www.ilovepdf.com/blog/pdf-web-or-desktop',
  smallpdf: 'https://smallpdf.com/blog/is-smallpdf-safe',
  smallpdfPrice: 'https://smallpdf.com/business/pricing',
  adobe: 'https://helpx.adobe.com/document-cloud/faq/free-online-pdf.html',
} as const;

export const renderComparePage: Render = (site, locale) => {
  const isAr = locale === 'ar';
  const link = (url: string, name: string): string => `<a href="${url}">${name}</a>`;
  const rows: readonly (readonly [string, string, string, string, string])[] = isAr
    ? [
      ['أين يُعالَج ملفك؟', 'على جهازك', `على خوادم الشركة (${link(SOURCES.ilovepdf, 'المصدر')})`, `على خوادم الشركة (${link(SOURCES.smallpdf, 'المصدر')})`, `في تخزين Adobe السحابي (${link(SOURCES.adobe, 'المصدر')})`],
      ['متى تُحذف النسخة المرفوعة؟', 'لا توجد نسخة مرفوعة', 'خلال ساعتين', 'بعد ساعة في الأدوات المجانية', 'بعد وقت قصير إن لم تسجّل الدخول'],
      ['حدود الاستخدام المجاني', 'لا حدود', 'حجم الملف وعدده بحسب نوع الحساب', `حد يومي للتنزيل (${link(SOURCES.smallpdfPrice, 'المصدر')})`, 'عملية واحدة لأغلب الأدوات دون تسجيل دخول'],
      ['دون إنترنت', 'نعم، بعد أول زيارة', `عبر تطبيق الحاسوب (${link(SOURCES.ilovepdfDesktop, 'المصدر')})`, 'الموقع: لا', 'الموقع: لا'],
      ['مفتوح المصدر', 'نعم', 'لا', 'لا', 'لا'],
    ]
    : [
      ['Where is your file worked on?', 'On your device', `On the company’s servers (${link(SOURCES.ilovepdf, 'source')})`, `On the company’s servers (${link(SOURCES.smallpdf, 'source')})`, `In Adobe’s cloud storage (${link(SOURCES.adobe, 'source')})`],
      ['When is the uploaded copy deleted?', 'There is no uploaded copy', 'Within two hours', 'After one hour for the free tools', 'Soon after, if you don’t sign in'],
      ['Limits of free use', 'None', 'File size and number depend on the kind of account', `A daily download limit (${link(SOURCES.smallpdfPrice, 'source')})`, 'One job for most tools without signing in'],
      ['Without internet', 'Yes, after the first visit', `With its desktop app (${link(SOURCES.ilovepdfDesktop, 'source')})`, 'Website: no', 'Website: no'],
      ['Open source', 'Yes', 'No', 'No', 'No'],
    ];
  return renderPage(site, locale, {
    title: isAr ? 'محطة PDF مقارنة بـ iLovePDF وSmallpdf وAcrobat | محطة PDF' : 'PDF Station compared with iLovePDF, Smallpdf and Acrobat online | PDF Station',
    description: isAr ? 'أين تذهب ملفاتك، ومتى تُحذف، وما حدود الاستخدام المجاني. مقارنة بمصادرها، ومتى يكون غيرنا أنسب لك.' : 'Where your files go, when they are deleted, and what free use allows. A comparison with sources, and when the others suit you better.',
    path: 'compare/', picture: 'compare', crumbs: [{ name: isAr ? 'مقارنة' : 'Comparison', path: 'compare/' }],
    body: `<h1>${isAr ? 'محطة PDF مقارنة بالمواقع المعروفة' : 'PDF Station and the well-known websites'}</h1>
<p class="lead">${isAr ? 'الفرق الأهم هو مكان ملفك: تعمل محطة PDF على جهازك، أما المواقع الأخرى فترفع الملف إلى خوادمها.' : 'The main difference is where your file is: PDF Station works on your device, the other websites upload it to their servers.'}</p>
<div class="wide"><table>
<thead><tr><th></th><th>${isAr ? 'محطة PDF' : 'PDF Station'}</th><th>iLovePDF</th><th>Smallpdf</th><th>Acrobat online</th></tr></thead>
<tbody>
${rows.map(([q, ...a]) => `<tr><th scope="row">${q}</th>${a.map((x) => `<td>${x}</td>`).join('')}</tr>`).join('\n')}
</tbody></table></div>
<p class="promise">${isAr ? 'راجعنا هذه المعلومات في 23 ديسمبر 2026 في صفحات الشركات نفسها. قد تتغير، فراجع المصدر. الأسماء علامات تجارية لأصحابها، ولا علاقة لنا بهم.' : 'Checked on 23 December 2026 on the companies’ own pages. This can change, so look at the source. The names are trademarks of their owners, and we are not connected to them.'}</p>
<h2>${isAr ? 'متى يكون غيرنا أنسب؟' : 'When are the others the better choice?'}</h2>
<ul>
<li>${isAr ? 'إذا أردت حفظ ملفاتك في السحابة والعمل عليها مع زملائك.' : 'You want your files kept in the cloud and worked on together with others.'}</li>
<li>${isAr ? 'إذا أردت إرسال مستند ليوقّعه أشخاص آخرون مع سجل لكل توقيع.' : 'You want to send a document to other people to sign, with a record of each signature.'}</li>
<li>${isAr ? 'إذا احتجت إلى دعم فني بعقد لشركتك.' : 'Your company needs support with a contract.'}</li>
<li>${isAr ? 'إذا كان جهازك قديماً والملف ضخماً: هنا يقوم جهازك بالعمل كله.' : 'Your device is old and the file is huge: here, your device does all of the work.'}</li>
</ul>
<h2>${isAr ? 'لا تصدّقنا، بل جرّب' : 'Don’t take our word for it'}</h2>
<p>${isAr ? 'افتح أداة، ثم اقطع الإنترنت واستخدمها. ما زالت تعمل، لأن ملفك لا يذهب إلى أي مكان.' : 'Open a tool, switch off your internet connection, and use it. It still works, because your file is not going anywhere.'}</p>
${button(site, locale, isAr ? 'افتح محطة PDF' : 'Open PDF Station')}`,
    jsonLd: [],
  });
};

export const ARTICLE_NAMES = ['home', 'teachers', 'students', 'arabic-text', 'compare'] as const;

/** Words and drawing for the pictures of these pages (scripts/link-pictures.mjs). */
export function articleCard(name: (typeof ARTICLE_NAMES)[number], isAr: boolean): { readonly title: string; readonly line: string; readonly scene: string } {
  const all: Record<(typeof ARTICLE_NAMES)[number], readonly [string, string, string]> = {
    home: isAr ? ['كل أدوات PDF على جهازك', promise(true), 'merge'] : ['PDF tools that work on your device', promise(false), 'merge'],
    teachers: isAr ? ['أدوات PDF للمعلمين', 'اختبارات وتصحيح وأوراق تظليل', 'bubble-answer-sheet'] : ['PDF tools for teachers', 'Exams, marking and bubble sheets', 'bubble-answer-sheet'],
    students: isAr ? ['أدوات PDF للطلاب', 'التسليم والرسالة والمذاكرة', 'thesis-wizard'] : ['PDF tools for students', 'Submissions, theses and study', 'thesis-wizard'],
    'arabic-text': isAr ? ['نص عربي مقلوب؟', 'شاهده قبل الإصلاح وبعده', 'bayan-arabic-studio'] : ['Arabic text in the right order', 'Before and after, from a real file', 'bayan-arabic-studio'],
    compare: isAr ? ['أين تذهب ملفاتك؟', 'مقارنة بين محطة PDF والمواقع المعروفة', 'check-redaction'] : ['Where do your files go?', 'PDF Station and the well-known websites', 'check-redaction'],
  };
  const [title, line, scene] = all[name];
  return { title, line, scene };
}

export { nameOf };
