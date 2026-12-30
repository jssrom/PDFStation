import type { ActiveWorkspaceTool } from '../core/types.unified';
import { getToolEntry } from '../core/registry/toolRegistry';
import { button, escapeHtml, pageHref, questions, renderPage, type PageLocale, type SiteFile, type SiteInfo } from './layout';
import { toolPicture } from './pictures';
import { pictureOf, toolCards } from './toolPages';

/** Questions as people type them into a search engine, each with a short answer, the steps and what cannot be done. */
interface Answer {
  readonly question: string;
  readonly short: string;
  readonly steps: readonly string[];
  readonly why: readonly [heading: string, text: string];
  readonly more: readonly (readonly [string, string])[];
}
interface AnswerPage { readonly slug: string; readonly tool: ActiveWorkspaceTool; readonly near: readonly ActiveWorkspaceTool[]; readonly ar: Answer; readonly en: Answer }

export const ANSWERS: readonly AnswerPage[] = [
  {
    slug: 'arabic-reversed-in-pdf', tool: 'fix-arabic-direction', near: ['bayan-arabic-studio', 'pdf-to-word'],
    ar: {
      question: 'لماذا يظهر النص العربي معكوساً في PDF، وكيف أصلحه؟',
      short: 'البرنامج الذي صنع الملف رتّب السطر من اليسار إلى اليمين. فصارت النقطة في أول السطر، والأقواس مقلوبة، والأرقام والكلمات الإنجليزية في غير مكانها. يمكن إعادة ذلك إلى مكانه داخل ملف PDF نفسه.',
      steps: ['افتح أداة إصلاح اتجاه العربية وأضف ملفك. يبدأ الفحص وحده.', 'انظر إلى الصفحة قبل الإصلاح وبعده.', 'اضغط «أصلح كل شيء»، ثم احفظ النسخة الجديدة.'],
      why: ['من أين يأتي الخطأ؟', 'غالباً من قالب إنجليزي كُتب فيه نص عربي، أو من ترجمة آلية للملف، أو من برنامج لا يعرف العربية جيداً. اتجاه الفقرة فيه من اليسار، فيظهر الخطأ عند التصدير.'],
      more: [
        ['هل يتغير الخط أو الكلام؟', 'لا، إلا إذا اخترت ذلك. تنتقل الكلمات إلى مكانها الصحيح بخط الملف نفسه.'],
        ['ما الذي لا يمكن إصلاحه؟', 'النص الذي تحوّل إلى علامات استفهام ???? لم تعد حروفه في الملف. وتخبرك الأداة بعد الإصلاح بما بقي ولماذا.'],
      ],
    },
    en: {
      question: 'Why does Arabic run the wrong way in my PDF, and how do I fix it?',
      short: 'The program that made the file laid the line out from left to right. The full stop stands at the start, brackets face the wrong way, and numbers and English words are out of place. All of that can be put back inside the PDF itself.',
      steps: ['Open Fix Arabic Direction and add your file. The check starts by itself.', 'Look at the page before and after.', 'Press “Fix everything” and save the new copy.'],
      why: ['Where does it come from?', 'Mostly from an English template filled with Arabic, a machine translation of the file, or a program that does not know Arabic well. The paragraph runs from the left, and it shows after the export.'],
      more: [
        ['Do the font or the words change?', 'Not unless you choose it. The words move to where they belong, in the file’s own font.'],
        ['What can’t be repaired?', 'Text that became ???? has lost its letters. After the repair the tool lists what stayed, and why.'],
      ],
    },
  },
  {
    slug: 'arabic-letters-separated', tool: 'fix-arabic-direction', near: ['bayan-arabic-studio', 'offline-ocr'],
    ar: {
      question: 'الحروف العربية منفصلة أو مقلوبة في ملف PDF. ما الحل؟',
      short: 'كُتب الملف ببرنامج لا يصل الحروف العربية. تعرف الأداة هذه السطور وتكتبها من جديد بحروف متصلة وفي الاتجاه الصحيح، في مكانها على الصفحة.',
      steps: ['أضف الملف إلى أداة إصلاح اتجاه العربية.', 'ابحث عن «حروف منفصلة أو معكوسة» في نتيجة الفحص، وقارن قبل وبعد.', 'اضغط الإصلاح واحفظ الملف.'],
      why: ['لماذا انفصلت الحروف؟', 'لكل حرف عربي شكل في أول الكلمة ووسطها وآخرها. بعض البرامج، ومنها أنظمة تقارير وفواتير قديمة، ترسم الشكل المنفصل دائماً، وأحياناً من اليسار إلى اليمين.'],
      more: [
        ['هل يبقى الخط نفسه؟', 'في هذه السطور لا. الملف لا يحوي الحروف المتصلة، فتُكتب بخط التطبيق.'],
        ['ملفي صورة ممسوحة وليس نصاً. هل تنفع الأداة؟', 'لا، فلا نص في الصورة. اقرأ نصها أولاً بأداة قراءة النص من الصور.'],
      ],
    },
    en: {
      question: 'Arabic letters in my PDF are separated or backwards. What helps?',
      short: 'The file was written by a program that does not join Arabic letters. The tool recognises such lines and writes them again with joined letters, in the right direction and in the same place on the page.',
      steps: ['Add the file to Fix Arabic Direction.', 'Look for “Separated or reversed letters” in the result and compare before and after.', 'Press the repair button and save the file.'],
      why: ['Why did the letters come apart?', 'An Arabic letter looks different at the start, in the middle and at the end of a word. Some programs, older report and invoice systems among them, always draw the loose shape, sometimes from left to right.'],
      more: [
        ['Does the font stay the same?', 'Not in these lines. The file does not have the joined letters, so they are written in the app’s own font.'],
        ['My file is a scan. Does it help?', 'No, a picture has no text. Read its text first with the text reader.'],
      ],
    },
  },
  {
    slug: 'arabic-pdf-to-word', tool: 'pdf-to-word', near: ['offline-ocr', 'fix-arabic-direction', 'extract-tables-csv'],
    ar: {
      question: 'كيف أحوّل PDF عربياً إلى Word دون أن تنقلب الكلمات؟',
      short: 'استخدم أداة تقرأ مكان كل حرف على الصفحة، ثم تكتب الفقرة في Word من اليمين. بهذه الطريقة تبقى الأرقام والكلمات الإنجليزية في مكانها، وتبقى الجداول جداول.',
      steps: ['افتح أداة تحويل PDF إلى Word وأضف الملف.', 'اضغط زر التحويل.', 'افتح ملف ‎.docx في Word وراجع الجداول والعناوين.'],
      why: ['لماذا تنقلب الكلمات في مواقع أخرى؟', 'يحفظ PDF أشكال الحروف وأماكنها لا الكلمات. فإذا قرأها البرنامج من اليسار إلى اليمين خرج السطر العربي مقلوباً.'],
      more: [
        ['هل يكون ملف Word مطابقاً للأصل تماماً؟', 'قريب منه، لا نسخة طبق الأصل. قد يتغير توزيع الصفحات والمسافات، خاصة في التصاميم المعقدة.'],
        ['ماذا لو كان الملف مصوراً بالماسح؟', 'اقرأ نصه أولاً بأداة قراءة النص من الصور، ثم راجع الكلمات.'],
      ],
    },
    en: {
      question: 'How do I turn an Arabic PDF into Word without reversed words?',
      short: 'Use a tool that reads where each letter stands on the page and then writes the paragraph in Word from the right. Numbers and English words keep their place, and tables stay tables.',
      steps: ['Open PDF to Word and add the file.', 'Press the convert button.', 'Open the .docx in Word and look over tables and headings.'],
      why: ['Why do words come out reversed elsewhere?', 'A PDF keeps shapes of letters and their places, not words. A program that reads them from left to right gets the Arabic line backwards.'],
      more: [
        ['Is the Word file exactly the same?', 'Close, but not a perfect copy. Page breaks and spacing can change, above all in complex designs.'],
        ['What if the file is a scan?', 'Read its text first with the text reader, then check the words.'],
      ],
    },
  },
  {
    slug: 'pdf-under-2-mb', tool: 'compress-target-size', near: ['split-by-size', 'grayscale-pdf', 'compress'],
    ar: {
      question: 'كيف أصغّر ملف PDF إلى أقل من 2 ميجابايت؟',
      short: 'اكتب الحد الذي يطلبه الموقع، وتخفض الأداة دقة الصور حتى يصل الملف تحته. ملفك لا يُرفع إلى أي موقع، وهذا مهم إن كان فيه هوية أو شهادة.',
      steps: ['افتح أداة الضغط إلى حجم تختاره وأضف الملف.', 'اختر 2 MB أو اكتب الحد المطلوب.', 'اضغط الزر، ثم انظر إلى الصفحات قبل الإرسال وتأكد أن الأرقام الصغيرة واضحة.'],
      why: ['لماذا يكبر الملف؟', 'الصور هي السبب غالباً: صفحات مصورة بالهاتف أو الماسح بدقة أعلى من الحاجة. أما ملف النص وحده فصغير أصلاً، ولن يصغر كثيراً.'],
      more: [
        ['ماذا لو لم يصل الملف إلى الحد؟', 'تخبرك الأداة بذلك وتعطيك أصغر نسخة ممكنة. يمكنك حينها تقسيمه إلى أجزاء إن كان الموقع يقبل أكثر من ملف.'],
        ['هل تقل الجودة؟', 'جودة الصور تقل كلما صغر الحد.'],
      ],
    },
    en: {
      question: 'How do I get a PDF under 2 MB?',
      short: 'Type the limit that the website asks for, and the tool lowers the quality of pictures until the file fits. Your file is not uploaded anywhere, which matters when it holds an ID or a certificate.',
      steps: ['Open Compress to a Size You Choose and add the file.', 'Pick 2 MB or type the limit.', 'Press the button, then look at the pages before you send them and make sure small numbers can be read.'],
      why: ['Why is the file so big?', 'Mostly because of pictures: pages photographed or scanned with more detail than needed. A file with only text is small already and will not shrink much.'],
      more: [
        ['What if it does not reach the limit?', 'The tool says so and gives you the smallest copy it could make. You can then split it, if the website takes more than one file.'],
        ['Does the quality suffer?', 'Pictures lose detail, and more so the smaller the limit is.'],
      ],
    },
  },
  {
    slug: 'hide-id-number-in-pdf', tool: 'true-redaction', near: ['redact-by-search', 'check-redaction', 'share-safe-preset'],
    ar: {
      question: 'كيف أخفي رقم الهوية أو الاسم في PDF بحيث لا يمكن كشفه؟',
      short: 'لا يكفي رسم مربع أسود فوقه، فالنص يبقى تحته ويمكن نسخه. استخدم أداة طمس تحذف النص نفسه من الملف.',
      steps: ['افتح أداة طمس المعلومات الخاصة وأضف الملف.', 'ارسم مربعاً فوق كل ما تريد حذفه، أو اكتب الاسم ليُبحث عنه في كل الصفحات.', 'احفظ النسخة الجديدة، ثم مررها على «فحص الطمس قبل الإرسال» لتتأكد.'],
      why: ['كيف ينكشف المربع الأسود؟', 'المربع المرسوم طبقة فوق الصفحة. من يحدد النص تحته وينسخه يحصل على الرقم كاملاً. وقد وقع في هذا الخطأ كثيرون عند نشر المستندات.'],
      more: [
        ['هل يمكن استرجاع ما حُذف؟', 'لا، ليس من النسخة الجديدة. احتفظ بالملف الأصلي عندك ولا ترسله.'],
        ['هل يبقى باقي النص قابلاً للبحث؟', 'نعم في أغلب الصفحات. وإن تحولت صفحة إلى صورة تخبرك الأداة برقمها.'],
      ],
    },
    en: {
      question: 'How do I hide an ID number or a name in a PDF for good?',
      short: 'Drawing a black box over it is not enough: the text stays underneath and can be copied. Use a redaction tool that deletes the text itself from the file.',
      steps: ['Open Black Out Private Information and add the file.', 'Draw a box over everything that has to go, or type the name to find it on every page.', 'Save the new copy, then run it through “Check Redaction” to be sure.'],
      why: ['How does a black box give things away?', 'A drawn box is a layer above the page. Anyone who selects the text under it and copies it gets the whole number. Many published documents have been caught out this way.'],
      more: [
        ['Can the deleted part be brought back?', 'Not from the new copy. Keep the original for yourself and do not send it.'],
        ['Can the rest still be searched?', 'Yes, on most pages. If a page had to become a picture, the tool tells you which one.'],
      ],
    },
  },
  {
    slug: 'id-card-both-sides-one-page', tool: 'id-card-merge', near: ['camera-scanner', 'images-to-pdf', 'compress-target-size'],
    ar: {
      question: 'كيف أضع وجهي البطاقة الشخصية في صفحة A4 واحدة؟',
      short: 'أضف صورة الوجه الأمامي وصورة الوجه الخلفي، وتضعهما الأداة في صفحة واحدة بالحجم الحقيقي للبطاقة، جاهزة للطباعة أو الإرسال.',
      steps: ['صوّر كل وجه من الأعلى في ضوء جيد ودون وميض.', 'افتح أداة بطاقة الهوية وأضف الصورتين.', 'احفظ ملف PDF أو اطبعه بحجم 100%.'],
      why: ['لماذا لا أستخدم موقعاً يرفع الصورة؟', 'صورة هويتك من أكثر ما يُستغل في الاحتيال. هنا تبقى الصورة على هاتفك، وتستطيع قطع الإنترنت بعد فتح الأداة.'],
      more: [
        ['كيف أمنع استخدام صورة هويتي لغرض آخر؟', 'أضف علامة مائية فيها اسم الجهة والتاريخ، إن كانت الجهة تقبل ذلك.'],
        ['الملف أكبر من الحد المطلوب؟', 'مرره بعدها على أداة الضغط إلى حجم تختاره.'],
      ],
    },
    en: {
      question: 'How do I put both sides of an ID card on one A4 page?',
      short: 'Add a photo of the front and one of the back. The tool places both on one page at the real size of the card, ready to print or send.',
      steps: ['Photograph each side from above, in good light and without flash.', 'Open the ID card tool and add both pictures.', 'Save the PDF, or print it at 100%.'],
      why: ['Why not use a website that uploads the picture?', 'A picture of your ID is valuable to fraudsters. Here it stays on your phone, and you can switch off the internet once the tool is open.'],
      more: [
        ['How do I stop others from using the picture for something else?', 'Add a watermark with the name of the office and the date, if the office accepts that.'],
        ['The file is over the limit?', 'Run it through Compress to a Size You Choose afterwards.'],
      ],
    },
  },
  {
    slug: 'arabic-text-from-picture', tool: 'offline-ocr', near: ['photo-to-text', 'fix-scan', 'camera-scanner'],
    ar: {
      question: 'كيف أستخرج نصاً عربياً من صورة أو ملف ممسوح؟',
      short: 'استخدم أداة قراءة النص واختر العربية. تُقرأ الصورة على جهازك، ثم تنسخ النص أو تحفظ ملف PDF يمكن البحث فيه.',
      steps: ['صوّر الورقة مستوية وفي ضوء متساوٍ، أو أضف الملف الممسوح.', 'اختر العربية، ووافق على تنزيل ملفات اللغة أول مرة.', 'راجع النص، خاصة الأرقام والأسماء، ثم انسخه.'],
      why: ['ما الذي يجعل القراءة دقيقة؟', 'صورة واضحة وورقة غير مائلة وخط مطبوع عادي. أصلح الصفحات المائلة والداكنة أولاً بأداة إصلاح الملف الممسوح.'],
      more: [
        ['هل تقرأ خط اليد؟', 'لا يُعتمد عليها في خط اليد ولا في الخطوط الزخرفية.'],
        ['هل تُرسل صورتي إلى الإنترنت؟', 'لا. تُنزّل ملفات اللغة مرة واحدة، وتبقى صورتك على جهازك.'],
      ],
    },
    en: {
      question: 'How do I get Arabic text out of a photo or a scan?',
      short: 'Use the text reader and choose Arabic. The picture is read on your device, and you can copy the text or save a PDF that can be searched.',
      steps: ['Photograph the paper flat and in even light, or add the scanned file.', 'Choose Arabic, and allow the language files to be downloaded the first time.', 'Check the text, above all numbers and names, then copy it.'],
      why: ['What makes the reading accurate?', 'A sharp picture, straight paper and an ordinary printed font. Repair crooked and dark pages first with Fix a Scan.'],
      more: [
        ['Does it read handwriting?', 'It is not reliable for handwriting or decorative fonts.'],
        ['Is my picture sent anywhere?', 'No. The language files are downloaded once, and your picture stays on your device.'],
      ],
    },
  },
  {
    slug: 'sign-pdf-on-phone', tool: 'sign-handwritten', near: ['type-and-fill', 'quick-stamp', 'verify-signature'],
    ar: {
      question: 'كيف أوقّع ملف PDF من هاتفي دون طباعة؟',
      short: 'افتح الملف في أداة التوقيع، وارسم توقيعك بإصبعك، ثم ضعه في مكانه واحفظ الملف. لا تحتاج إلى تطبيق أو حساب.',
      steps: ['افتح أداة التوقيع وأضف الملف.', 'ارسم توقيعك بإصبعك، أو أضف صورة توقيعك على ورقة بيضاء.', 'ضعه في مكانه وأضف التاريخ، ثم احفظ وأرسل.'],
      why: ['هل هذا التوقيع معتمد؟', 'هو صورة توقيعك على الصفحة، وتقبله جهات كثيرة في المعاملات العادية. أما التوقيع الرقمي بشهادة فهو شيء آخر. اسأل الجهة أيهما تطلب.'],
      more: [
        ['هل يبقى توقيعي في الموقع؟', 'لا يُرسل إلى أي مكان. يُرسم ويُوضع على جهازك.'],
        ['كيف أملأ الاسم والتاريخ أيضاً؟', 'استخدم أداة الكتابة على PDF قبل التوقيع.'],
      ],
    },
    en: {
      question: 'How do I sign a PDF on my phone without printing it?',
      short: 'Open the file in the signing tool, draw your signature with a finger, place it and save the file. You need no app and no account.',
      steps: ['Open Sign PDF by Hand and add the file.', 'Draw your signature with a finger, or add a photo of it on white paper.', 'Put it in its place, add the date, then save and send.'],
      why: ['Is such a signature accepted?', 'It is a picture of your signature on the page, which many offices accept for everyday paperwork. A digital signature with a certificate is something else. Ask the office which one it wants.'],
      more: [
        ['Does the website keep my signature?', 'It is not sent anywhere. It is drawn and placed on your device.'],
        ['How do I fill in the name and date as well?', 'Use Type on a PDF before you sign.'],
      ],
    },
  },
  {
    slug: 'pdf-table-to-excel', tool: 'extract-tables-csv', near: ['pdf-to-word', 'offline-ocr', 'receipts-binder'],
    ar: {
      question: 'كيف أنقل جدولاً من PDF إلى Excel؟',
      short: 'أضف كشف الحساب أو التقرير إلى أداة التحويل إلى Excel. يخرج كل جدول في ورقة، والجدول الممتد على عدة صفحات في ورقة واحدة.',
      steps: ['افتح أداة تحويل PDF إلى Excel وأضف الملف.', 'اضغط زر التحويل واحفظ ملف Excel.', 'قارن المجموع في Excel بالمجموع في الملف قبل أن تعتمد عليه.'],
      why: ['لماذا يفسد النسخ واللصق الجدول؟', 'الجدول في PDF كلمات وخطوط على صفحة، ولا توجد فيه خلايا. النسخ يجمع الكلمات في عمود واحد، أما الأداة فتعرف الأعمدة من أماكنها.'],
      more: [
        ['هل ترفعون كشف حسابي؟', 'لا. يُقرأ على جهازك فقط.'],
        ['الجدول صورة ممسوحة. هل يعمل؟', 'اقرأ نص الصورة أولاً بأداة قراءة النص، وتوقع أن تصحح بعض الخلايا.'],
      ],
    },
    en: {
      question: 'How do I get a table out of a PDF into Excel?',
      short: 'Add the bank statement or report to PDF to Excel. Every table gets its own sheet, and a table over several pages stays on one.',
      steps: ['Open PDF to Excel and add the file.', 'Press the convert button and save the Excel file.', 'Compare the total in Excel with the total in the file before you rely on it.'],
      why: ['Why does copy and paste break the table?', 'A table in a PDF is words and lines on a page, without cells. Copying puts the words into one column, while the tool finds the columns from their places.'],
      more: [
        ['Do you upload my bank statement?', 'No. It is only read on your device.'],
        ['The table is a scan. Does it work?', 'Read the text of the picture first with the text reader, and expect to correct some cells.'],
      ],
    },
  },
  {
    slug: 'arabic-digits-in-pdf', tool: 'fix-arabic-direction', near: ['type-and-fill', 'pdf-to-word'],
    ar: {
      question: 'في ملفي أرقام 123 و١٢٣ معاً. كيف أوحّدها داخل PDF؟',
      short: 'تفحص الأداة أرقام الملف، وتعرض عليك كتابتها كلها بشكل واحد بحروف الخط الموجودة في ملفك. لا تحتاج إلى ملف Word الأصلي.',
      steps: ['أضف الملف إلى أداة إصلاح اتجاه العربية.', 'ضع علامة على «اكتب كل الأرقام هكذا» واختر 123 أو ١٢٣.', 'انظر إلى الصفحة بعد التغيير، ثم احفظ.'],
      why: ['لماذا تختلط الأرقام؟', 'يحدث هذا حين يُجمع الملف من أكثر من مصدر، أو حين يختلف إعداد الأرقام بين جهاز وآخر عند الكتابة في Word.'],
      more: [
        ['هل تتغير الأرقام داخل الأسماء مثل Office 365؟', 'لا، تبقى كما هي.'],
        ['لماذا لا يظهر لي هذا الخيار؟', 'لأن أرقام ملفك بشكل واحد، أو لأن الخط لا يحوي أشكال الأرقام الأخرى.'],
      ],
    },
    en: {
      question: 'My Arabic PDF mixes two kinds of digits. How do I make them the same?',
      short: 'The tool checks the numbers in the file and offers to write them all in one style, Western or Arabic-Indic, with the digits of your file’s own font. You do not need the original Word file.',
      steps: ['Add the file to Fix Arabic Direction.', 'Tick “Write all numbers like this” and choose the style.', 'Look at the page after the change, then save.'],
      why: ['Why do they get mixed?', 'It happens when a file is put together from several sources, or when the setting for digits differs between computers that wrote it in Word.'],
      more: [
        ['Do numbers in names such as Office 365 change?', 'No, they stay.'],
        ['Why don’t I see this choice?', 'Because your file has only one style already, or its font does not have the other digits.'],
      ],
    },
  },
];

