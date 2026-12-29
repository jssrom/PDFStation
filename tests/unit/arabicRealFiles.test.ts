/**
 * Real Arabic PDFs from real producers (see tests/fixtures/arabic/README.md).
 *
 * Every other unit test builds its PDFs in code. These files come from LibreOffice, Chrome,
 * Apple Quartz, Apple pstopdf, WeasyPrint and Apache FOP, which write Arabic text layers in very
 * different (and often broken) ways. That is where the Arabic bugs live.
 *
 * `it.fails(...)` marks a KNOWN GAP: the test describes the behaviour we want and is expected to
 * fail today. When a fix lands, Vitest reports it as an unexpected pass; then change it to `it`.
 */
import fs from 'node:fs';
import path from 'node:path';
import { PDFDocument } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import { executeArabicTextFixer, extractArabicTextFromPdfBuffer } from '@core/engines/campus/arabicTextFixer';
import { executeExtractTablesCsv } from '@core/engines/campus/extractionEngine';
import { executeChapterWordCount } from '@core/engines/student/studentExpansionEngine';
import { extractRootOutlines } from '@core/engines/structural/outlineBuilder';
import { executeStructuralOperation } from '@core/engines/structural/structuralEngine';
import { executeRedactBySearch } from '@core/engines/teacher/teacherEngine';
import { executeSecurityOperation } from '@core/engines/wasm/securityEngine';
import { inspectPdfBuffer } from '@core/inspection/pdfInspector';
import { openLocalPdfJsDocument } from '@core/rendering/pdfjsLoader';
import { asDocumentId, type OutputArtifact } from '@core/types';

const FIXTURES = path.resolve(__dirname, '../fixtures/arabic');
const ID = asDocumentId('arabic-fixture');
const noProgress = (): void => undefined;
const SLOW = { timeout: 60_000 };

function load(name: string): ArrayBuffer {
  const bytes = fs.readFileSync(path.join(FIXTURES, name));
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
}

function firstArtifact(out: readonly OutputArtifact[] | { readonly artifacts: readonly OutputArtifact[] }): OutputArtifact {
  const list: readonly OutputArtifact[] = 'artifacts' in out ? out.artifacts : out;
  const first = list[0];
  if (first === undefined) throw new Error('engine returned no output file');
  return first;
}

async function pdfText(buffer: ArrayBuffer): Promise<string> {
  const doc = await openLocalPdfJsDocument(new Uint8Array(buffer));
  try {
    let text = '';
    for (let i = 1; i <= doc.numPages; i++) {
      const page = await doc.getPage(i);
      const content = await page.getTextContent();
      text += content.items.map((item) => ('str' in item ? item.str : '')).join(' ') + '\n';
    }
    return text;
  } finally {
    await doc.destroy();
  }
}

async function redact(file: string, terms: readonly string[]): Promise<Awaited<ReturnType<typeof executeRedactBySearch>>> {
  return await executeRedactBySearch(
    { tool: 'redact-by-search', documentId: ID, patternsText: terms.join('\n'), caseSensitive: false, dpi: 150, outputFileName: 'redacted.pdf' },
    { [ID]: load(file) },
    noProgress,
  );
}

function matchCount(report: Awaited<ReturnType<typeof redact>>['redactionReport'], term: string): number {
  return report.termStats.find((s) => s.term === term)?.matchCount ?? -1;
}

const ALL_FIXTURES: ReadonlyArray<readonly [string, number]> = [
  ['apache-fop-glyph-layout-actualtext.pdf', 1],
  ['apache-fop-glyph-layout.pdf', 1],
  ['apple-pstopdf-cid-truetype.pdf', 1],
  ['apple-quartz-bidi-sample.pdf', 1],
  ['chrome-exam-notice-highlighted.pdf', 1],
  ['chrome-exam-notice-v2.pdf', 1],
  ['chrome-exam-notice.pdf', 1],
  ['chrome-loose-letters.pdf', 1],
  ['chrome-mixed-lines.pdf', 1],
  ['chrome-noto-naskh.pdf', 1],
  ['chrome-table-with-marks.pdf', 1],
  ['chrome-two-columns.pdf', 1],
  ['libreoffice-fully-vowelled.pdf', 1],
  ['libreoffice-justified.pdf', 1],
  ['libreoffice-lists.pdf', 1],
  ['libreoffice-mixed-lines.pdf', 1],
  ['libreoffice-report-3-pages.pdf', 3],
  ['presentation-forms-visual-and-logical.pdf', 1],
  ['scanned-report-page-1.pdf', 1],
  ['weasyprint-habibi-rotated.pdf', 4],
  ['weasyprint-habibi.pdf', 1],
];

