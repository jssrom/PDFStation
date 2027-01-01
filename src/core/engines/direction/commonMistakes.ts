/**
 * Common spelling mistakes beside those with the hamza: "هذة", "اللذي", "كتبو", "ظرورة", "المدرسه". A word is only
 * here when it is wrong whatever the sentence says, or when the words beside it settle the matter. "مدرسه" alone
 * can also mean "his teacher", so that one is a question to the person (`isDoubtful`).
 */

export interface Beside { /** The words before and after it, or null when they are not known. */ readonly before: string | null; readonly after: string | null }

const list = (words: string): readonly string[] => words.split(/\s+/).filter((w) => w.length > 0);
const pairs = (text: string): readonly (readonly [string, string])[] => list(text).map((p) => { const [a = '', b = ''] = p.split(':'); return [a, b] as const; });
const either = (words: readonly string[]): string => [...new Set(words)].sort((a, b) => b.length - a.length).join('|');

/** Whole words, also with و or ف before them. */
const WHOLE = new Map<string, string>([
  ...pairs(`هذة:هذه هاذة:هذه اليه:إليه اليها:إليها اليهم:إليهم الينا:إلينا اليك:إليك اليكم:إليكم لدية:لديه إلية:إليه اللذي:الذي اللذى:الذي الذى:الذي اللتي:التي اللتى:التي التى:التي هاؤلاء:هؤلاء هولاء:هؤلاء هاكذا:هكذا هكذى:هكذا لذالك:لذلك كذالك:كذلك بذالك:بذلك اولائك:أولئك أولائك:أولئك حتا:حتى
    انتي:أنتِ أنتي:أنتِ إنتي:أنتِ أيظا:أيضاً أيظاً:أيضاً ايظا:أيضاً ايظاً:أيضاً
    أرجوا:أرجو نرجوا:نرجو أدعوا:أدعو ندعوا:ندعو نشكوا:نشكو مائه:مائة مئه:مئة ثلاثه:ثلاثة اربعه:أربعة أربعه:أربعة ثمانيه:ثمانية`),
  ['إنشاءالله', 'إن شاء الله'], ['انشاءالله', 'إن شاء الله'], ['إنشالله', 'إن شاء الله'], ['انشالله', 'إن شاء الله'],
]);

/** The same, but with و or ف before them they are other words: "وفية", "فلة", "وجدن". */
const ALONE = new Map(pairs('لة:له بة:به فية:فيه جدن:جداً شكرن:شكراً عفون:عفواً طبعن:طبعاً أبدن:أبداً مثلن:مثلاً'));

/** ض and ظ in each other's place. What comes before and after the word stays. */
const D_AND_Z = pairs(`
  نضام:نظام أنضمة:أنظمة انضمة:أنظمة ظرور:ضرور موضف:موظف الوضيف:الوظيف وضيفة:وظيفة وضائف:وظائف محافضة:محافظة محافضات:محافظات ملاحضة:ملاحظة ملاحضات:ملاحظات انتضار:انتظار ظابط:ضابط ظعيف:ضعيف ظريبة:ضريبة ظرائب:ضرائب مظمون:مضمون
  محاظرة:محاضرة محاظرات:محاضرات حاظر:حاضر مريظ:مريض لحضة:لحظة لحضات:لحظات نضرية:نظرية نضريات:نظريات نضافة:نظافة منضر:منظر مناضر:مناظر منضومة:منظومة تنضيم:تنظيم ضروف:ظروف ضاهرة:ظاهرة ضواهر:ظواهر عضيم:عظيم ظحك:ضحك أفظل:أفضل افظل:أفضل
  فرظ:فرض رفظ:رفض عرظ:عرض معرظ:معرض موظوع:موضوع مواظيع:مواضيع واظح:واضح رياظة:رياضة رياظيات:رياضيات رياظي:رياضي قظية:قضية قظايا:قضايا بعظ:بعض ظمن:ضمن يضهر:يظهر تضهر:تظهر ينضر:ينظر ينتضر:ينتظر محفوض:محفوظ غليض:غليظ ضلام:ظلام مضلوم:مظلوم مضاهر:مظاهر إظافة:إضافة اظافة:إضافة إظافي:إضافي اظافي:إضافي`);

