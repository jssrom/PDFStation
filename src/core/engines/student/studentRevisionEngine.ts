import { createAnyTextWriter } from '../../utils/anyTextWriter';
import fontkit from '../../utils/arabicFontkit';
import { zipSync, type Zippable } from 'fflate';
import { PDFDocument, PageSizes, StandardFonts, rgb, type PDFFont } from 'pdf-lib';
import { PdfToolboxDomainError } from '../../errors';
import type { DocumentId, OutputArtifact } from '../../types';
import type { Stage5ToolOperation, ThesisFormatRules } from '../../types.student';
import { openLocalPdfJsDocument } from '../../rendering/pdfjsLoader';
import { drawBiDiText, measureBiDiTextWidth } from '../../utils/bidiPdfDraw';
import { getVisualPageGeometry, visualToPdfCoords } from '../../utils/pageGeometry';
import {
  containsArabicScript,
  prepareArabicPdfText,
  sanitizeFileName,
  sanitizeForWinAnsi,
  sanitizeZipEntryName,
} from '../../utils/securityUtils';
import { escapeCsvCell } from '../campus/extractionEngine';
import { encodeRgbaBuffer, openMuPdfRasterSession } from '../raster/mupdfRasterizer';
import { attachRootOutlines, type OutlineEntrySpec } from '../structural/outlineBuilder';
import type { ProgressCallback } from '../structural/structuralEngine';
import { copyPagesClean, savePdfClean } from '../../utils/pdfCleanSave';

const PT_TO_MM = 25.4 / 72;

function toIndependentBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

function getBytes(sourceBuffers: Readonly<Record<DocumentId, ArrayBuffer>>, docId: DocumentId): Uint8Array {
  const buf = sourceBuffers[docId];
  if (buf === undefined) throw new PdfToolboxDomainError('UNKNOWN_PROCESSING_ERROR', `Missing document: ${docId}`);
  return new Uint8Array(buf);
}

export interface CitationCrossCheckSummary {
  readonly citedKeys: readonly string[];
  readonly referenceKeys: readonly string[];
  readonly missingInReferences: readonly string[];
  readonly uncitedReferences: readonly string[];
}

/**
 * Pure citation cross-checker supporting APA "(Surname, 2025)" and IEEE "[1]" patterns.
 */