describe('Real Arabic PDFs: inspection', () => {
  it('lists every fixture in this test, so none is added without coverage', () => {
    const onDisk = fs.readdirSync(FIXTURES).filter((n) => n.endsWith('.pdf')).sort();
    expect(onDisk).toEqual(ALL_FIXTURES.map(([name]) => name));
  });

  it.each(ALL_FIXTURES)('opens %s with %i page(s) and does not call it corrupted', async (name, pages) => {
    const report = await inspectPdfBuffer(ID, name, load(name));
    expect(report.pageCount).toBe(pages);
    expect(report.isCorrupted).toBe(false);
  });

  it('recognises the scanned report as having no text layer', async () => {
    const report = await inspectPdfBuffer(ID, 'scan.pdf', load('scanned-report-page-1.pdf'));
    expect(report.estimatedHasTextLayer).toBe(false);
  });
});

describe('Real Arabic PDFs: merge and password', () => {
  it('merges LibreOffice and Chrome files, keeping bookmarks and adding the Arabic title', SLOW, async () => {
    const a = asDocumentId('report');
    const b = asDocumentId('notice');
    const out = await executeStructuralOperation(
      {
        tool: 'merge',
        pages: [
          { documentId: a, sourcePageIndex: 0, rotation: 0 },
          { documentId: a, sourcePageIndex: 1, rotation: 0 },
          { documentId: a, sourcePageIndex: 2, rotation: 0 },
          { documentId: b, sourcePageIndex: 0, rotation: 0 },
        ],
        preserveOutline: true,
        documentTitles: { [a]: 'تقرير الأداء', [b]: 'إشعار الاختبارات' },
        outputFileName: 'merged.pdf',
      },
      { [a]: load('libreoffice-report-3-pages.pdf'), [b]: load('chrome-exam-notice.pdf') },
      noProgress,
    );
    const merged = await PDFDocument.load(firstArtifact(out).buffer);
    expect(merged.getPageCount()).toBe(4);
    const titles = JSON.stringify(extractRootOutlines(merged));
    expect(titles).toContain('الفصل 2: تحليل النتائج'); // LibreOffice's own bookmark survives
    expect(titles).toContain('إشعار الاختبارات'); // the Arabic title we gave the Chrome file
  });

  it('encrypts with an Arabic password, opens with it and rejects a wrong one', SLOW, async () => {
    const encrypted = firstArtifact(
      await executeSecurityOperation(
        {
          tool: 'encrypt',
          documentId: ID,
          userPassword: 'كلمة_سر١٢٣',
          ownerPassword: 'مالك2026',
          permissions: { allowPrinting: true, allowCopying: false, allowModifying: false, allowAnnotations: false },
          outputFileName: 'locked.pdf',
        },
        { [ID]: load('chrome-exam-notice.pdf') },
      ),
    );
    expect(new TextDecoder('latin1').decode(new Uint8Array(encrypted.buffer))).toContain('/Encrypt');

    const unlocked = firstArtifact(
      await executeSecurityOperation({ tool: 'unlock', documentId: ID, password: 'كلمة_سر١٢٣', outputFileName: 'open.pdf' }, { [ID]: encrypted.buffer }),
    );
    expect((await PDFDocument.load(unlocked.buffer)).getPageCount()).toBe(1);

    await expect(
      executeSecurityOperation({ tool: 'unlock', documentId: ID, password: 'خطأ', outputFileName: 'open.pdf' }, { [ID]: encrypted.buffer }),
    ).rejects.toThrow();
  });
});