/** Verbs whose plural is written with an alef that is not heard: "كتبوا". Given as they are after ي. */
const VERBS = list(`كتب ذهب عمل درس وصل حصل فعل شارك حضر رجع خرج دخل وجد أخذ أكل شرب لعب سمع فهم عرف طلب دفع نجح فشل قرر أرسل استخدم اجتمع انتقل وافق رفض سافر شاهد ساعد نزل جلس سكن أصبح ظهر عاد حمل أغلق نشر شكر سأل حاول تعلم تكلم تحدث قال قام تأكد انضم التزم اتفق حقق أنجز بحث وقع كسب ربح`);
const PRESENT = list(`كتب ذهب عمل درس حصل فعل شارك حضر رجع خرج دخل جد أخذ أكل شرب لعب سمع فهم عرف طلب دفع نجح فشل قرر رسل ستخدم جتمع نتقل وافق رفض سافر شاهد ساعد نزل جلس سكن صبح ظهر عود حمل غلق نشر شكر سأل حاول تعلم تكلم تحدث قول قوم كون تأكد لتزم تفق حقق نجز بحث ستطيع ريد`);
const PEOPLE = list('موظف مهندس مسؤول مسئول مدرس معلم ممثل مدير مواطن مستخدم مشرف مندوب منسوب محام مراجع');

/** Nouns that end in ة, and that would mean nothing with "his" after them. */
const ENDS_IN_TA = list(`
  رسال حكوم وزار سيار نتيج علاق نهاي بداي عائل حقيق وظيف محاول وسيل خطو جريم لجن فائد مرحل شهاد بطاق صعوب حديق مساف جزير وكال طبيع مسابق ولاي محادث رعاي جمعي سياس بيئ خطور صحيف ثقاف مهار صناع زراع رياض طاول ثلاج صيان نظاف سباح سلسل عبار صفح مساح دراس زيار زياد امرأ إمرأ إجاب إجاز إدار إضاف إقام إعاد إشار إهان هيئ مملك مأسا مبارا صلا فضيح كارث مزرع قنبل بلدي واحد ساع دقيق مختلف معين واضح سريع رخيص معلوم متعدد متوسط متنوع
  عملي شخصي عربي سعودي عماني طبيعي حقيقي نسائي شعبي مصري سياسي مجاني أغني داخلي ديني رومانسي خلفي رسمي وضعي خارجي جنسي عالمي نفسي بحري محلي رياضي عسكري علمي تجاري واقعي تقني كوري فاعلي نوعي أهمي مثالي شرعي منزلي تاريخي غربي حساسي سوري صيني خيالي عراقي عاطفي حكومي فرنسي عصبي قانوني مسرحي بشري اجتماعي أمني مسؤولي مسئولي دولي سلبي إيجابي وطني سكني لبناني زراعي صناعي مصداقي سياحي كهربائي نظري إمكاني ثانوي ابتدائي إعدادي عائلي يمني يومي حصري فوري ضروري عقلي منطقي تدريبي خليجي رئيسي كويتي يدوي بطاري اتفاقي زمني شرقي مستقبلي عشوائي وهمي جمهوري خصوصي خيري عضوي ياباني إنجليزي انجليزي صحفي عصري تعليمي أجنبي مدرسي مدني استراتيجي اقتصادي جراحي دراسي مسيحي صيدلي مغربي سطحي جماعي جامعي سوداني إسلامي اسلامي غذائي أمريكي تقليدي فعالي أساسي انساني إنساني فلسطيني مهني ثقافي بريطاني مديري ميزاني هوي منهجي إلكتروني الكتروني رقمي مالي صحي فني لغوي أدبي نهائي معاوي`);

