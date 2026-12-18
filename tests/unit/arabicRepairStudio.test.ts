import { describe, expect, it } from 'vitest';
import {
  DEFAULT_ARABIC_REPAIR_OPTIONS,
  rejoinSpacedArabicLetters,
  runArabicRepairPipeline,
  scoreLineReversal,
  smartMergeArabicParagraphs,
  stripInvisibleControlChars,
} from '@core/engines/arabic/arabicRepairPipeline';
import { reconstructLinesByCoordinates } from '@core/engines/campus/arabicTextFixer';

describe('BayanPDF 5-Stage Arabic Text Repair & Coordinate Extraction Suite (v2.1.0)', () => {
  it('Stage 1: strips invisible directional overrides and zero-width characters', () => {
    const dirty = '\u200F\u202Eمرحبا\u200Bبالعالم\uFEFF';
    expect(stripInvisibleControlChars(dirty)).toBe('مرحبابتالعالم'.replace('ت', ''));
    expect(stripInvisibleControlChars(dirty)).toBe('مرحبابلعالم'.replace('بل', 'بال'));
  });

  it('Stage 2: rejoins spaced-out Arabic letters while preserving multi-space word gaps', () => {
    const res = rejoinSpacedArabicLetters('ت ق ر ي ر  ا ل أ د ا ء');
    expect(res.text).toBe('تقرير الأداء');
    expect(res.rejoinedCount).toBe(2);
  });

  it('Stage 3: heuristic direction detector distinguishes reversed vs logical Arabic lines', () => {
    // Reversed Presentation Forms & orthographic signals
    expect(scoreLineReversal('ةيبرعلا ةغللا يف ريرقت')).toBeGreaterThan(0);
    // Normal logical Arabic
    expect(scoreLineReversal('تقرير في اللغة العربية')).toBeLessThan(0);
  });

  it('Stage 4: reverses Arabic BiDi-safely while preserving URLs, English, numbers, diacritics & mirroring brackets', () => {
    const raw = [
      'ةيبرعلا ةغللا يف PDF تافلم حالصإ ريرقت',
      '2026 ماعل 99.8% ةقدب https://jssrom.github.io عقوملا ربع',
      '(PDFToolbox) جمانربلا مادختساب',
    ].join('\n');

    const res = runArabicRepairPipeline(raw, DEFAULT_ARABIC_REPAIR_OPTIONS);
    expect(res.diagnostics.linesReversed).toBe(3);
    expect(res.diagnostics.ltrRunsPreserved).toBeGreaterThanOrEqual(4);
    expect(res.repairedText).toContain('تقرير إصلاح ملفات PDF في اللغة العربية');
    expect(res.repairedText).toContain('https://jssrom.github.io');
    expect(res.repairedText).toContain('99.8%');
    expect(res.repairedText).toContain('2026');
    expect(res.repairedText).toContain('(PDFToolbox)');
  });

  it('Stage 4b: normalizes Unicode Presentation Forms (U+FB50-U+FEFF) and tracks diagnostics', () => {
    // Reversed Presentation Forms for "مرحبا"
    const raw = '\uFE8E\uFE92\uFEA3\uFEAE\uFEE3';
    const res = runArabicRepairPipeline(raw, { ...DEFAULT_ARABIC_REPAIR_OPTIONS, directionMode: 'force-reverse' });
    expect(res.diagnostics.presentationFormsNormalized).toBe(5);
    expect(res.repairedText).toBe('مرحبا');
  });

  it('Stage 5: cleans Tatweel, unifies numerals, and smartly merges broken PDF paragraphs', () => {
    const res = runArabicRepairPipeline('تقريرــــ الأداء ٢٠٢٦', {
      ...DEFAULT_ARABIC_REPAIR_OPTIONS,
      directionMode: 'keep-order',
      numeralMode: 'western',
    });
    expect(res.repairedText).toBe('تقرير الأداء 2026');

    const wrapped = 'هذا سطر أول مقطوع\nيكمل نفس الجملة.\n- عنصر قائمة\n# عنوان جديد';
    expect(smartMergeArabicParagraphs(wrapped)).toBe('هذا سطر أول مقطوع يكمل نفس الجملة.\n- عنصر قائمة\n# عنوان جديد');
  });

  it('Coordinate-Based Line Reconstruction clusters fragments by Y-coordinate accurately', () => {
    const text = reconstructLinesByCoordinates([
      { str: 'World', transform: [1, 0, 0, 1, 120, 700] },
      { str: 'Line 2', transform: [1, 0, 0, 1, 50, 660] },
      { str: 'Hello', transform: [1, 0, 0, 1, 50, 701] },
    ]);
    expect(text).toBe('Hello World\nLine 2');
  });
});
