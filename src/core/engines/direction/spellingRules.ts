import { correctMistake, isDoubtful } from './commonMistakes';

/**
 * Mistakes with the hamza that are mistakes whatever the sentence says. Words that are right in one
 * meaning and wrong in another (اعداد، علي، مدرسه) are left out: only a reader can tell those.
 */

const list = (words: string): readonly string[] => words.split(/\s+/).filter((w) => w.length > 0);

/** Nouns of long verbs, and a few others, begin with a plain alef. Given without it. */
const PLAIN_ALEF = list(`
  ستخدام ستعمال ستثمار ستمرار ستقبال ستفادة ستشارة ستمارة ستلام ستبيان ستقرار ستعداد ستثناء ستنتاج ستنساخ ستئناف ستدعاء ستعراض ستجابة ستضافة ستقلال ستيراد ستهلاك ستبدال ستكمال ستعانة ستعادة ستفسار ستقالة ستطلاع
  جتماع جتياز جتهاد قتصاد قتراح قتراب قتباس قتناء ختيار ختبار ختلاف ختصار ختصاص ختراع تفاق تصال تحاد تجاه تخاذ
  نتخاب نتظار نتقال نتهاء نتشار نتباه نتماء نخفاض نضمام نطلاق نقطاع نسحاب نفجار نفصال بتداء بتسام بتكار بتعاد رتفاع رتباط رتكاب
  عتماد عتبار عتراف عتذار عتقاد عتداء عتراض فتتاح فتراض كتشاف كتساب كتفاء كتمال لتزام لتحاق متحان متياز متلاك متداد هتمام حترام حتياج حتفال حتمال حتواء حتلال حتياط شتراك شتباه صطلاح صطفاف ضطراب زدحام زدياد زدواج دعاء
  سم ثنان ثنين ثنتان ثنتين مرأة`);

/** Words that begin with a hamza under the alef, and are often written without it. */
const HAMZA_BELOW = list(`
  نتاج رسال علان دارة داري جراء ضافة ضافي صدار صلاح نشاء نجاز كمال ثبات يقاف لغاء عادة شارة قامة مكانية يداع يجار يصال يميل بلاغ حالة خلاء دخال رشاد زالة سناد سهام صابة ضاءة طلاق عفاء غلاق فادة قرار قناع لزام نتاجية نذار نفاق نقاذ نهاء هداء يجاب يجابي يراد يرادات`);

/** Words that begin with a hamza over the alef. */
const HAMZA_ABOVE = list(`
  كثر قل ول ولى يضا يضاً هداف ساسي ساسية ساس سبوع سماء سباب سئلة سعار شهر عضاء فضل فراد قسام قصى مور موال نواع وقات وراق وضاع يام بحاث جهزة حمد`);

const whole = new Map<string, string>([
  ['شئ', 'شيء'], ['شىء', 'شيء'], ['الشئ', 'الشيء'], ['بشئ', 'بشيء'], ['الى', 'إلى'], ['او', 'أو'], ['اذا', 'إذا'], ['الان', 'الآن'], ['لان', 'لأن'], ['القران', 'القرآن'], ['فى', 'في'],
  // "لامس" and "فاهم" are words of their own, so these two are only looked for as they are.
  ['امس', 'أمس'], ['بالامس', 'بالأمس'], ['اهم', 'أهم'], ['الاهم', 'الأهم'], ['اهمية', 'أهمية'], ['الاهمية', 'الأهمية'],
  ['مساءا', 'مساءً'], ['مساءاً', 'مساءً'], ['سماءا', 'سماءً'], ['سماءاً', 'سماءً'], ['بناءا', 'بناءً'], ['بناءاً', 'بناءً'], ['ابتداءا', 'ابتداءً'], ['ابتداءاً', 'ابتداءً'], ['إبتداءا', 'ابتداءً'], ['إبتداءاً', 'ابتداءً'], ['انتهاءا', 'انتهاءً'], ['جزاءا', 'جزاءً'], ['جزاءاً', 'جزاءً'],
  ['لاكن', 'لكن'], ['إسبوع', 'أسبوع'], ['الإسبوع', 'الأسبوع'], ['هاذا', 'هذا'], ['هاذه', 'هذه'], ['ذالك', 'ذلك'],
]);

const endings = '(?:ات|ة|ي|ية|يات|ه|ها|هم|نا|ك|كم|ين|اً|ا|ً|ٍ|ٌ|َ|ُ|ِ)?';
// "ة" becomes "ت" before what is added to the word: "إدارته".
const stems = (words: readonly string[]): string => [...new Set(words.flatMap((w) => (w.endsWith('ة') ? [w, `${w.slice(0, -1)}ت`, `${w.slice(0, -1)}ات`] : [w])))].sort((a, b) => b.length - a.length).join('|');
const before = '([وف]?(?:[بكل]|ال|بال|كال|لل|فال|وال)?)';
const wrongPlain = new RegExp(`^${before}[إأ](${stems(PLAIN_ALEF)})(${endings})$`, 'u');
const missingBelow = new RegExp(`^${before}ا(${stems(HAMZA_BELOW)})(${endings})$`, 'u');
const missingAbove = new RegExp(`^${before}ا(${stems(HAMZA_ABOVE)})(${endings})$`, 'u');

/** The right way to write a word, or null when nothing is certainly wrong with it. `next` is the word after it, `before` the one before. */
export function correctSpelling(word: string, next: string | null, before: string | null = null): string | null {
  // A word can have two mistakes: "الاداره".
  let now = word;
  for (let i = 0; i < 3; i += 1) {
    const better = correctHamza(now, next) ?? correctMistake(now, { before, after: next });
    if (better === null || better === now) break;
    now = better;
  }
  return now === word ? null : now;
}

/** What was probably meant, for a word that is also right in a rarer meaning. The person decides. */
export const doubtfulSpelling = (word: string): string | null => {
  const meant = isDoubtful(word);
  return meant === null ? null : correctSpelling(meant, null) ?? meant;
};

function correctHamza(word: string, next: string | null): string | null {
  // "انشاء الله" is another word than "انشاء المبنى", so without the word after it nothing can be said.
  if (/^[اأإ]نشاء$/.test(word) && (next === null || next.startsWith('الله'))) return next === null ? null : 'إن شاء';
  const known = whole.get(word);
  if (known !== undefined) return known;
  const [, conjunction = '', rest = ''] = /^([وف])(.+)$/u.exec(word) ?? [];
  const inner = whole.get(rest);
  if (inner !== undefined && !['او', 'لان', 'اهم'].includes(rest)) return `${conjunction}${inner}`;
  for (const [rx, alef] of [[wrongPlain, 'ا'], [missingBelow, 'إ'], [missingAbove, 'أ']] as const) {
    const found = rx.exec(word);
    if (found !== null) return `${found[1] ?? ''}${alef}${found[2] ?? ''}${found[3] ?? ''}`;
  }
  return null;
}