/** The same with ال: nothing that begins with it can have "his" after it. These words have a ه of their own, or are verbs. */
const TRUE_HA = new RegExp(`^(?:مياه|وجه|[اإأ]?تجاه|توجه|[اإأ]نتباه|[اإأ]له|فقه|ترفيه|وجوه|مشتبه|دكتوراه|توجيه|فقيه|موجه|فواكه|شفاه|شبه|تشابه|شاه|تنبيه|منتزه|متنزه|باليه|كار?اتيه|كرا?تيه|تافه|متجه|منبه|رفاه|تنويه|تشبيه|[اإ]شتباه|جنيه|شبيه|تشويه|[اأ]فواه|[اأ]وجه|تمويه|معتوه|[اإ]كراه|تنزه|مكروه|تيه|متشابه|تشوه|وجيه|تائه|[اأ]بله|مواجه|مشوه|جاه|نزيه|سفيه|مشبوه|بوفيه|شره|مشابه|كريه|تنزيه|تشبه|نسكافيه|كافيه|شاليه|بيه|متوجه|منزه|تفوه|مكاره|مكاريه|وله|تنبه|[اأ]شباه|بورتريه|نبيه|توافه|عته|كاره|كروشيه|سفه|مشبه|[إا]ليزيه|شانزليزيه|كركديه|فكه|فاكه|مموه|كباريه|جباه|مايوه|ليسيه|تفقه|بله|تأليه|سوفليه|مكره|متشبه|شاسيه|تابلوه|كنه|منتبه|[اأ]يه|فيه|شوكو?لاته|[اأ]تيليه|دلوه|لاه|اه|فه|يه|هه|[إاأ]?نتباه|سانه|اعبه|اعبيه|ونه|ئامه|تئامه|[اأ]عيبه|[اأ]مواه|شياه|مياه|تأوه|متأوه|تأله|مؤله|مألوه|منوه|مفوه|مرفه|ترفه|تفه|نزه|[اأ]فوه|آه|إلاه|خانقاه|ها[جغ]اناه|كوبليه|بيريه|بيرينيه|كليشيه|كروكيه|بوكيه|كورسيه|شيفروليه|كارنيه|كابا?ريه|جاتوه|بلاتوه|.*ته)$|^(?:ق[اي]|قط|قت|قا|ز[اي]?[امن]|حا|ما[سق]|مس|ها[مب]|هم|ف[ات]|با[سه]|صا?ق|وا).{0,4}ه$|^(?:غاؤ|غائ|وان|سنت|عاب|قاب|بس|م|قا|زم|هم|عن|هت|حق|تقا|تقي|تقيت|تقط|تقطت|تقاط|تزم|تمس|تزام|تزامات|تحاق|تماس|تهام|تقائ|تصاق|تحام|تفات|تفاف|تباس|تهاب)ه$`);

const PREFIX = '([وف]?(?:[بكل]|ال|بال|كال|لل)?)';
const ENDINGS = '(ات|ة|ه|ي|ية|يات|ها|هم|نا|ك|كم|ين|ون|ا|اً|ً)?';
const mixedUp = new RegExp(`^${PREFIX}(${either(D_AND_Z.map(([wrong]) => wrong))})${ENDINGS}$`, 'u');
const RIGHT = new Map(D_AND_Z);
const past = new RegExp(`^([وف]?)(${either([...VERBS, ...VERBS.map((v) => v.replace(/^أ/, 'ا'))])})و$`, 'u');
const present = new RegExp(`^([وف]?(?:سـ?|ل)?[يت])(${either(PRESENT)})و$`, 'u');
const people = new RegExp(`^${PREFIX}(${either(PEOPLE)})وا$`, 'u');
const taMarbuta = new RegExp(`^${PREFIX}(${either(ENDS_IN_TA)})ه$`, 'u');

