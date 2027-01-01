/** Spelling mistakes that Fix Arabic Direction offers to correct. */
import { describe, expect, it } from 'vitest';
import { correctSpelling, doubtfulSpelling } from '@core/engines/direction/spellingRules';

const fix = (word: string, next: string | null = null): string | null => correctSpelling(word, next);

describe('hamza mistakes', () => {
  it('corrects what is always wrong', () => {
    const wrong: readonly (readonly [string, string])[] = [
      ['إستخدام', 'استخدام'], ['الإستخدام', 'الاستخدام'], ['للإستخدام', 'للاستخدام'], ['وإستخدامها', 'واستخدامها'], ['إجتماع', 'اجتماع'], ['الإجتماعات', 'الاجتماعات'], ['إقتصاد', 'اقتصاد'], ['الإقتصادية', 'الاقتصادية'],
      ['إسم', 'اسم'], ['الإسم', 'الاسم'], ['الإثنين', 'الاثنين'], ['إستشارته', 'استشارته'],
      ['انتاج', 'إنتاج'], ['ارسال', 'إرسال'], ['الاعلان', 'الإعلان'], ['ادارة', 'إدارة'], ['بادارته', 'بإدارته'], ['الاجراءات', 'الإجراءات'],
      ['الى', 'إلى'], ['والى', 'وإلى'], ['او', 'أو'], ['اكثر', 'أكثر'], ['احمد', 'أحمد'], ['شئ', 'شيء'], ['مساءاً', 'مساءً'], ['فى', 'في'], ['بالغاء', 'بإلغاء'], ['لاول', 'لأول'], ['الاهمية', 'الأهمية'],
    ];
    for (const [is, should] of wrong) expect([is, fix(is)]).toEqual([is, should]);
    expect(fix('انشاء', 'الله')).toBe('إن شاء');
    expect(fix('انشاء', 'مبنى')).toBe('إنشاء');
    expect(fix('انشاء')).toBeNull();
  });

  it('says nothing about words that are right, or right in one meaning', () => {
    for (const word of ['استخدام', 'اجتماع', 'إنتاج', 'إلى', 'أحمد', 'اعداد', 'علي', 'مدرسه', 'مسؤول', 'مسئول', 'اسمه', 'ابن', 'إن', 'أن', 'ان', 'الله', 'اللجنة', 'والد', 'وان', 'فان', 'اعلام', 'إطلاع', 'إسلام', 'الإنترنت', 'أسماء', 'اخر', 'انتخاب', 'إستراتيجية', 'فالإدارة', 'لام', 'المكان', 'لامس', 'فاهم', 'كامل', 'باسم', 'الاشراف', 'اشعار']) expect([word, fix(word)]).toEqual([word, null]);
  });

  it('never reports its own corrections', () => {
    for (const word of ['إستخدام', 'الاجراءات', 'اكثر', 'شئ', 'بادارته', 'الإثنين', 'ابتداءا']) expect(fix(fix(word) ?? '')).toBeNull();
  });
});

describe('other common mistakes', () => {
  it('corrects what is always wrong', () => {
    const wrong: readonly (readonly [string, string])[] = [
      ['هذة', 'هذه'], ['وهذة', 'وهذه'], ['لة', 'له'], ['اللذي', 'الذي'], ['الذى', 'الذي'], ['لذالك', 'لذلك'], ['اليه', 'إليه'],
      ['كتبو', 'كتبوا'], ['وذهبو', 'وذهبوا'], ['يكتبو', 'يكتبوا'], ['أرجوا', 'أرجو'], ['مهندسوا', 'مهندسو'],
      ['ظرورة', 'ضرورة'], ['نضام', 'نظام'], ['الموضفين', 'الموظفين'], ['بالإظافة', 'بالإضافة'], ['إبن', 'ابن'], ['الإبن', 'الابن'], ['إبنته', 'ابنته'],
      ['المدرسه', 'المدرسة'], ['للشركه', 'للشركة'], ['رساله', 'رسالة'], ['السعوديه', 'السعودية'], ['الاداره', 'الإدارة'],
      ['شكرن', 'شكراً'], ['جدن', 'جداً'], ['أنتي', 'أنتِ'], ['مساءًا', 'مساءً'], ['سماءاً', 'سماءً'], ['التفائل', 'التفاؤل'],
    ];
    for (const [is, should] of wrong) expect([is, fix(is)]).toEqual([is, should]);
  });

  it('leaves words alone that end in ه or و for a good reason, or only look like a mistake', () => {
    for (const word of ['الله', 'والله', 'بالله', 'لله', 'المياه', 'الوجه', 'الفقه', 'الاتجاه', 'التوجيه', 'الانتباه', 'المكروه', 'والده', 'والديه', 'التزامه', 'التزمه', 'التمسه', 'للغته', 'عليه', 'كتابه', 'يدعو', 'أخو', 'نحو', 'عدو', 'وجدن', 'وفية', 'فلة', 'نضيف', 'منضم', 'أبني', 'خسرو', 'كتبوا', 'هذه', 'التشوّه']) expect([word, fix(word)]).toEqual([word, null]);
  });

  it('needs the words beside it for "مدرسه" and "أن"', () => {
    expect(correctSpelling('مدرسه', 'كبيرة')).toBe('مدرسة');
    expect(correctSpelling('شركه', null, 'هذه')).toBe('شركة');
    expect(correctSpelling('مدرسه', 'أحمد')).toBeNull();
    expect(doubtfulSpelling('مدرسه')).toBe('مدرسة');
    expect(doubtfulSpelling('كتابه')).toBeNull();
    expect(correctSpelling('أن', null, 'قال')).toBe('إن');
    expect(correctSpelling('أنه', null, 'وقال')).toBe('إنه');
    expect(correctSpelling('أن', null, 'يريد')).toBeNull();
  });

  it('never reports its own corrections', () => {
    for (const word of ['هذة', 'كتبو', 'الاداره', 'الوضيفه', 'شكرن', 'مساءًا', 'إبن', 'أنتي']) expect(fix(fix(word) ?? '')).toBeNull();
  });
});
