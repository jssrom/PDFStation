import fs from 'node:fs';
import path from 'node:path';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import { splitLogicalOcrEmissionTokens } from '@core/engines/campus/ocrEngine';
import { fontCanEncodeChar, splitMixedFontRuns } from '@core/engines/everyday/officeToPdfEngine';
import { executeThesisFormatCheck } from '@core/engines/student/studentRevisionEngine';
import { asDocumentId } from '@core/types';
import { validateLocalizedNumericDraft } from '@ui/components/NumericUnitField';

const REPO_ROOT = path.resolve(__dirname, '../../..');

describe('Clip + Draft Stage 2 Review Bug & QA Fixes', () => {
  it('Fix 1: splits Arabic OCR lines into logical grapheme tokens while keeping Latin words and dates intact', () => {
    const tokens = splitLogicalOcrEmissionTokens('العهد الدولي PDF Station 2026');
    // Arabic words split into logical order graphemes so fontkit never reverses Tj glyph stream
    expect(tokens.slice(0, 5)).toEqual(['ا', 'ل', 'ع', 'ه', 'د']);
    expect(tokens).toContain('PDF');
    expect(tokens).toContain('Station');
    expect(tokens).toContain('2026');
  });

  it('Fix 2: rejects .notdef (glyph ID 0) in fontCanEncodeChar so Latin runs fall back to Helvetica', async () => {
    const doc = await PDFDocument.create();
    const helvetica = await doc.embedFont(StandardFonts.Helvetica);

    // Simulate an Arabic-only font where encodeText does not throw, but Latin 'P' maps to glyph ID 0 (.notdef)
    const fakeArabicFont = {
      encodeText: () => '',
      embedder: {
        font: {
          hasGlyphForCodePoint: (cp: number) => cp >= 0x0600,
          glyphForCodePoint: (cp: number) => ({ id: cp >= 0x0600 ? 42 : 0 }),
        },
      },
    } as unknown as typeof helvetica;

    expect(fontCanEncodeChar(fakeArabicFont, 'ن')).toBe(true);
    expect(fontCanEncodeChar(fakeArabicFont, 'P')).toBe(false);

    const runs = splitMixedFontRuns('PDF نموذج', fakeArabicFont, helvetica);
    expect(runs.some((r) => r.isFallback && r.text.includes('PDF'))).toBe(true);
    expect(runs.some((r) => !r.isFallback && r.text.includes('نموذج'))).toBe(true);
  });

  it('Fixes 3–5: normalizes Arabic/Persian numerals, rejects 3abc and 1.5 in integer mode, and localizes stepper labels', () => {
    expect(validateLocalizedNumericDraft('٣', 1, 4, true)).toEqual({ valid: true, numericValue: 3 });
    expect(validateLocalizedNumericDraft('۲', 1, 4, true)).toEqual({ valid: true, numericValue: 2 });
    expect(validateLocalizedNumericDraft('3abc', 1, 4, true)).toEqual({ valid: false, reason: 'invalid-format' });
    expect(validateLocalizedNumericDraft('1.5', 1, 4, true)).toEqual({ valid: false, reason: 'integer-required' });
    expect(validateLocalizedNumericDraft('9', 1, 4, true)).toEqual({ valid: false, numericValue: 9, reason: 'out-of-range' });

    const numSrc = fs.readFileSync(path.join(REPO_ROOT, 'src/ui/components/NumericUnitField.tsx'), 'utf8');
    expect(numSrc).toContain('إنقاص ${label}');
    expect(numSrc).toContain('زيادة ${label}');
  });

  it('Fixes 6–8: warns on low-res Photo-to-Text, labels Vector Simulator + Press Spec JSON errors, and qualifies Thesis closing verdict', async () => {
    const everydaySrc = fs.readFileSync(path.join(REPO_ROOT, 'src/ui/components/EverydayToolPanels.tsx'), 'utf8');
    expect(everydaySrc).toContain('photoOcrDims.width < 600');

    const designerSrc = fs.readFileSync(path.join(REPO_ROOT, 'src/ui/components/DesignerToolPanels.tsx'), 'utf8');
    expect(designerSrc).toContain('Vector Logo Offset Simulator');
    expect(designerSrc).toContain('Invalid Press Spec JSON');

    // Thesis report closing sentence repeats "compliant within tolerance" when tolerance notes exist
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const p = doc.addPage([595, 842]);
    p.drawText('Line one of thesis body text', { x: 69, y: 740, size: 12, font });
    p.drawText('Line two of thesis body text', { x: 69, y: 726, size: 12, font });
    const bytes = await doc.save();
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    const id = asDocumentId('thesis-qual');

    const res = await executeThesisFormatCheck(
      {
        tool: 'thesis-format-check',
        documentId: id,
        rules: { minMarginMm: 25, minFontSizePt: 12, maxFontSizePt: 12, minLineSpacingRatio: 1.2 },
        outputBaseName: 'thesis',
      },
      { [id]: copy.buffer },
      () => {},
    );
    expect(res.audit.status).toBe('compliant-within-tolerance');
    expect(res.extractedText).toContain('compliant within tolerance');
    expect(res.extractedText).not.toContain('strictly complies');
  });
});