export const answerPath = (slug: string): string => `answers/${slug}/`;

export function renderAnswerPage(site: SiteInfo, locale: PageLocale, page: AnswerPage): SiteFile {
  const isAr = locale === 'ar';
  const a = page[locale];
  const tool = getToolEntry(page.tool);
  const faq = questions([[a.question, a.short], ...a.more], isAr);
  const drawing = toolPicture(pictureOf(tool), isAr);
  const others = ANSWERS.filter((o) => o.slug !== page.slug).slice(0, 5);
  return renderPage(site, locale, {
    title: `${a.question} | ${isAr ? 'محطة PDF' : 'PDF Station'}`,
    description: a.short.length > 158 ? `${a.short.slice(0, 155).replace(/\s+\S*$/, '')}…` : a.short,
    path: answerPath(page.slug),
    picture: pictureOf(tool),
    crumbs: [{ name: isAr ? 'أسئلة وأجوبة' : 'Answers', path: 'answers/' }, { name: a.question, path: answerPath(page.slug) }],
    body: `<h1>${escapeHtml(a.question)}</h1>
<p class="lead">${escapeHtml(a.short)}</p>
${button(site, locale, isAr ? 'افتح الأداة' : 'Open the tool', page.tool)}
${drawing === null ? '' : `<div class="picture">${drawing}</div>`}
<h2>${isAr ? 'الخطوات' : 'Step by step'}</h2>
<ol>
${a.steps.map((s) => `<li>${escapeHtml(s)}</li>`).join('\n')}
</ol>
<h2>${escapeHtml(a.why[0])}</h2>
<p>${escapeHtml(a.why[1])}</p>
${a.more.map(([q, text]) => `<h3>${escapeHtml(q)}</h3>\n<p>${escapeHtml(text)}</p>`).join('\n')}
<h2>${isAr ? 'أدوات تساعدك' : 'Tools that help'}</h2>
${toolCards(site, locale, [page.tool, ...page.near].map(getToolEntry))}
<h2>${isAr ? 'أسئلة أخرى' : 'Other questions'}</h2>
<ul>
${others.map((o) => `<li><a href="${pageHref(site, locale, answerPath(o.slug))}">${escapeHtml(o[locale].question)}</a></li>`).join('\n')}
</ul>`,
    jsonLd: [faq.jsonLd],
  });
}