describe('Real Arabic PDFs: redact by search', () => {
  it('Chrome notice: finds Arabic and Latin terms, removes them and warns about the damaged text layer', SLOW, async () => {
    const result = await redact('chrome-exam-notice.pdf', ['سري', 'REG-2026/1187']);
    expect(matchCount(result.redactionReport, 'سري')).toBe(1);
    expect(matchCount(result.redactionReport, 'REG-2026/1187')).toBe(1);
    expect(result.redactionReport.damagedTextLayerDetected).toBe(true);
    expect(await pdfText(firstArtifact(result).buffer)).not.toContain('REG-2026/1187');
  });

  it('Apple pstopdf: finds a word drawn with a lam-kha ligature', SLOW, async () => {
    const result = await redact('apple-pstopdf-cid-truetype.pdf', ['الخطوط']);
    expect(matchCount(result.redactionReport, 'الخطوط')).toBe(4);
  });

  it('WeasyPrint: finds a word written with diacritics when searched without them', SLOW, async () => {
    const result = await redact('weasyprint-habibi.pdf', ['حبيبي']);
    expect(matchCount(result.redactionReport, 'حبيبي')).toBe(2);
  });

  it('Apple Quartz: finds Arabic words in mixed Arabic, Latin and Arabic-Indic text', SLOW, async () => {
    const result = await redact('apple-quartz-bidi-sample.pdf', ['العربية', 'يناير']);
    expect(matchCount(result.redactionReport, 'العربية')).toBe(3);
    expect(matchCount(result.redactionReport, 'يناير')).toBe(1);
  });

  it('LibreOffice: finds the Arabic name in the table (dotted letters read through MuPDF)', SLOW, async () => {
    const result = await redact('libreoffice-report-3-pages.pdf', ['البلوشي', '120231234']);
    expect(matchCount(result.redactionReport, '120231234')).toBe(1);
    expect(matchCount(result.redactionReport, 'البلوشي')).toBeGreaterThanOrEqual(1);
    expect(result.redactionReport.missedTerms).toHaveLength(0);
    expect(await pdfText(firstArtifact(result).buffer)).not.toContain('120231234');
  });

  it('Chrome notice: finds both occurrences of a word (title and paragraph)', SLOW, async () => {
    const result = await redact('chrome-exam-notice.pdf', ['الاختبارات']);
    expect(matchCount(result.redactionReport, 'الاختبارات')).toBe(2);
  });
});