export function analyzeCitationCrossCheck(fullText: string): CitationCrossCheckSummary {
  // Split document into body vs references section
  const refHeaderMatch = /\n\s*(?:references|bibliography|works cited|المراجع|قائمة المراجع)\s*\n/i.exec(fullText);
  const splitIdx = refHeaderMatch !== null ? refHeaderMatch.index : Math.floor(fullText.length * 0.8);
  const bodyText = fullText.slice(0, splitIdx);
  const refText = fullText.slice(splitIdx);

  const citedSet = new Set<string>();
  const refSet = new Set<string>();

  // 1. Author-Year citations like (Al-Harthi, 2025) or (Smith & Doe, 2024)
  const apaInText = /\(([A-Z\u0621-\u064A\u066E-\u06D3\u06FA-\u06FC][\w\u0621-\u064A\u066E-\u06D3\u06FA-\u06FC\-'.]+)(?:\s+(?:et\s+al\.|&|and|و)\s+[\w\u0621-\u064A\u066E-\u06D3\u06FA-\u06FC\-'.]+)?,\s*(\d{4})[a-z]?\)/g;
  let m = apaInText.exec(bodyText);
  while (m !== null) {
    const surname = (m[1] ?? '').toLowerCase();
    const year = m[2] ?? '';
    if (surname.length >= 2 && year.length === 4) citedSet.add(`${surname} (${year})`);
    m = apaInText.exec(bodyText);
  }

  // Author-Year reference entries: "Al-Harthi, F. (2025)."
  const apaRef = /(?:^|\n)\s*([A-Z\u0621-\u064A\u066E-\u06D3\u06FA-\u06FC][\w\u0621-\u064A\u066E-\u06D3\u06FA-\u06FC\-'.]+),[^\n]{0,120}\((\d{4})[a-z]?\)/g;
  let rm = apaRef.exec(refText);
  while (rm !== null) {
    const surname = (rm[1] ?? '').toLowerCase();
    const year = rm[2] ?? '';
    if (surname.length >= 2 && year.length === 4) refSet.add(`${surname} (${year})`);
    rm = apaRef.exec(refText);
  }

  // 2. IEEE numeric citations like [1], [2, 3]
  const ieeeInText = /\[(\d{1,3})(?:\s*,\s*(\d{1,3}))*\]/g;
  let im = ieeeInText.exec(bodyText);
  while (im !== null) {
    const nums = im[0].match(/\d{1,3}/g) ?? [];
    for (const n of nums) citedSet.add(`[${n}]`);
    im = ieeeInText.exec(bodyText);
  }

  const ieeeRef = /(?:^|\n)\s*\[(\d{1,3})\]\s+\S/g;
  let irm = ieeeRef.exec(refText);
  while (irm !== null) {
    if (irm[1] !== undefined) refSet.add(`[${irm[1]}]`);
    irm = ieeeRef.exec(refText);
  }

  const citedKeys = Array.from(citedSet).sort();
  const referenceKeys = Array.from(refSet).sort();
  const missingInReferences = citedKeys.filter((k) => !refSet.has(k));
  const uncitedReferences = referenceKeys.filter((k) => !citedSet.has(k));

  return { citedKeys, referenceKeys, missingInReferences, uncitedReferences };
}

/**
 * Student 1: Citation Cross-Check — finds in-text citations missing from References
 * and References never cited in the body text.
 */
export async function executeCitationCrossCheck(
  op: Extract<Stage5ToolOperation, { readonly tool: 'citation-crosscheck' }>,
  sourceBuffers: Readonly<Record<DocumentId, ArrayBuffer>>,
  onProgress: ProgressCallback,
): Promise<{ readonly artifacts: readonly OutputArtifact[]; readonly extractedText: string; readonly summary: CitationCrossCheckSummary }> {
  onProgress(10, 'extracting-document-text');
  const bytes = getBytes(sourceBuffers, op.documentId);
  const pdfJsDoc = await openLocalPdfJsDocument(bytes);
  const pageTexts: string[] = [];

  try {
    for (let i = 0; i < pdfJsDoc.numPages; i += 1) {
      const page = await pdfJsDoc.getPage(i + 1);
      try {
        const tc = await page.getTextContent();
        const lines: string[] = [];
        let cur = '';
        for (const it of tc.items) {
          cur += `${it.str ?? ''} `;
          if (it.hasEOL === true) { lines.push(cur.trim()); cur = ''; }
        }
        if (cur.trim().length > 0) lines.push(cur.trim());
        pageTexts.push(lines.join('\n'));
      } finally {
        page.cleanup();
      }
      onProgress(15 + Math.round(((i + 1) / Math.max(1, pdfJsDoc.numPages)) * 70), 'scanning-citations');
    }
  } finally {
    await pdfJsDoc.destroy();
  }

  const summary = analyzeCitationCrossCheck(pageTexts.join('\n\n'));
  const mdLines = [
    '# Citation Cross-Check Report',
    `- In-text citations detected: **${String(summary.citedKeys.length)}**`,
    `- Reference list entries detected: **${String(summary.referenceKeys.length)}**`,
    `- Missing from reference list: **${String(summary.missingInReferences.length)}**`,
    `- Uncited references: **${String(summary.uncitedReferences.length)}**`,
    '',
    '## Missing from References',
    ...(summary.missingInReferences.length > 0
      ? summary.missingInReferences.map((k) => `- ⚠ \`${k}\` cited in text but not found in References`)
      : ['- ✓ All in-text citations appear in References.']),
    '',
    '## Never Cited in Body Text',
    ...(summary.uncitedReferences.length > 0
      ? summary.uncitedReferences.map((k) => `- ⚠ \`${k}\` listed in References but never cited in body`)
      : ['- ✓ Every reference entry is cited in the text.']),
  ];
  const csvLines = ['Citation Key,Issue'];
  for (const k of summary.missingInReferences) csvLines.push(`${escapeCsvCell(k)},Missing from References`);
  for (const k of summary.uncitedReferences) csvLines.push(`${escapeCsvCell(k)},Uncited Reference`);

  const reportText = mdLines.join('\n');
  const csvBytes = new TextEncoder().encode(`\uFEFF${csvLines.join('\n')}`);
  onProgress(100, 'done');
  return {
    summary,
    extractedText: reportText,
    artifacts: [
      { fileName: sanitizeFileName(`${op.outputBaseName}-citation-audit`, '.csv'), mimeType: 'text/csv', byteLength: csvBytes.byteLength, buffer: toIndependentBuffer(csvBytes) },
    ],
  };
}

export type ThesisComplianceStatus =
  | 'compliant'
  | 'compliant-within-tolerance'
  | 'non-compliant'
  | 'unable-to-measure';

export interface ThesisFormatAuditResult {
  readonly measuredMinMarginMm: number;
  readonly medianFontSizePt: number;
  readonly medianLineSpacingRatio: number;
  readonly issues: readonly string[];
  readonly toleranceNotes: readonly string[];
  readonly status: ThesisComplianceStatus;
  readonly strictMode: boolean;
  readonly tolerancesApplied: {
    readonly marginMm: number;
    readonly fontSizePt: number;
    readonly lineSpacingRatio: number;
  };
  readonly passed: boolean;
}

export function evaluateThesisFormatMetrics(
  measuredMinMarginMm: number,
  medianFontSizePt: number,
  medianLineSpacingRatio: number,
  rules: ThesisFormatRules,
): ThesisFormatAuditResult {
  const strict = rules.strictMode === true;
  const marginTol = strict ? 0 : (rules.marginToleranceMm ?? 1.0);
  const fontTol = strict ? 0 : (rules.fontTolerancePt ?? 0.4);
  const spacingTol = strict ? 0 : (rules.lineSpacingTolerance ?? 0.08);

  const issues: string[] = [];
  const toleranceNotes: string[] = [];

  if (measuredMinMarginMm <= 0 && medianFontSizePt <= 0 && medianLineSpacingRatio <= 0) {
    return {
      measuredMinMarginMm: 0,
      medianFontSizePt: 0,
      medianLineSpacingRatio: 0,
      issues: ['Unable to measure text geometry (document may be scanned images without a text layer).'],
      toleranceNotes: [],
      status: 'unable-to-measure',
      strictMode: strict,
      tolerancesApplied: { marginMm: marginTol, fontSizePt: fontTol, lineSpacingRatio: spacingTol },
      passed: false,
    };
  }

  if (measuredMinMarginMm < rules.minMarginMm - marginTol) {
    issues.push(`Margin too narrow: measured ${measuredMinMarginMm.toFixed(1)} mm (rule: >= ${String(rules.minMarginMm)} mm, tolerance: -${marginTol.toFixed(1)} mm).`);
  } else if (measuredMinMarginMm < rules.minMarginMm) {
    toleranceNotes.push(`Margin ${measuredMinMarginMm.toFixed(1)} mm is below ${String(rules.minMarginMm)} mm but within -${marginTol.toFixed(1)} mm tolerance.`);
  }

  if (medianFontSizePt > 0) {
    if (medianFontSizePt < rules.minFontSizePt - fontTol || medianFontSizePt > rules.maxFontSizePt + fontTol) {
      issues.push(`Body font size out of range: measured ${medianFontSizePt.toFixed(1)} pt (rule: ${String(rules.minFontSizePt)}–${String(rules.maxFontSizePt)} pt, tolerance: ±${fontTol.toFixed(1)} pt).`);
    } else if (medianFontSizePt < rules.minFontSizePt || medianFontSizePt > rules.maxFontSizePt) {
      toleranceNotes.push(`Font size ${medianFontSizePt.toFixed(1)} pt is outside ${String(rules.minFontSizePt)}–${String(rules.maxFontSizePt)} pt but within ±${fontTol.toFixed(1)} pt tolerance.`);
    }
  }

  if (medianLineSpacingRatio > 0) {
    if (medianLineSpacingRatio < rules.minLineSpacingRatio - spacingTol) {
      issues.push(`Line spacing too tight: measured ${medianLineSpacingRatio.toFixed(2)}× (rule: >= ${String(rules.minLineSpacingRatio)}×, tolerance: -${spacingTol.toFixed(2)}×).`);
    } else if (medianLineSpacingRatio < rules.minLineSpacingRatio) {
      toleranceNotes.push(`Line spacing ${medianLineSpacingRatio.toFixed(2)}× is below ${String(rules.minLineSpacingRatio)}× but within -${spacingTol.toFixed(2)}× tolerance (enable Strict Mode to fail).`);
    }
  }

  const status: ThesisComplianceStatus =
    issues.length > 0
      ? 'non-compliant'
      : toleranceNotes.length > 0
        ? 'compliant-within-tolerance'
        : 'compliant';

  return {
    measuredMinMarginMm: Number(measuredMinMarginMm.toFixed(1)),
    medianFontSizePt: Number(medianFontSizePt.toFixed(1)),
    medianLineSpacingRatio: Number(medianLineSpacingRatio.toFixed(2)),
    issues,
    toleranceNotes,
    status,
    strictMode: strict,
    tolerancesApplied: { marginMm: marginTol, fontSizePt: fontTol, lineSpacingRatio: spacingTol },
    passed: issues.length === 0,
  };
}

/**
 * Student 2: Thesis Format Checker — measures real margins, font sizes, and line spacing
 * across the PDF via pdf.js text transforms and checks them against university rules.
 */
export async function executeThesisFormatCheck(
  op: Extract<Stage5ToolOperation, { readonly tool: 'thesis-format-check' }>,
  sourceBuffers: Readonly<Record<DocumentId, ArrayBuffer>>,
  onProgress: ProgressCallback,
): Promise<{ readonly artifacts: readonly OutputArtifact[]; readonly extractedText: string; readonly audit: ThesisFormatAuditResult }> {
  onProgress(15, 'measuring-layout');
  const bytes = getBytes(sourceBuffers, op.documentId);
  const pdfJsDoc = await openLocalPdfJsDocument(bytes);

  const fontSizes: number[] = [];
  const spacingRatios: number[] = [];
  let minMarginPt = Number.POSITIVE_INFINITY;

  try {
    const samplePages = Math.min(pdfJsDoc.numPages, 25);
    for (let i = 0; i < samplePages; i += 1) {
      const page = await pdfJsDoc.getPage(i + 1);
      try {
        const vp = page.getViewport({ scale: 1 });
        const tc = await page.getTextContent();
        const lineYs: number[] = [];
        for (const it of tc.items) {
          const str = (it.str ?? '').trim();
          const tr = it.transform;
          if (str.length < 3 || tr === undefined) continue;
          const fs = Math.hypot(tr[2] ?? 0, tr[3] ?? 0);
          if (fs >= 6 && fs <= 28) fontSizes.push(fs);
          const x = tr[4] ?? 0;
          const y = tr[5] ?? 0;
          const w = typeof it.width === 'number' && it.width > 0 ? it.width : str.length * fs * 0.45;
          // Ignore extreme header/footer lines near top/bottom 18pt
          if (y > 24 && y < vp.height - 24) {
            minMarginPt = Math.min(minMarginPt, Math.max(0, x), Math.max(0, vp.width - (x + w)));
            lineYs.push(y);
          }
        }
        lineYs.sort((a, b) => b - a);
        for (let k = 1; k < lineYs.length; k += 1) {
          const dy = (lineYs[k - 1] ?? 0) - (lineYs[k] ?? 0);
          if (dy >= 8 && dy <= 42) {
            const refFont = fontSizes[fontSizes.length - 1] ?? 12;
            spacingRatios.push(dy / Math.max(8, refFont));
          }
        }
      } finally {
        page.cleanup();
      }
      onProgress(20 + Math.round(((i + 1) / Math.max(1, samplePages)) * 70), 'auditing-format');
    }
  } finally {
    await pdfJsDoc.destroy();
  }

  const median = (arr: number[]): number => {
    if (arr.length === 0) return 0;
    const s = [...arr].sort((a, b) => a - b);
    return s[Math.floor(s.length / 2)] ?? 0;
  };

  const measuredMarginMm = Number.isFinite(minMarginPt) ? minMarginPt * PT_TO_MM : 0;
  const audit = evaluateThesisFormatMetrics(measuredMarginMm, median(fontSizes), median(spacingRatios), op.rules);

  const statusLabel =
    audit.status === 'compliant'
      ? '✓ COMPLIANT'
      : audit.status === 'compliant-within-tolerance'
        ? 'ℹ COMPLIANT WITHIN TOLERANCE'
        : audit.status === 'unable-to-measure'
          ? '❓ UNABLE TO MEASURE'
          : '⚠ NON-COMPLIANT';
  const regLine =
    op.rules.regulationName !== undefined && op.rules.regulationName.trim().length > 0
      ? `- Faculty Standard: **${op.rules.regulationName.trim()}**${op.rules.regulationVersion ? ` (${op.rules.regulationVersion.trim()})` : ''}${op.rules.effectiveDateIso ? ` — Effective: ${op.rules.effectiveDateIso.trim()}` : ''}`
      : '- Faculty Standard: **Custom Local Rules**';
  const mdLines = [
    `# Thesis Format Check — ${statusLabel}`,
    regLine,
    `- Mode: **${audit.strictMode ? 'Strict (0 tolerance)' : `Standard (tolerances: margin -${audit.tolerancesApplied.marginMm.toFixed(1)} mm, font ±${audit.tolerancesApplied.fontSizePt.toFixed(1)} pt, line spacing -${audit.tolerancesApplied.lineSpacingRatio.toFixed(2)}×)`}**`,
    `- Minimum text margin measured: **${String(audit.measuredMinMarginMm)} mm** (Rule: >= ${String(op.rules.minMarginMm)} mm)`,
    `- Median body font size: **${String(audit.medianFontSizePt)} pt** (Rule: ${String(op.rules.minFontSizePt)}–${String(op.rules.maxFontSizePt)} pt)`,
    `- Median line spacing: **${String(audit.medianLineSpacingRatio)}×** (Rule: >= ${String(op.rules.minLineSpacingRatio)}×)`,
    '',
    ...(audit.toleranceNotes.length > 0 ? ['## Tolerance Notes', ...audit.toleranceNotes.map((n) => `- ℹ ${n}`), ''] : []),
    ...(audit.issues.length > 0 ? ['## Violations', ...audit.issues.map((iss) => `- ⚠ ${iss}`)] : audit.status === 'compliant-within-tolerance' ? ['- ℹ Document formatting is **compliant within tolerance** (see Tolerance Notes above; enable Strict Mode for 0-tolerance enforcement).'] : ['- ✓ Document formatting strictly complies with the configured university rules.']),
  ];
  const txt = mdLines.join('\n');
  const reportBytes = new TextEncoder().encode(`\uFEFF${txt}`);
  onProgress(100, 'done');
  return {
    audit,
    extractedText: txt,
    artifacts: [
      { fileName: sanitizeFileName(`${op.outputBaseName}-format-report`, '.md'), mimeType: 'text/markdown', byteLength: reportBytes.byteLength, buffer: toIndependentBuffer(reportBytes) },
    ],
  };
}

/**
 * Student 3: Cheat-Sheet Builder — crops drawn formula/diagram boxes from any pages
 * and packs them cleanly onto compact A4 revision sheet(s).
 */
export async function executeCheatSheetBuilder(
  op: Extract<Stage5ToolOperation, { readonly tool: 'cheat-sheet-builder' }>,
  sourceBuffers: Readonly<Record<DocumentId, ArrayBuffer>>,
  onProgress: ProgressCallback,
): Promise<readonly OutputArtifact[]> {
  if (op.boxes.length === 0) {
    throw new PdfToolboxDomainError('EMPTY_PAGE_SELECTION', 'Draw at least one formula or diagram box on your PDF first.');
  }

  onProgress(10, 'cropping-revision-snippets');
  const session = await openMuPdfRasterSession(getBytes(sourceBuffers, op.documentId));
  const outDoc = await PDFDocument.create();
  const bold = await outDoc.embedFont(StandardFonts.HelveticaBold);

  const margin = 24;
  const gap = 10;
  const cols = op.columns;
  const pageW = PageSizes.A4[0];
  const pageH = PageSizes.A4[1];
  const colW = (pageW - margin * 2 - gap * (cols - 1)) / cols;

  const typed = await createAnyTextWriter(outDoc, [op.title]);
  let page = outDoc.addPage(PageSizes.A4);
  typed.write(page, op.title.trim() || 'A4 Revision Cheat Sheet', {
    x: margin,
    right: pageW - margin,
    y: pageH - 30,
    size: 13,
    font: bold,
    color: rgb(0.06, 0.2, 0.42),
  });
  const colCursors = Array.from({ length: cols }, () => pageH - 46);

  try {
    for (let i = 0; i < op.boxes.length; i += 1) {
      const box = op.boxes[i];
      if (box === undefined) continue;
      const pIdx = Math.max(0, Math.min(session.numPages - 1, box.pageIndex));
      const rendered = session.renderPageRgba(pIdx, 2);

      const sx = Math.max(0, Math.floor(box.xRatio * rendered.width));
      const sy = Math.max(0, Math.floor(box.yRatio * rendered.height));
      const sw = Math.max(8, Math.min(rendered.width - sx, Math.ceil(box.widthRatio * rendered.width)));
      const sh = Math.max(8, Math.min(rendered.height - sy, Math.ceil(box.heightRatio * rendered.height)));

      const cropped = new Uint8ClampedArray(sw * sh * 4);
      for (let row = 0; row < sh; row += 1) {
        const srcStart = ((sy + row) * rendered.width + sx) * 4;
        cropped.set(rendered.rgba.subarray(srcStart, srcStart + sw * 4), row * sw * 4);
      }

      const jpg = await encodeRgbaBuffer(cropped, sw, sh, 'image/jpeg', 0.9);
      const emb = await outDoc.embedJpg(jpg);
      const drawW = colW;
      const drawH = Math.min(pageH * 0.42, (sh / Math.max(1, sw)) * drawW);

      // Pick tallest available column (masonry packing)
      let bestCol = 0;
      for (let c = 1; c < cols; c += 1) {
        if ((colCursors[c] ?? 0) > (colCursors[bestCol] ?? 0)) bestCol = c;
      }

      if ((colCursors[bestCol] ?? 0) - drawH < margin) {
        page = outDoc.addPage(PageSizes.A4);
        for (let c = 0; c < cols; c += 1) colCursors[c] = pageH - margin;
        bestCol = 0;
      }

      const x = margin + bestCol * (colW + gap);
      const y = (colCursors[bestCol] ?? pageH - margin) - drawH;
      page.drawImage(emb, { x, y, width: drawW, height: drawH });
      page.drawRectangle({ x, y, width: drawW, height: drawH, borderColor: rgb(0.76, 0.82, 0.9), borderWidth: 0.5 });
      colCursors[bestCol] = y - gap;

      onProgress(15 + Math.round(((i + 1) / op.boxes.length) * 78), 'packing-cheat-sheet');
    }
  } finally {
    session.destroy();
  }

  const saved = await savePdfClean(outDoc);
  onProgress(100, 'done');
  return [{ fileName: op.outputFileName, mimeType: 'application/pdf', byteLength: saved.byteLength, buffer: toIndependentBuffer(saved) }];
}

/**
 * Student 4: Course Pack Builder — combines a semester's lecture PDFs into one PDF,
 * auto-titling each lecture from its first page text (or filename), inserting clean divider pages,
 * a Table of Contents page, and clickable bookmarks!
 */
export async function executeCoursePackBuilder(
  op: Extract<Stage5ToolOperation, { readonly tool: 'course-pack-builder' }>,
  sourceBuffers: Readonly<Record<DocumentId, ArrayBuffer>>,
  onProgress: ProgressCallback,
): Promise<readonly OutputArtifact[]> {
  if (op.documentIds.length === 0) {
    throw new PdfToolboxDomainError('EMPTY_PAGE_SELECTION', 'Load at least one lecture PDF to build a course pack.');
  }

  onProgress(10, 'detecting-lecture-titles');
  const outDoc = await PDFDocument.create();
  const hasFont = op.arabicFontBytes !== undefined && op.arabicFontBytes.byteLength > 0;
  let regular: PDFFont;
  let bold: PDFFont;
  if (op.arabicFontBytes !== undefined && op.arabicFontBytes.byteLength > 0) {
    outDoc.registerFontkit(fontkit);
    regular = await outDoc.embedFont(new Uint8Array(op.arabicFontBytes), {
      subset: false,
      features: { liga: true, rlig: true, calt: true, mark: true, mkmk: true },
    });
    bold = regular;
  } else {
    regular = await outDoc.embedFont(StandardFonts.Helvetica);
    bold = await outDoc.embedFont(StandardFonts.HelveticaBold);
  }
  const fmt = (t: string): string => (hasFont ? prepareArabicPdfText(t) : sanitizeForWinAnsi(t));

  // Reserve Page 0 for the Table of Contents (filled after page offsets are known)
  const tocPage = outDoc.addPage(PageSizes.A4);
  const outlines: OutlineEntrySpec[] = [{ title: 'Course Pack Contents', targetPageIndex: 0 }];
  const lectureRecords: { readonly title: string; readonly startPage1: number }[] = [];

  for (let i = 0; i < op.documentIds.length; i += 1) {
    const docId = op.documentIds[i];
    if (docId === undefined) continue;
    const rawBytes = getBytes(sourceBuffers, docId);
    const fallbackTitle = (op.fileNamesById[docId] ?? `Lecture ${String(i + 1)}`).replace(/\.pdf$/i, '');

    // Auto-extract first-line title from page 1 via pdf.js
    let detectedTitle = fallbackTitle;
    try {
      const jsDoc = await openLocalPdfJsDocument(rawBytes);
      try {
        if (jsDoc.numPages >= 1) {
          const p1 = await jsDoc.getPage(1);
          try {
            const tc = await p1.getTextContent();
            const firstChunk = tc.items
              .map((it) => (it.str ?? '').trim())
              .filter((s) => s.length >= 4)
              .slice(0, 3)
              .join(' ')
              .slice(0, 72);
            if (firstChunk.length >= 4 && (!containsArabicScript(firstChunk) || hasFont)) {
              detectedTitle = firstChunk;
            }
          } finally {
            p1.cleanup();
          }
        }
      } finally {
        await jsDoc.destroy();
      }
    } catch {
      detectedTitle = fallbackTitle;
    }

    const dividerIdx = outDoc.getPageCount();
    const divider = outDoc.addPage(PageSizes.A4);
    const { width, height } = divider.getSize();
    divider.drawRectangle({ x: 0, y: 0, width, height: 20, color: rgb(0.01, 0.41, 0.63) });
    divider.drawRectangle({ x: 0, y: height - 20, width, height: 20, color: rgb(0.01, 0.41, 0.63) });

    const isArDiv = hasFont && (containsArabicScript(detectedTitle) || containsArabicScript(op.courseTitle));
    const dir: 'rtl' | 'ltr' = isArDiv ? 'rtl' : 'ltr';
    const courseHdr = fmt(`${op.courseTitle || 'Course Pack'}${op.semesterLabel ? ` — ${op.semesterLabel}` : ''}`);
    const lecHeading = fmt(`${isArDiv ? 'المحاضرة' : 'Lecture'} ${String(i + 1)}: ${detectedTitle}`);
    const chW = measureBiDiTextWidth(courseHdr, regular, 13, dir);
    const lhW = measureBiDiTextWidth(lecHeading, bold, 20, dir);
    drawBiDiText(divider, courseHdr, { x: isArDiv ? Math.max(52, width - 52 - chW) : 52, y: height * 0.6, size: 13, font: regular, color: rgb(0.35, 0.42, 0.52), baseDir: dir });
    drawBiDiText(divider, lecHeading, { x: isArDiv ? Math.max(52, width - 52 - lhW) : 52, y: height * 0.5, size: 20, font: bold, color: rgb(0.05, 0.16, 0.34), baseDir: dir });

    outlines.push({ title: `${String(i + 1)}. ${detectedTitle}`, targetPageIndex: dividerIdx });
    lectureRecords.push({ title: detectedTitle, startPage1: dividerIdx + 1 });

    const srcDoc = await PDFDocument.load(rawBytes, { updateMetadata: false });
    const copied = await copyPagesClean(outDoc, srcDoc, srcDoc.getPageIndices());
    for (const cp of copied) outDoc.addPage(cp);

    onProgress(15 + Math.round(((i + 1) / op.documentIds.length) * 75), 'assembling-course-pack');
  }

  // Render Table of Contents on Page 0
  const { width, height } = tocPage.getSize();
  const isArToc = hasFont && containsArabicScript(op.courseTitle);
  const tocDir: 'rtl' | 'ltr' = isArToc ? 'rtl' : 'ltr';
  const mainHeading = fmt(`${op.courseTitle || (isArToc ? 'حزمة المقرر الدراسي' : 'Course Pack')}${op.semesterLabel ? ` — ${op.semesterLabel}` : ''}`);
  const mhw = measureBiDiTextWidth(mainHeading, bold, 18, tocDir);
  drawBiDiText(tocPage, mainHeading, { x: isArToc ? Math.max(48, width - 48 - mhw) : 48, y: height - 68, size: 18, font: bold, color: rgb(0.05, 0.18, 0.38), baseDir: tocDir });

  let y = height - 114;
  lectureRecords.forEach((lec, idx) => {
    if (y < 56) return;
    const label = fmt(`${String(idx + 1)}. ${lec.title}`);
    const pageStr = String(lec.startPage1);
    const lw = measureBiDiTextWidth(label, regular, 11.5, tocDir);
    const pw = bold.widthOfTextAtSize(pageStr, 11.5);
    drawBiDiText(tocPage, label, { x: isArToc ? Math.max(96, width - 48 - lw) : 48, y, size: 11.5, font: regular, color: rgb(0.12, 0.16, 0.24), baseDir: tocDir });
    tocPage.drawText(pageStr, { x: isArToc ? 48 : width - 48 - pw, y, size: 11.5, font: bold, color: rgb(0.06, 0.2, 0.4) });
    tocPage.drawLine({ start: { x: 48, y: y - 6 }, end: { x: width - 48, y: y - 6 }, thickness: 0.4, color: rgb(0.82, 0.86, 0.9) });
    y -= 26;
  });

  attachRootOutlines(outDoc, outlines);
  const saved = await savePdfClean(outDoc);
  onProgress(100, 'done');
  return [{ fileName: op.outputFileName, mimeType: 'application/pdf', byteLength: saved.byteLength, buffer: toIndependentBuffer(saved) }];
}

/**
 * Pure pixel cleaner for photographed notebook pages: removes light blue/cyan/pink ruled
 * or graph grid lines while darkening handwritten ink onto pure white paper.
 */
export function cleanNotebookPageRgba(
  rgba: Uint8ClampedArray,
  removeColoredGrid: boolean,
  darkenInkStrength: number,
): Uint8ClampedArray {
  const out = new Uint8ClampedArray(rgba.length);
  const gamma = Math.max(1.0, Math.min(2.6, 1.0 + darkenInkStrength * 0.45));

  for (let i = 0; i < rgba.length; i += 4) {
    const r = rgba[i] ?? 255;
    const g = rgba[i + 1] ?? 255;
    const b = rgba[i + 2] ?? 255;

    const maxC = Math.max(r, g, b);
    const minC = Math.min(r, g, b);
    const chroma = maxC - minC;
    const luma = 0.299 * r + 0.587 * g + 0.114 * b;

    // 1. Suppress light coloured notebook rules/grids (pastel blue, cyan, pink, green lines)
    if (removeColoredGrid && luma > 135 && chroma > 22 && maxC > 165) {
      out[i] = 255; out[i + 1] = 255; out[i + 2] = 255; out[i + 3] = 255;
      continue;
    }

    // 2. Push warm/shadowed paper background (> 198 luma) cleanly to pure white
    if (luma >= 198) {
      out[i] = 255; out[i + 1] = 255; out[i + 2] = 255; out[i + 3] = 255;
      continue;
    }

    // 3. Darken handwritten ink strokes for crisp print & reading contrast
    const norm = Math.max(0, Math.min(1, luma / 198));
    const darkened = Math.round(Math.pow(norm, gamma) * 235);
    out[i] = darkened;
    out[i + 1] = darkened;
    out[i + 2] = darkened;
    out[i + 3] = 255;
  }
  return out;
}

/**
 * Student 5: Clean Notebook Scans — removes ruled/grid paper lines and darkens handwriting.
 */
export async function executeCleanNotebookScans(
  op: Extract<Stage5ToolOperation, { readonly tool: 'clean-notebook-scans' }>,
  sourceBuffers: Readonly<Record<DocumentId, ArrayBuffer>>,
  onProgress: ProgressCallback,
): Promise<readonly OutputArtifact[]> {
  onProgress(10, 'cleaning-notebook-scans');
  const session = await openMuPdfRasterSession(getBytes(sourceBuffers, op.documentId));
  const outDoc = await PDFDocument.create();
  const scale = op.dpi / 72;

  try {
    for (let i = 0; i < session.numPages; i += 1) {
      const rendered = session.renderPageRgba(i, scale);
      const cleaned = cleanNotebookPageRgba(rendered.rgba, op.removeColoredGrid, op.darkenInkStrength);
      const jpg = await encodeRgbaBuffer(cleaned, rendered.width, rendered.height, 'image/jpeg', 0.88);
      const emb = await outDoc.embedJpg(jpg);
      const page = outDoc.addPage([rendered.pageWidthPt, rendered.pageHeightPt]);
      page.drawImage(emb, { x: 0, y: 0, width: rendered.pageWidthPt, height: rendered.pageHeightPt });
      onProgress(15 + Math.round(((i + 1) / Math.max(1, session.numPages)) * 80), 'cleaning-pages');
    }
  } finally {
    session.destroy();
  }

  const saved = await savePdfClean(outDoc);
  onProgress(100, 'done');
  return [{ fileName: op.outputFileName, mimeType: 'application/pdf', byteLength: saved.byteLength, buffer: toIndependentBuffer(saved) }];
}

/**
 * Student 6: Self-Test from Past Papers — covers solved answer boxes with clean numbered
 * practice write-in areas while preserving the original solved PDF as the paired Answer Key!
 */
export async function executePastPaperSelfTest(
  op: Extract<Stage5ToolOperation, { readonly tool: 'past-paper-selftest' }>,
  sourceBuffers: Readonly<Record<DocumentId, ArrayBuffer>>,
  onProgress: ProgressCallback,
): Promise<readonly OutputArtifact[]> {
  if (op.answerBoxes.length === 0) {
    throw new PdfToolboxDomainError('EMPTY_PAGE_SELECTION', 'Draw at least one box over an answer region to hide for practice.');
  }

  onProgress(15, 'masking-answer-regions');
  const origBytes = getBytes(sourceBuffers, op.documentId);
  const practiceDoc = await PDFDocument.load(origBytes, { updateMetadata: false });
  const font = await practiceDoc.embedFont(StandardFonts.HelveticaBold);
  const pages = practiceDoc.getPages();

  op.answerBoxes.forEach((box, idx) => {
    const page = pages[Math.max(0, Math.min(pages.length - 1, box.pageIndex))];
    if (page === undefined) return;
    const geom = getVisualPageGeometry(page);
    const vx = Math.max(0, box.xRatio * geom.visualWidth);
    const vw = Math.max(24, box.widthRatio * geom.visualWidth);
    const vh = Math.max(16, box.heightRatio * geom.visualHeight);
    const vyBottom = Math.max(0, geom.visualHeight - (box.yRatio + box.heightRatio) * geom.visualHeight);
    const pos = visualToPdfCoords(geom, vx, vyBottom);

    page.drawRectangle({
      x: pos.x,
      y: pos.y,
      width: vw,
      height: vh,
      rotate: pos.rotate,
      color: rgb(0.98, 0.99, 1),
      borderColor: rgb(0.35, 0.5, 0.72),
      borderWidth: 0.9,
      borderDashArray: [3, 3],
    });
    const lblPos = visualToPdfCoords(geom, vx + 6, vyBottom + vh - 13);
    page.drawText(`Answer #${String(idx + 1)}`, {
      x: lblPos.x,
      y: lblPos.y,
      rotate: lblPos.rotate,
      size: 8.5,
      font,
      color: rgb(0.35, 0.45, 0.6),
    });
  });

  const practiceBytes = await savePdfClean(practiceDoc);
  onProgress(90, 'packaging-selftest');

  if (!op.bundleAnswerKeyZip) {
    onProgress(100, 'done');
    return [
      {
        fileName: sanitizeFileName(`${op.outputBaseName}-practice`, '.pdf'),
        mimeType: 'application/pdf',
        byteLength: practiceBytes.byteLength,
        buffer: toIndependentBuffer(practiceBytes),
      },
    ];
  }

  const zipInput: Zippable = {};
  zipInput[sanitizeZipEntryName(`${op.outputBaseName}-practice-blank.pdf`)] = [practiceBytes, { level: 0 }];
  zipInput[sanitizeZipEntryName(`${op.outputBaseName}-original-answer-key.pdf`)] = [origBytes, { level: 0 }];
  const zipBytes = zipSync(zipInput);
  onProgress(100, 'done');
  return [
    {
      fileName: sanitizeFileName(`${op.outputBaseName}-selftest-pack`, '.zip'),
      mimeType: 'application/zip',
      byteLength: zipBytes.byteLength,
      buffer: toIndependentBuffer(zipBytes),
    },
  ];
}