/** Words that are one thing with ه and another with ة. The second is what is meant nearly always. */
const DOUBTFUL = new RegExp(`^${PREFIX}(?:مدرس|شرك|جامع|طالب|معلم|قائم|مشكل|درج|منطق|مهم|كلم|مكتب|مدين|مؤسس|مجموع|خدم|تجرب|غرف|ماد|مناسب|معلم|طبيب|مدير)ه$`, 'u');
/** After these a noun stands alone, without "his". */
const BEFORE_NOUN = /^[وف]?(?:هذه|هذة|تلك|كل|أي|اي|أول|اول|أفضل|افضل|أكبر|اكبر|أحسن|أصغر|أقدم|ثاني|ثالث)$/;
/** An adjective for a woman or a thing that is called "she". */
const SHE_RX = /^(?:كبير|صغير|جديد|قديم|خاص|عام|أهلي|حكومي|ثانوي|ابتدائي|إعدادي|متوسط|مهم|مشترك|محدود|واحد|عالمي|محلي|دولي|تجاري|صناعي|رسمي|معين|معروف|متميز|ممتاز|جيد|أخرى|وطني|عربي|ناشئ|رائد|متخصص|كامل|طويل|قصير|جميل|نموذجي|عريق|مساهم)(?:[ةه]|$)/u;
const PLURAL_OR_HIS_RX = /^[وف]?[بكل]?(?:كلم|غرف|مهم|مكتب|خدم)ه$/u;

const SAID_RX = /^[وف]?(?:قال|قالت|قالوا|قلت|قلنا|يقول|تقول|يقولون|أقول|نقول)$/;
const THAT_RX = /^أن(ه|ها|هم|هن|هما|ك|كم|ي|ني|نا)?$/;

/** The right way to write a word, or null. */
export function correctMistake(word: string, { before, after }: Beside): string | null {
  const [, conjunction = '', rest = word] = /^([وف])(.{2,})$/u.exec(word) ?? [];
  if (word.endsWith('لله')) return null;
  const whole = WHOLE.get(word) ?? ALONE.get(word) ?? (WHOLE.has(rest) ? `${conjunction}${WHOLE.get(rest) ?? ''}` : undefined);
  if (whole !== undefined) return whole;
  if (before !== null && SAID_RX.test(before) && THAT_RX.test(word)) return word.replace(/^أ/, 'إ');
  // The two dots of the tanween go on the hamza itself: "مساءً".
  if (/اء(?:\u064Bا|ا\u064B)$/u.test(word)) return `${word.slice(0, -2)}\u064B`;
  if (/^[وف]?(?:[بكل]|ال|بال|كال|لل)?إبن(?:ة|ت?(?:ه|ها|هم|ك|كم|ي|نا)|تان|تين|ين)?$/u.test(word)) return word.replace('إ', 'ا');
  const swapped = mixedUp.exec(word);
  if (swapped !== null) return `${swapped[1] ?? ''}${RIGHT.get(swapped[2] ?? '') ?? ''}${swapped[3] ?? ''}`;
  const verb = past.exec(word) ?? present.exec(word);
  if (verb !== null) return `${word}ا`;
  if (people.test(word)) return word.slice(0, -1);
  if (/^(?:ال|بال|لل)(?:تفائل|تسائل)/u.test(word)) return word.replace('ائل', 'اؤل');
  if (!word.endsWith('ه')) return null;
  const withTa = `${word.slice(0, -1)}ة`;
  if (taMarbuta.test(word)) return withTa;
  const [, own] = /^[وف]?(?:ال|بال|كال|لل)(.{2,})$/u.exec(word) ?? [];
  // "والده" is his father, not و and ال.
  if (own !== undefined && !TRUE_HA.test(own.replace(/[\u064B-\u0652]/g, '')) && !/^[وف]ال(?:د|دي|دت|دا)ه$/u.test(word)) return withTa;
  if (DOUBTFUL.test(word) && ((before !== null && BEFORE_NOUN.test(before)) || (after !== null && SHE_RX.test(after) && !PLURAL_OR_HIS_RX.test(word)))) return withTa;
  return null;
}

/** What a word was probably meant to be, when only the writer can say. */
export const isDoubtful = (word: string): string | null => (DOUBTFUL.test(word) ? `${word.slice(0, -1)}ة` : null);
