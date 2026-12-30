import type { ActiveWorkspaceTool } from '../types.unified';
import { normalizeForSearch } from './i18nHelpers';
import { remapKeyboardLayoutQuery } from './workspacePowerUserUtils';

/**
 * Finding a tool by the words people really use: "باسورد", "حذف صفحة", "تفريغ", "make smaller".
 * A tool matches when every word of the search is in its name, its keywords or its everyday words.
 */

/** Everyday words → the tools they mean, best first. Words are compared without hamza forms, ة/ه, ى/ي or "ال". */
const EVERYDAY_WORDS: readonly (readonly [words: string, tools: readonly ActiveWorkspaceTool[]])[] = [
  // Passwords: people ask for "password" both to add one and to take one off.
  ['باسورد|باسوورد|باسويرد|بسورد|رقم سري|كلمه سر|كلمه السر|كلمه مرور|رمز|رقم سري|passcode|pin|password|protect|lock|قفل|حمايه|تشفير|احمي', ['encrypt', 'unlock']],
  ['فك|افتح|فتح ملف مقفل|ازاله باسورد|فك باسورد|شيل باسورد|remove password|open locked|unlock', ['unlock']],
  // Pages
  ['حذف صفحه|احذف صفحه|مسح صفحه|امسح صفحه|شيل صفحه|ازاله صفحه|حذف صفحات|delete page|remove page|delete pages|remove pages', ['organize', 'remove-blank-pages', 'split']],
  ['نقل صفحه|ترتيب|رتب|بدل مكان|move page|rearrange|sort pages', ['organize']],
  ['مقلوب|مقلوبه|لف|دور|اقلب|عدل الاتجاه|sideways|upside down|turn|rotate', ['organize', 'auto-straighten']],
  ['صفحات فاضيه|فاضي|فارغ|بيضاء|empty pages|blank', ['remove-blank-pages']],
  ['اضافه صفحه|ادراج صفحه|زياده صفحه|add page|insert page', ['merge', 'insert-note-pages', 'replace-page']],
  ['نسخ صفحه|استخراج صفحه|صفحه وحده|اخذ صفحه|extract page|save one page|single page', ['split', 'organize']],
  ['اجمع|جمع|ضم|لصق ملفات|ادمج|combine|join|put together|attach files', ['merge']],
  ['قسم|قص الملف|تجزئه|فصل|افصل|break up|separate', ['split']],
  // Size
  ['صغر|اصغر|تصغير|تقليل|خفف|حجم|كبير|ما ينرفع|يرفض الرفع|ثقيل|smaller|reduce|too big|too large|shrink|size|whatsapp|واتس|واتساب|ايميل|بريد|جيميل|ارسل بالبريد|email|mail|gmail', ['compress', 'compress-target-size', 'split-by-size']],
  // Reading text out
  ['تفريغ|فرغ|استخراج النص|استخراج نص|استخراج الكلام|نسخ النص|نسخ الكلام|انسخ|اقرا|قراءه النص|transcribe|copy text|extract text|read text|get text|scan to text|ocr', ['offline-ocr', 'photo-to-text', 'arabic-text-fixer', 'pdf-to-word']],
  ['وورد|ورد|word|doc|docx|قابل للتعديل|editable', ['pdf-to-word', 'office-to-pdf']],
  ['اكسل|excel|xlsx|كشف حساب|bank statement|csv|جدول|جداول|table|tables|spreadsheet', ['extract-tables-csv', 'office-to-pdf']],
  ['بوربوينت|باوربوينت|عرض|شرائح|سلايدات|powerpoint|ppt|pptx|slides', ['pdf-to-powerpoint', 'office-to-pdf', 'nup-handout']],
  // Writing on the page
  ['كتابه|اكتب|كتابه علي|اكتب علي|اضافه نص|اضافه كلام|write|write on|type|add text|fill|عبي|تعبئه|استماره|نموذج|form', ['type-and-fill', 'fill-acroform']],
  ['تعديل|عدل|تعديل النص|عدل النص|تغيير كلمه|غير كلمه|تعديل فقره|فقره|احذف كلمه|حذف سطر|تصحيح|edit|edit text|change text|correct', ['edit-text', 'fix-typo', 'pdf-to-word']],
  ['فحص الطمس|فحص الحجب|تحت المربع|نص مخفي|مخفي|تسريب|check redaction|redaction check|under the box|hidden text|leak|unredact', ['check-redaction']],
  ['توقيع|امضاء|امضي|وقع|اوقع|signature|sign|autograph', ['sign-handwritten', 'smart-signature-lines', 'verify-signature']],
  ['فحص التوقيع|فحص توقيع|التحقق من التوقيع|تاكد من التوقيع|هل التوقيع صحيح|signature check|check signature|verify signature|is it signed', ['verify-signature']],
  ['ختم|طابع|مدفوع|stamp|seal|paid', ['quick-stamp']],
  ['علامه|شعار|لوقو|لوجو|watermark|logo|copyright', ['watermark-and-number', 'share-safe-preset']],
  ['ترقيم|رقم الصفحات|ارقام الصفحات|رقم صفحه|page number|page numbers|numbering', ['watermark-and-number', 'mixed-numbering']],
  // Marking, making forms, fixing scans
  ['تظليل|ظلل|تعليق|علق|ملاحظه|ملاحظات|تسطير|سطر|شطب كلمه|highlight|highlighter|comment|annotate|note|underline|strikethrough|strike', ['mark-pdf', 'highlights-to-notes']],
  ['انشاء استماره|انشاء نموذج|اعمل استماره|اعمل نموذج|حقول تعبئه|استماره الكترونيه|make a form|create form|fillable|form fields|fillable form', ['make-form', 'fill-acroform']],
  ['مائل|مقلوب|صفحه مائله|ظل|تبييض|تنظيف المسح|اصلاح المسح|ممسوح|سكانر|ماسح|fix scan|clean scan|crooked|tilted|straighten|deskew|shadow|scan', ['fix-scan', 'camera-scanner', 'offline-ocr', 'auto-straighten']],
  // Hiding and privacy
  ['اخفاء|اخفي|غطي|تغطيه|شطب|اسود|معلومات سريه|hide|cover|censor|black out|blackout|private', ['true-redaction', 'redact-by-search', 'check-redaction']],
  ['مشاركه|ارسال|بيانات مخفيه|اسم الكاتب|hidden data|author name|share|clean', ['share-safe-preset', 'metadata', 'flatten']],
  // Pictures
  ['صوره|صور|jpg|jpeg|png|photo|photos|picture|pictures|image|images', ['images-to-pdf', 'pdf-to-images', 'photo-to-text', 'extract-images']],
  ['تصوير|كاميرا|سكان|سكنر|اسكانر|ماسح|scan|scanner|camera', ['camera-scanner', 'offline-ocr']],
  ['هويه|بطاقه|جواز|رخصه|id|passport|licence|license', ['id-card-merge', 'passport-photo-sheet']],
  // Printing
  ['طباعه|اطبع|حبر|print|ink|printer', ['nup-handout', 'grayscale-pdf', 'booklet-maker', 'print-preflight']],
  ['ابيض واسود|رمادي|black and white|grey|gray', ['grayscale-pdf']],
  ['قص|هوامش|حواف|crop|trim|margins', ['auto-crop']],
  // Comparing, repairing, searching
  ['مقارنه|قارن|الفرق|فرق|compare|difference|changes', ['visual-diff']],
  ['خربان|تالف|ما يفتح|لا يفتح|عطلان|اصلاح|broken|corrupt|damaged|wont open|cannot open|repair|fix file', ['repair-pdf']],
  ['بحث|ابحث|دور علي كلمه|find|search|look for', ['multi-pdf-search', 'redact-by-search']],
  ['فاتوره|فواتير|ايصال|مصاريف|invoice|receipt|expenses', ['receipts-binder']],
  ['رساله|خطاب|شهاده راتب|letter', ['letter-templates']],
  ['روابط|رابط|لينك|link|links|url', ['strip-hyperlinks', 'qr-stamper']],
  ['مرفق|مرفقات|attachment|attachments', ['pdf-attachments']],
  ['غلاف|واجب|تقرير|cover|assignment|report', ['academic-cover', 'thesis-wizard']],
  ['مراجع|مصادر|references|citation|bibliography', ['bibtex-references']],
  ['عدد الكلمات|كم كلمه|word count|count words', ['chapter-word-count']],
  ['درجات|تصحيح اوراق|علامات الطلاب|grades|marking', ['tap-to-grade', 'grade-report-pdf', 'bubble-answer-sheet']],
  ['حضور|غياب|attendance', ['signin-sheet-generator', 'attendance-from-scan']],
  ['اتجاه|من اليسار|من اليمين|محاذاه|النقطه في البدايه|اقواس معكوسه|جدول معكوس|مصلح الاتجاه|direction|right to left|rtl|starts from the left|wrong side|reversed brackets|align right|حروف منفصله|حروف مقطعه|حروف متقطعه|حروف مفككه|متقطعه|متقطع|حروف مقلوبه|رموز غريبه|كلام غريب|الخط|خط|توحيد الخط|تغيير الخط|توحيد الارقام|الارقام|اخطاء الهمزه|همزه|همزات|املاء|اخطاء املائيه|separated letters|one arabic font|font|arabic font|strange symbols|hamza|arabic', ['fix-arabic-direction', 'bayan-arabic-studio']],
  ['عربي مقطع|حروف مقطعه|نص معكوس|عربي معكوس|broken arabic|reversed arabic', ['bayan-arabic-studio', 'arabic-text-fixer']],
  // Persian and Urdu, for the tools that people look for most.
  ['ادغام|یکی کردن|چسباندن|ملانا|جوڑنا|یکجا', ['merge']],
  ['کاهش حجم|فشرده|فشرده سازی|کم حجم|سائز کم|چھوٹا', ['compress', 'compress-target-size']],
  ['جدا کردن|تقسیم|الگ کرنا', ['split']],
  ['امضا|امضاء|دستخط', ['sign-handwritten']],
  ['گذرواژه|رمز عبور|پاس ورڈ|پاسورڈ', ['encrypt', 'unlock']],
  ['ورد|تبدیل به ورد|ورڈ', ['pdf-to-word']],
  ['متن از عکس|استخراج متن|تصویر سے متن', ['offline-ocr', 'photo-to-text']],
  ['فارسی|فارسي|اردو|persian|farsi|urdu', ['fix-arabic-direction', 'offline-ocr', 'pdf-to-word']],
];

