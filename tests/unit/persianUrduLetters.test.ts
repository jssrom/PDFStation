/**
 * Suggestion 1 (v5.9): Persian and Urdu letters (پ چ ژ گ ک ی ے ٹ ڈ ڑ ں ھ ہ) are part of the Arabic
 * script. The text repair, search and word count only knew U+0621–U+064A, so names with these
 * letters fell apart or could not be found.
 */
import { describe, expect, it } from 'vitest';
import { countNormalizedWords, normalizeArabicKeyForMatch, rejoinSplitArabicLetters } from '@core/engines/arabic/arabicTextCore';
import { rejoinSpacedArabicLetters } from '@core/engines/arabic/arabicRepairPipeline';
import { normalizeArabicForSearch } from '@core/utils/arabicSearchIndex';

describe('Persian and Urdu letters', () => {
  it('rejoins a word whose letters came out one by one, including گ and پ', () => {
    expect(rejoinSplitArabicLetters('گ ل ز ا ر')).toBe('گلزار');
    expect(rejoinSpacedArabicLetters('پ ا ک س ت ا ن').text).toBe('پاکستان');
  });

  it('counts words written with Urdu letters', () => {
    expect(countNormalizedWords('پاکستان زندہ باد')).toBe(3);
    expect(countNormalizedWords('ٹیچر کی ڈائری')).toBe(3);
  });

  it('finds Arabic spellings when the PDF uses the Persian or Urdu letter, and back', () => {
    expect(normalizeArabicForSearch('کتاب')).toBe(normalizeArabicForSearch('كتاب'));
    expect(normalizeArabicForSearch('مدرسہ')).toBe(normalizeArabicForSearch('مدرسه'));
    expect(normalizeArabicKeyForMatch('علی')).toBe(normalizeArabicKeyForMatch('علي'));
  });
});