export function renderAnswerList(site: SiteInfo, locale: PageLocale): SiteFile {
  const isAr = locale === 'ar';
  return renderPage(site, locale, {
    title: isAr ? 'أسئلة وأجوبة عن ملفات PDF العربية | محطة PDF' : 'Answers about PDF files and Arabic | PDF Station',
    description: isAr ? 'نص معكوس، وحروف منفصلة، وملف أكبر من الحد، ورقم هوية يجب إخفاؤه: أجوبة قصيرة بخطوات واضحة، ومجاناً على جهازك.' : 'Reversed text, separated letters, a file over the limit, an ID number to hide: short answers with clear steps, free and on your device.',
    path: 'answers/', picture: 'arabic-text', crumbs: [{ name: isAr ? 'أسئلة وأجوبة' : 'Answers', path: 'answers/' }],
    body: `<h1>${isAr ? 'أسئلة وأجوبة' : 'Answers'}</h1>
<p class="lead">${isAr ? 'المشاكل التي يقابلها الناس مع ملفات PDF، وحل كل منها في دقيقة.' : 'Problems people run into with PDF files, each with a way out that takes a minute.'}</p>
<ul class="cards">
${ANSWERS.map((o) => `<li><a href="${pageHref(site, locale, answerPath(o.slug))}"><strong>${escapeHtml(o[locale].question)}</strong></a></li>`).join('\n')}
</ul>
${button(site, locale, isAr ? 'افتح محطة PDF' : 'Open PDF Station')}`,
    jsonLd: [],
  });
}
