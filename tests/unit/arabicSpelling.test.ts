/** Mistakes with the hamza that Fix Arabic Direction offers to correct. */
import { describe, expect, it } from 'vitest';
import { correctSpelling } from '@core/engines/direction/spellingRules';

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