const FILLER = new Set(['pdf', 'بي', 'دي', 'اف', 'ملف', 'ملفات', 'file', 'files', 'the', 'a', 'my', 'to', 'of', 'in', 'on', 'from', 'من', 'في', 'علي', 'الي', 'ابي', 'ابغي', 'ابغا', 'اريد', 'بدي', 'كيف', 'how', 'i', 'want', 'need', 'please']);

/** "الصفحة" → "صفحه", so the article never hides a match. */
function foldWord(word: string): string {
  const w = normalizeForSearch(word).replace(/[ؤ]/g, 'و').replace(/[ئ]/g, 'ي').replace(/['’"؟?!.,،؛:()«»]/g, '');
  return /^(?:وال|بال|لل|ال)[\u0600-\u06FF]{3,}$/.test(w) ? w.replace(/^(?:وال|بال|لل|ال)/, '') : w;
}
const wordsOf = (text: string): readonly string[] => text.split(/[\s/·,،–-]+/).map(foldWord).filter((w) => w.length > 0);

const FOLDED_EVERYDAY = EVERYDAY_WORDS.map(([words, tools]) => ({
  phrases: words.split('|').map((p) => wordsOf(p).join(' ')).filter((p) => p.length > 0),
  tools,
}));

function oneLetterOff(a: string, b: string): boolean {
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i += 1;
  const restA = a.slice(i);
  const restB = b.slice(i);
  return restA.slice(1) === restB.slice(1) || restA.slice(1) === restB || restA === restB.slice(1)
    || (restA.length > 1 && restA[0] === restB[1] && restA[1] === restB[0] && restA.slice(2) === restB.slice(2));
}

/** How well the everyday words point to each tool: a longer phrase and an earlier place win. */
function everydayScores(query: readonly string[], allowTypos: boolean): ReadonlyMap<string, number> {
  const out = new Map<string, number>();
  const text = ` ${query.join(' ')} `;
  for (const { phrases, tools } of FOLDED_EVERYDAY) {
    let best = 0;
    for (const phrase of phrases) {
      if (text.includes(` ${phrase} `)) best = Math.max(best, 60 + phrase.split(' ').length * 40);
      else if (!phrase.includes(' ') && phrase.length >= 4 && query.some((w) => w.length >= 3 && phrase.startsWith(w))) best = Math.max(best, 45);
      else if (allowTypos && !phrase.includes(' ') && phrase.length >= 5 && query.some((w) => w.length >= 5 && oneLetterOff(w, phrase))) best = Math.max(best, 40);
    }
    if (best > 0) tools.forEach((tool, i) => { out.set(tool, Math.max(out.get(tool) ?? 0, best - i * 6)); });
  }
  return out;
}

export interface SearchableTool {
  /** `tool-<id>` for tools; anything else for drawers and actions. */
  readonly id: string;
  readonly label: string;
  readonly pathHint?: string;
  readonly category: string;
  readonly keywords: string;
}

function rank<T extends SearchableTool>(items: readonly T[], rawQuery: string, allowTypos: boolean): readonly T[] {
  const all = wordsOf(rawQuery);
  const meaningful = all.filter((w) => !FILLER.has(w));
  const query = meaningful.length > 0 ? meaningful : all;
  if (query.length === 0) return items;
  // Phrases such as "ارفاق ملفات" may hold a filler word, so the dictionary sees the whole search.
  const everyday = new Map(everydayScores(all, allowTypos));
  for (const [tool, score] of everydayScores(query, allowTypos)) everyday.set(tool, Math.max(everyday.get(tool) ?? 0, score));

  return items
    .map((item, order) => {
      const name = wordsOf(item.label);
      const rest = wordsOf(`${item.keywords} ${item.pathHint ?? ''} ${item.category}`);
      let score = everyday.get(item.id.replace(/^tool-/, '')) ?? 0;
      let found = 0;
      let nameHits = 0;
      for (const word of query) {
        const inName = name.some((n) => n.startsWith(word) || (word.length >= 4 && n.includes(word)));
        if (inName) nameHits += 1;
        if (inName || rest.some((k) => k.startsWith(word) || (word.length >= 4 && k.includes(word)))) found += 1;
      }
      if (found === query.length) score += 30 + nameHits * 30 + (nameHits === query.length ? 20 : 0);
      // The main tool before its variants, when both fit equally.
      if (score > 0 && item.pathHint !== undefined) score -= 8;
      return { item, score, order };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score || a.order - b.order)
    .map((x) => x.item);
}

/** The best matches first; a spelling one letter off is tried only when nothing else matches. */
export function searchTools<T extends SearchableTool>(items: readonly T[], query: string): readonly T[] {
  const exact = rank(items, query, false);
  return exact.length > 0 ? exact : rank(items, query, true);
}

/**
 * The search typed with the other keyboard layout ("]l[" is "دمج"), but only when that finds
 * something. A suggestion made of random letters helps nobody.
 */
export function suggestOtherKeyboard(items: readonly SearchableTool[], query: string): string | null {
  if (searchTools(items, query).length > 0) return null;
  const remap = remapKeyboardLayoutQuery(query);
  if (remap.direction === 'none' || remap.remapped.trim().length < 3) return null;
  return rank(items, remap.remapped, false).length > 0 ? remap.remapped : null;
}