describe('Real Arabic PDFs: text extraction tools', () => {
  async function fixText(file: string): Promise<string> {
    const out = await executeArabicTextFixer(
      { tool: 'arabic-text-fixer', documentId: ID, reverseVisualRtlRuns: false, outputFormat: 'txt', outputFileName: 'fixed.txt' },
      { [ID]: load(file) },
      noProgress,
    );
    return out.extractedText;
  }

  it('Arabic Text Fixer: repairs the Apple ligature file', SLOW, async () => {
    expect(await fixText('apple-pstopdf-cid-truetype.pdf')).toContain('انواع الخطوط العربية');
  });

  it('Arabic Text Fixer: reads presentation forms in both visual and logical order', SLOW, async () => {
    const text = await fixText('presentation-forms-visual-and-logical.pdf');
    expect(text).toContain('تستخدم كلمة آلو أو هلو في مختلف اللغات');
    expect(text).toContain('كرد على الهاتف أو ككلمة ترحيب');
  });

  it('Arabic Text Fixer: keeps fully vowelled LibreOffice words whole, vowels included', SLOW, async () => {
    const text = await fixText('libreoffice-fully-vowelled.pdf');
    expect(text).toContain('الطَّالِبُ أَحْمَدُ البَلُوشِيُّ حَصَلَ عَلَى المَرْتَبَةِ الأُولَى فِي');
    expect(text).toContain('إِنَّ القِرَاءَةَ مِفْتَاحُ العِلْمِ، وَالكِتَابَ خَيْرُ جَلِيسٍ.');
  });

  // The text both "mixed-lines" files were made from. Four of the 28 lines are left out: a page can
  // show them in only one way, but they can be typed in two (the side of "٪", of a tanween, of
  // "ISBN …", and "الله" as one character).
  const MIXED_LINES = [
    'اجتماع اللجنة يوم 14 مارس 2027 في الساعة 9:30 صباحًا',
    'السعر 12.500 ر.ع. شاملًا الضريبة (5%).',
    'نسبة الإنجاز 85% من الخطة، والباقي 15%.',
    'درجة الحرارة -5 ثم ارتفعت إلى +12 درجة.',
    'استخدم برنامج Microsoft Word 2021 لفتح الملف.',
    'هذا الرابط https://example.org/a/b?x=1 للتسجيل.',
    'الهاتف: +968 0000 0000 تحويلة 12',
    'الوزن 5 kg والطول 180 cm تقريبًا.',
    'قال المدير: «سنبدأ غدًا»، ثم انصرف.',
    'المادة (3) من القانون [رقم 25/2019] سارية.',
    'الإصدار v2.5.1 متاح (Beta) الآن.',
    'لا إله إلا الله، والسلام عليكم.',
    'من 10 إلى 20 طالبًا، أي ما بين 10-20.',
    'The word سلام means peace.',
    'Chapter 3: مقدمة في اللغة (Introduction)',
    'الفصل الأول: مقدمة',
    '1. البند الأول',
    '2. البند الثاني',
    'أ) الخيار الأول',
    'البريد: info@example.org، والموقع www.example.org.',
    'C++ و C# لغتا برمجة.',
    'هل وصلت الرسالة؟ نعم! وصلت.',
    'معدل A+ في مادة الرياضيات',
    'پاکستان اور گھر کے لیے چائے',
  ];

  it.each(['chrome-mixed-lines.pdf', 'libreoffice-mixed-lines.pdf'])('Arabic Text Fixer: %s comes out as it was typed', SLOW, async (file) => {
    const lines = (await fixText(file)).split('\n');
    // Same lines in the same order, though the English ones start from the other side of the page.
    expect(lines.filter((line) => MIXED_LINES.includes(line))).toEqual(MIXED_LINES);
  });

  it('Arabic Text Fixer: LibreOffice report keeps its words, sentences and table rows', SLOW, async () => {
    const text = await fixText('libreoffice-report-3-pages.pdf');
    expect(text).toContain('(خريف 2026). بلغ عدد الطلبة المسجلين 42 طالباً وطالبة، وبلغت نسبة النجاح 85٪، ومتوسط المعدل');
    expect(text).toContain('التراكمي GPA = 3.12 من 4.');
    expect(text).toContain('120231237 مريم بنت راشد الكندية COMP4501 77');
    expect(text).not.toContain('\uFFFD');
  });

  it('Arabic Text Fixer: reads the right column before the left one, and a table by rows', SLOW, async () => {
    const text = await fixText('chrome-two-columns.pdf');
    const at = ['دراسة عن رياح الساحل في عُمان', 'أولا تتغير الرياح على الساحل', 'ثانيا يغير الموسم هذه الصورة', 'المحطة السرعة الشهر', 'صلالة ١٨ يوليو'].map((s) => text.indexOf(s));
    expect(at).not.toContain(-1);
    expect(at).toEqual([...at].sort((a, b) => a - b));
  });

  it('Arabic Text Fixer: says when a page needs OCR instead of passing broken text for good', SLOW, async () => {
    expect(await fixText('scanned-report-page-1.pdf')).toContain('قراءة النص من الصور والمسح');
    expect(await fixText('weasyprint-habibi.pdf')).toContain('Read Text in Scans & Photos');
    expect(await fixText('chrome-exam-notice.pdf')).not.toContain('OCR');

    const scanned = await extractArabicTextFromPdfBuffer(load('scanned-report-page-1.pdf'));
    expect(scanned.pageVerdicts).toEqual([{ page: 1, state: 'needs-ocr', reason: 'no-text' }]);
    const report = await extractArabicTextFromPdfBuffer(load('libreoffice-report-3-pages.pdf'));
    expect(report.pageVerdicts.map((v) => v.state)).toEqual(['ok', 'ok', 'ok']);
  });

  it('Arabic Text Fixer: reads the Chrome notice, whose letters pdf.js loses', SLOW, async () => {
    const text = await fixText('chrome-exam-notice.pdf');
    expect(text).toContain('جدول الاختبارات النهائية');
    expect(text).toContain('يسر عمادة القبول والتسجيل');
    expect(text).not.toContain('\u0000');
  });

  it('Tables to CSV: keeps Latin cells and writes no control characters', SLOW, async () => {
    for (const file of ['chrome-exam-notice.pdf', 'libreoffice-report-3-pages.pdf']) {
      const out = await executeExtractTablesCsv({ tool: 'extract-tables-csv', documentId: ID, outputFileName: 'tables.csv' }, { [ID]: load(file) }, noProgress);
      const csv = new TextDecoder().decode(firstArtifact(out).buffer);
      // eslint-disable-next-line no-control-regex -- the point of the test is to find control characters
      expect(csv).not.toMatch(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/);
      if (file.startsWith('chrome')) expect(csv).toContain('COMP2101');
    }
  });

  it('Tables to CSV: reads the Arabic course names in the Chrome table', SLOW, async () => {
    const out = await executeExtractTablesCsv({ tool: 'extract-tables-csv', documentId: ID, outputFileName: 'tables.csv' }, { [ID]: load('chrome-exam-notice.pdf') }, noProgress);
    expect(new TextDecoder().decode(firstArtifact(out).buffer)).toContain('هياكل البيانات');
  });

  it('Chapter Word Count: counts about 676 real words, with both chapters found', SLOW, async () => {
    const out = await executeChapterWordCount(
      { tool: 'chapter-word-count', documentId: ID, wordLimitPerChapter: 3000, excludeCoverPages: 0, excludeLastPages: 0, outputBaseName: 'words' },
      { [ID]: load('libreoffice-report-3-pages.pdf') },
      noProgress,
    );
    const total = out.chapters.reduce((sum, c) => sum + c.wordCount, 0);
    expect(total).toBeGreaterThan(676 * 0.8);
    expect(total).toBeLessThan(676 * 1.2);
    // The intro page before "الفصل 2" plus the two chapters.
    expect(out.chapters).toHaveLength(3);
    expect(out.chapters.map((c) => c.chapterTitle).join(' ')).toContain('الفصل 2');
  });
});
