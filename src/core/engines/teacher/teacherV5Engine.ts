import fontkit from '@pdf-lib/fontkit';
import { zipSync, type Zippable } from 'fflate';
import { PDFDocument, PageSizes, StandardFonts, rgb, type PDFFont } from 'pdf-lib';
import { PdfToolboxDomainError } from '../../errors';
import { openLocalPdfJsDocument } from '../../rendering/pdfjsLoader';
import type { DocumentId, OutputArtifact } from '../../types';
import type { AccessibleVariantKind, SavedBankQuestion, Stage6ToolOperation } from '../../types.teacher';
import { drawBiDiText, measureBiDiTextWidth } from '../../utils/bidiPdfDraw';
import {
  containsArabicScript,
  prepareArabicPdfText,
  sanitizeFileName,
  sanitizeForWinAnsi,
  sanitizeZipEntryName,
} from '../../utils/securityUtils';
import { escapeCsvCell } from '../campus/extractionEngine';
import { openMuPdfRasterSession } from '../raster/mupdfRasterizer';
import type { ProgressCallback } from '../structural/structuralEngine';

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

export type OmrBubbleStatus = 'MARKED' | 'BLANK' | 'AMBIGUOUS_MULTI' | 'AMBIGUOUS_LIGHT';

export interface OmrQuestionReading {
  readonly pageNumber: number;
  readonly questionNumber: number;
  readonly detectedChoice: string;
  readonly status: OmrBubbleStatus;
  readonly maxFillRatio: number;
  readonly expectedKey?: string;
  readonly isCorrect?: boolean;
}

/**
 * Pure bubble-row fill classifier distinguishing clean marks from ambiguous light or multiple marks!
 */
export function classifyBubbleRowFill(
  choiceLetters: readonly string[],
  fillRatios: readonly number[],
): { readonly detectedChoice: string; readonly status: OmrBubbleStatus; readonly maxFillRatio: number } {
  const pairs = choiceLetters.map((letter, i) => ({ letter, fill: fillRatios[i] ?? 0 }));
  const sorted = [...pairs].sort((a, b) => b.fill - a.fill);
  const top = sorted[0];
  const second = sorted[1];
  const topFill = top?.fill ?? 0;
  const secondFill = second?.fill ?? 0;

  if (topFill < 0.22) {
    return { detectedChoice: '', status: 'BLANK', maxFillRatio: Number(topFill.toFixed(2)) };
  }
  if (secondFill >= 0.32 && topFill - secondFill < 0.14) {
    const multi = pairs.filter((p) => p.fill >= 0.32).map((p) => p.letter).join('+');
    return { detectedChoice: multi, status: 'AMBIGUOUS_MULTI', maxFillRatio: Number(topFill.toFixed(2)) };
  }
  if (topFill < 0.36) {
    return { detectedChoice: `${top?.letter ?? ''}?`, status: 'AMBIGUOUS_LIGHT', maxFillRatio: Number(topFill.toFixed(2)) };
  }
  return { detectedChoice: top?.letter ?? '', status: 'MARKED', maxFillRatio: Number(topFill.toFixed(2)) };
}

export function parseAnswerKeyText(raw: string): ReadonlyMap<number, string> {
  const map = new Map<number, string>();
  const tokens = raw.replace(/[\r\n;]+/g, ',').split(',').map((t) => t.trim()).filter((t) => t.length > 0);
  let seq = 1;
  for (const tok of tokens) {
    const numbered = /^(\d+)\s*[:=\-\s]\s*([A-Ea-e])$/.exec(tok);
    if (numbered !== null) {
      map.set(Number.parseInt(numbered[1] ?? '0', 10), (numbered[2] ?? '').toUpperCase());
    } else if (/^[A-Ea-e]$/.test(tok)) {
      map.set(seq, tok.toUpperCase());
      seq += 1;
    }
  }
  return map;
}

function sampleCircleInkFill(
  rgba: Uint8ClampedArray,
  imgW: number,
  imgH: number,
  cxPx: number,
  cyPx: number,
  radiusPx: number,
): number {
  const r2 = radiusPx * radiusPx;
  const x0 = Math.max(0, Math.floor(cxPx - radiusPx));
  const x1 = Math.min(imgW - 1, Math.ceil(cxPx + radiusPx));
  const y0 = Math.max(0, Math.floor(cyPx - radiusPx));
  const y1 = Math.min(imgH - 1, Math.ceil(cyPx + radiusPx));
  let total = 0;
  let dark = 0;
  for (let y = y0; y <= y1; y += 1) {
    for (let x = x0; x <= x1; x += 1) {
      const dx = x - cxPx;
      const dy = y - cyPx;
      if (dx * dx + dy * dy > r2) continue;
      const off = (y * imgW + x) * 4;
      const luma = 0.299 * (rgba[off] ?? 255) + 0.587 * (rgba[off + 1] ?? 255) + 0.114 * (rgba[off + 2] ?? 255);
      total += 1;
      if (luma < 145) dark += 1;
    }
  }
  return total === 0 ? 0 : dark / total;
}

/**
 * Teacher 15: OMR Bubble Sheet Reader — aligns to our generated A4 bubble grid,
 * reads every bubble's ink fill, routes ambiguous/double/light bubbles to a review queue,
 * and exports a graded CSV + teacher review report!
 */
export async function executeOmrBubbleReader(
  op: Extract<Stage6ToolOperation, { readonly tool: 'omr-bubble-reader' }>,
  sourceBuffers: Readonly<Record<DocumentId, ArrayBuffer>>,
  onProgress: ProgressCallback,
): Promise<{ readonly artifacts: readonly OutputArtifact[]; readonly extractedText: string; readonly readings: readonly OmrQuestionReading[] }> {
  onProgress(10, 'reading-bubble-sheets');
  const session = await openMuPdfRasterSession(getBytes(sourceBuffers, op.documentId));
  const qCount = Math.max(10, Math.min(100, Math.floor(op.questionCount)));
  const choices = op.choicesPerQuestion === 5 ? ['A', 'B', 'C', 'D', 'E'] : ['A', 'B', 'C', 'D'];
  const keyMap = parseAnswerKeyText(op.answerKeyText);
  const readings: OmrQuestionReading[] = [];

  const cols = qCount <= 25 ? 1 : qCount <= 50 ? 2 : qCount <= 75 ? 3 : 4;
  const rowsPerCol = Math.ceil(qCount / cols);

  try {
    for (let p = 0; p < session.numPages; p += 1) {
      const rendered = session.renderPageRgba(p, 2.0);
      const pw = rendered.pageWidthPt;
      const ph = rendered.pageHeightPt;
      const scaleX = rendered.width / Math.max(1, pw);
      const scaleY = rendered.height / Math.max(1, ph);
      const colW = (pw - 96) / cols;
      const startY = ph - 134;
      const rowStep = Math.min(24, Math.max(16, (startY - 48) / Math.max(1, rowsPerCol)));

      for (let q = 0; q < qCount; q += 1) {
        const c = Math.floor(q / rowsPerCol);
        const r = q % rowsPerCol;
        const baseX = 48 + c * colW;
        const pdfY = startY - r * rowStep;

        const fills = choices.map((_, cIdx) => {
          const bxPt = baseX + 26 + cIdx * 20;
          const cxPx = bxPt * scaleX;
          const cyPx = (ph - pdfY) * scaleY;
          return sampleCircleInkFill(rendered.rgba, rendered.width, rendered.height, cxPx, cyPx, 4.8 * scaleX);
        });

        const classified = classifyBubbleRowFill(choices, fills);
        const expected = keyMap.get(q + 1);
        const isCorrect = expected !== undefined ? classified.status === 'MARKED' && classified.detectedChoice === expected : undefined;
        readings.push({
          pageNumber: p + 1,
          questionNumber: q + 1,
          detectedChoice: classified.detectedChoice,
          status: classified.status,
          maxFillRatio: classified.maxFillRatio,
          ...(expected !== undefined ? { expectedKey: expected } : {}),
          ...(isCorrect !== undefined ? { isCorrect } : {}),
        });
      }
      onProgress(15 + Math.round(((p + 1) / Math.max(1, session.numPages)) * 80), 'grading-bubbles');
    }
  } finally {
    session.destroy();
  }

  const ambiguous = readings.filter((r) => r.status === 'AMBIGUOUS_MULTI' || r.status === 'AMBIGUOUS_LIGHT');
  const gradedCount = readings.filter((r) => r.expectedKey !== undefined).length;
  const correctCount = readings.filter((r) => r.isCorrect === true).length;

  const csvRows = ['Sheet Page,Question #,Detected,Status,Fill %,Answer Key,Result'];
  for (const r of readings) {
    csvRows.push(
      [
        String(r.pageNumber),
        String(r.questionNumber),
        escapeCsvCell(r.detectedChoice || 'BLANK'),
        r.status,
        `${String(Math.round(r.maxFillRatio * 100))}%`,
        r.expectedKey ?? '',
        r.isCorrect === true ? 'CORRECT' : r.isCorrect === false ? 'WRONG' : r.status.startsWith('AMBIGUOUS') ? 'REVIEW' : '',
      ].join(','),
    );
  }

  const mdLines = [
    `# OMR Bubble Sheet Results (${String(session.numPages)} sheet(s) × ${String(qCount)} questions)`,
    ...(gradedCount > 0 ? [`- Score across keyed items: **${String(correctCount)} / ${String(gradedCount)}**`] : []),
    `- Ambiguous bubbles routed for teacher review: **${String(ambiguous.length)}**`,
    '',
    '## Teacher Review Queue (Ambiguous / Double / Light Marks)',
    ...(ambiguous.length > 0
      ? ambiguous.slice(0, 40).map((a) => `- ⚠ **Sheet ${String(a.pageNumber)} · Q${String(a.questionNumber)}:** ${a.status} (detected "${a.detectedChoice}", fill ${String(Math.round(a.maxFillRatio * 100))}%)`)
      : ['- ✓ No ambiguous bubbles detected — all responses are clear or blank.']),
  ];

  const csvBytes = new TextEncoder().encode(`\uFEFF${csvRows.join('\n')}`);
  onProgress(100, 'done');
  return {
    readings,
    extractedText: mdLines.join('\n'),
    artifacts: [{ fileName: sanitizeFileName(`${op.outputBaseName}-omr-grades`, '.csv'), mimeType: 'text/csv', byteLength: csvBytes.byteLength, buffer: toIndependentBuffer(csvBytes) }],
  };
}

export interface ModerationRowResult {
  readonly code: string;
  readonly criterion: string;
  readonly scoreA: number;
  readonly scoreB: number;
  readonly diff: number;
  readonly flagged: boolean;
  readonly agreedScore: number | null;
}

function parseRubricModerationCsv(csv: string): ReadonlyMap<string, { readonly code: string; readonly criterion: string; readonly score: number }> {
  const map = new Map<string, { readonly code: string; readonly criterion: string; readonly score: number }>();
  const lines = csv.replace(/\r\n/g, '\n').split('\n').map((l) => l.trim()).filter((l) => l.length > 0);
  for (let i = 0; i < lines.length; i += 1) {
    const parts = (lines[i] ?? '').split(/[,;\t]/).map((p) => p.replace(/^"|"$/g, '').trim());
    const code = parts[0] ?? '';
    if (i === 0 && /^(?:code|anon|id|الرمز)$/i.test(code)) continue;
    const criterion = parts.length >= 3 ? (parts[1] ?? 'Total') : 'Total';
    const rawScore = parts.length >= 3 ? (parts[2] ?? '') : (parts[1] ?? '');
    const score = Number.parseFloat(rawScore);
    if (code.length > 0 && Number.isFinite(score)) {
      map.set(`${code.toUpperCase()}::${criterion.toLowerCase()}`, { code: code.toUpperCase(), criterion, score });
    }
  }
  return map;
}

/**
 * Pure cross-teacher rubric moderation comparator matching entries by anonymous code & criterion.
 */
export function compareTeacherRubrics(
  markerACsv: string,
  markerBCsv: string,
  tolerancePoints: number,
  strategy: 'average' | 'higher' | 'flag-only',
): readonly ModerationRowResult[] {
  const mapA = parseRubricModerationCsv(markerACsv);
  const mapB = parseRubricModerationCsv(markerBCsv);
  const keys = Array.from(new Set([...mapA.keys(), ...mapB.keys()])).sort();
  const tol = Math.max(0, tolerancePoints);
  const rows: ModerationRowResult[] = [];

  for (const key of keys) {
    const a = mapA.get(key);
    const b = mapB.get(key);
    if (a === undefined || b === undefined) continue;
    const diff = Number(Math.abs(a.score - b.score).toFixed(2));
    const flagged = diff > tol;
    const agreedScore =
      strategy === 'flag-only' && flagged
        ? null
        : strategy === 'higher'
          ? Math.max(a.score, b.score)
          : Number(((a.score + b.score) / 2).toFixed(2));
    rows.push({ code: a.code, criterion: a.criterion, scoreA: a.score, scoreB: b.score, diff, flagged, agreedScore });
  }
  return rows;
}

/**
 * Teacher 17: Moderate Grading Across Teachers — compares Marker A & Marker B rubric sheets
 * by anonymous code, flags criterion-level variances above tolerance, and exports an agreed moderation CSV!
 */
export function executeModerateRubricGrading(
  op: Extract<Stage6ToolOperation, { readonly tool: 'moderate-rubric-grading' }>,
  onProgress: ProgressCallback,
): Promise<{ readonly artifacts: readonly OutputArtifact[]; readonly extractedText: string; readonly rows: readonly ModerationRowResult[] }> {
  onProgress(20, 'comparing-marker-rubrics');
  const rows = compareTeacherRubrics(op.markerACsv, op.markerBCsv, op.tolerancePoints, op.resolutionStrategy);
  if (rows.length === 0) {
    throw new PdfToolboxDomainError('EMPTY_PAGE_SELECTION', 'No matching anonymous codes were found between Marker A and Marker B CSVs.');
  }

  const flagged = rows.filter((r) => r.flagged);
  const csvRows = ['Anonymous Code,Criterion,Marker A,Marker B,Difference,Status,Agreed Mark'];
  for (const r of rows) {
    csvRows.push(
      [
        escapeCsvCell(r.code),
        escapeCsvCell(r.criterion),
        String(r.scoreA),
        String(r.scoreB),
        String(r.diff),
        r.flagged ? 'FLAGGED (> tolerance)' : 'WITHIN TOLERANCE',
        r.agreedScore !== null ? String(r.agreedScore) : 'NEEDS DISCUSSION',
      ].join(','),
    );
  }

  const mdLines = [
    `# Cross-Teacher Moderation Audit (${String(rows.length)} criterion pairs · Tolerance: ±${String(op.tolerancePoints)})`,
    `- Flagged differences exceeding ±${String(op.tolerancePoints)}: **${String(flagged.length)}**`,
    '',
    ...(flagged.length > 0
      ? flagged.map((f) => `- ⚠ **${f.code} · ${f.criterion}:** Marker A = ${String(f.scoreA)}, Marker B = ${String(f.scoreB)} (Δ ${String(f.diff)}) → ${f.agreedScore !== null ? `Agreed: ${String(f.agreedScore)}` : 'Needs review'}`)
      : ['- ✓ All criteria fall within moderation tolerance.']),
  ];

  const csvBytes = new TextEncoder().encode(`\uFEFF${csvRows.join('\n')}`);
  onProgress(100, 'done');
  return Promise.resolve({
    rows,
    extractedText: mdLines.join('\n'),
    artifacts: [{ fileName: sanitizeFileName(`${op.outputBaseName}-moderation`, '.csv'), mimeType: 'text/csv', byteLength: csvBytes.byteLength, buffer: toIndependentBuffer(csvBytes) }],
  });
}

/**
 * Teacher 18: Return Feedback Privately — maps graded anonymous PDFs (`ANON-001.pdf`) back to
 * real student recipients using the locally held mapping CSV, prepending a personalized private
 * feedback cover sheet per student inside a ZIP archive!
 */
export async function executePrivateFeedbackReturn(
  op: Extract<Stage6ToolOperation, { readonly tool: 'private-feedback-return' }>,
  sourceBuffers: Readonly<Record<DocumentId, ArrayBuffer>>,
  onProgress: ProgressCallback,
): Promise<{ readonly artifacts: readonly OutputArtifact[]; readonly extractedText: string }> {
  if (op.documentIds.length === 0) {
    throw new PdfToolboxDomainError('EMPTY_PAGE_SELECTION', 'Load at least one graded anonymous PDF to map back to students.');
  }

  const codeToRecipient = new Map<string, string>();
  const mapLines = op.mappingCsvText.replace(/\uFEFF/g, '').replace(/\r\n/g, '\n').split('\n').map((l) => l.trim()).filter((l) => l.length > 0);
  for (let i = 0; i < mapLines.length; i += 1) {
    const parts = (mapLines[i] ?? '').split(/[,;\t]/).map((p) => p.replace(/^"|"$/g, '').trim());
    const code = parts[0] ?? '';
    const recipient = parts[1] ?? '';
    if (i === 0 && /^code$/i.test(code)) continue;
    if (code.length > 0 && recipient.length > 0) codeToRecipient.set(code.toUpperCase(), recipient);
  }

  const needsAr =
    containsArabicScript(op.feedbackNote) ||
    Array.from(codeToRecipient.values()).some((v) => containsArabicScript(v));
  const hasFont = op.arabicFontBytes !== undefined && op.arabicFontBytes.byteLength > 0;
  if (needsAr && !hasFont) {
    throw new PdfToolboxDomainError('ARABIC_FONT_REQUIRED', 'Arabic student names or feedback notes require an Arabic TTF/OTF font.');
  }

  const zipInput: Zippable = {};
  const manifestLines = ['# Private Student Feedback Return Manifest', ''];

  for (let i = 0; i < op.documentIds.length; i += 1) {
    const docId = op.documentIds[i];
    if (docId === undefined) continue;
    const origFileName = op.fileNamesById[docId] ?? `ANON-${String(i + 1).padStart(3, '0')}.pdf`;
    const codeKey = origFileName.replace(/\.pdf$/i, '').trim().toUpperCase();
    const recipient = codeToRecipient.get(codeKey) ?? origFileName.replace(/\.pdf$/i, '');

    const outDoc = await PDFDocument.create();
    let regular: PDFFont;
    let bold: PDFFont;
    if (op.arabicFontBytes !== undefined && op.arabicFontBytes.byteLength > 0) {
      outDoc.registerFontkit(fontkit);
      regular = await outDoc.embedFont(new Uint8Array(op.arabicFontBytes), { subset: false, features: { liga: true, rlig: true, calt: true, mark: true, mkmk: true } });
      bold = regular;
    } else {
      regular = await outDoc.embedFont(StandardFonts.Helvetica);
      bold = await outDoc.embedFont(StandardFonts.HelveticaBold);
    }
    const fmt = (t: string): string => (hasFont ? prepareArabicPdfText(t) : sanitizeForWinAnsi(t));
    const isRtl = hasFont && (containsArabicScript(recipient) || containsArabicScript(op.feedbackNote));
    const dir: 'rtl' | 'ltr' = isRtl ? 'rtl' : 'ltr';

    // Personalized private feedback slip on page 1
    const cover = outDoc.addPage(PageSizes.A4);
    const { width, height } = cover.getSize();
    cover.drawRectangle({ x: 0, y: height - 66, width, height: 66, color: rgb(0.02, 0.36, 0.56) });
    const hdr = fmt(isRtl ? 'تقرير التغذية الراجعة الخاص بالطالب' : 'Private Graded Feedback Return');
    const hw = measureBiDiTextWidth(hdr, bold, 16, dir);
    drawBiDiText(cover, hdr, { x: isRtl ? Math.max(48, width - 48 - hw) : 48, y: height - 42, size: 16, font: bold, color: rgb(1, 1, 1), baseDir: dir });

    const recLine = fmt(`${isRtl ? 'الطالب المستلم:' : 'Recipient:'} ${recipient}  (${codeKey})`);
    const rw = measureBiDiTextWidth(recLine, bold, 13, dir);
    drawBiDiText(cover, recLine, { x: isRtl ? Math.max(48, width - 48 - rw) : 48, y: height - 108, size: 13, font: bold, color: rgb(0.06, 0.18, 0.36), baseDir: dir });

    const noteLine = fmt(op.feedbackNote.trim() || (isRtl ? 'مرفق ورقتك المصححة مع الدرجات والملاحظات.' : 'Attached is your graded paper with instructor feedback.'));
    const nw = measureBiDiTextWidth(noteLine, regular, 11.5, dir);
    drawBiDiText(cover, noteLine, { x: isRtl ? Math.max(48, width - 48 - nw) : 48, y: height - 138, size: 11.5, font: regular, color: rgb(0.16, 0.22, 0.3), baseDir: dir });

    const srcDoc = await PDFDocument.load(getBytes(sourceBuffers, docId), { updateMetadata: false });
    const copied = await outDoc.copyPages(srcDoc, srcDoc.getPageIndices());
    for (const cp of copied) outDoc.addPage(cp);

    const pdfBytes = await outDoc.save({ useObjectStreams: true });
    const safeOutName = sanitizeZipEntryName(`${recipient.replace(/\.pdf$/i, '').replace(/[^\p{L}\p{N}_-]+/gu, '_')}_feedback.pdf`);
    zipInput[safeOutName] = [pdfBytes, { level: 0 }];
    manifestLines.push(`- **${codeKey}** → **${recipient}** (${safeOutName})`);
    onProgress(15 + Math.round(((i + 1) / op.documentIds.length) * 80), 'building-feedback-pdfs');
  }

  const zipBytes = zipSync(zipInput);
  onProgress(100, 'done');
  return {
    extractedText: manifestLines.join('\n'),
    artifacts: [{ fileName: sanitizeFileName(op.outputZipName, '.zip'), mimeType: 'application/zip', byteLength: zipBytes.byteLength, buffer: toIndependentBuffer(zipBytes) }],
  };
}

export interface SplitVerificationAudit {
  readonly detectedSubmissions: number;
  readonly expectedSubmissions: number;
  readonly warnings: readonly string[];
  readonly readyToCommit: boolean;
}

/**
 * Pure pre-split auditor comparing detected submission groups against attendance count,
 * expected page length, unexpected blank backs, and missing cover codes.
 */
export function auditScannedSplitGroups(
  groups: readonly { readonly pageIndices: readonly number[]; readonly coverText: string; readonly blankBackCount: number }[],
  expectedSubmissionsCount: number,
  expectedPagesPerPaper: number,
  codePrefix: string,
): SplitVerificationAudit {
  const warnings: string[] = [];
  if (expectedSubmissionsCount > 0 && groups.length !== expectedSubmissionsCount) {
    warnings.push(`Submission count mismatch: detected ${String(groups.length)} paper(s), expected ${String(expectedSubmissionsCount)} from attendance.`);
  }
  const prefixRx = codePrefix.trim().length > 0 ? new RegExp(codePrefix.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i') : null;

  groups.forEach((g, idx) => {
    const num = idx + 1;
    if (expectedPagesPerPaper > 0 && g.pageIndices.length < expectedPagesPerPaper) {
      warnings.push(`Submission #${String(num)} is shorter than expected (${String(g.pageIndices.length)} page(s) vs expected ${String(expectedPagesPerPaper)}).`);
    }
    if (g.blankBackCount > 0) {
      warnings.push(`Submission #${String(num)} contains ${String(g.blankBackCount)} unexpected blank back/internal page(s).`);
    }
    if (prefixRx !== null && g.coverText.length > 0 && !prefixRx.test(g.coverText)) {
      warnings.push(`Submission #${String(num)} cover page is missing expected code prefix "${codePrefix.trim()}".`);
    }
  });

  return {
    detectedSubmissions: groups.length,
    expectedSubmissions: expectedSubmissionsCount,
    warnings,
    readyToCommit: warnings.length === 0,
  };
}

/**
 * Teacher 19: Check Scanned Split Before Grading — audits a scanned exam stack against
 * attendance count, expected paper length, and cover codes BEFORE committing the split!
 */
export async function executeVerifyScannedSplit(
  op: Extract<Stage6ToolOperation, { readonly tool: 'verify-scanned-split' }>,
  sourceBuffers: Readonly<Record<DocumentId, ArrayBuffer>>,
  onProgress: ProgressCallback,
): Promise<{ readonly artifacts: readonly OutputArtifact[]; readonly extractedText: string; readonly audit: SplitVerificationAudit }> {
  onProgress(15, 'auditing-scanned-stack');
  const bytes = getBytes(sourceBuffers, op.documentId);
  const session = await openMuPdfRasterSession(bytes);
  const pageTexts: string[] = [];

  try {
    const jsDoc = await openLocalPdfJsDocument(bytes);
    try {
      for (let i = 0; i < jsDoc.numPages; i += 1) {
        const p = await jsDoc.getPage(i + 1);
        try {
          const tc = await p.getTextContent();
          pageTexts.push(tc.items.map((it) => it.str ?? '').join(' ').trim());
        } finally {
          p.cleanup();
        }
      }
    } finally {
      await jsDoc.destroy();
    }
  } catch {
    // Scanned images without OCR text layer
  }

  const rawGroups: number[][] = [];
  let cur: number[] = [];
  try {
    for (let i = 0; i < session.numPages; i += 1) {
      const r = session.renderPageRgba(i, 0.35);
      let dark = 0;
      for (let p = 0; p < r.rgba.length; p += 4) {
        const lum = 0.299 * (r.rgba[p] ?? 255) + 0.587 * (r.rgba[p + 1] ?? 255) + 0.114 * (r.rgba[p + 2] ?? 255);
        if (lum < 210) dark += 1;
      }
      if (dark < 25) {
        if (cur.length > 0) { rawGroups.push(cur); cur = []; }
      } else {
        cur.push(i);
      }
      onProgress(20 + Math.round(((i + 1) / Math.max(1, session.numPages)) * 70), 'checking-separators');
    }
    if (cur.length > 0) rawGroups.push(cur);
  } finally {
    session.destroy();
  }

  const audit = auditScannedSplitGroups(
    rawGroups.map((idxs) => ({ pageIndices: idxs, coverText: pageTexts[idxs[0] ?? 0] ?? '', blankBackCount: 0 })),
    op.expectedSubmissionsCount,
    op.expectedPagesPerPaper,
    op.codePrefix,
  );

  const mdLines = [
    `# Pre-Split Scanned Stack Verification — ${audit.readyToCommit ? '✓ READY TO SPLIT' : '⚠ REVIEW BEFORE SPLITTING'}`,
    `- Detected submissions: **${String(audit.detectedSubmissions)}** (Attendance expected: **${String(audit.expectedSubmissions)}**)`,
    '',
    ...(audit.warnings.length > 0 ? audit.warnings.map((w) => `- ⚠ ${w}`) : ['- ✓ Every submission matches attendance count and expected page length.']),
  ];
  const txt = mdLines.join('\n');
  const outBytes = new TextEncoder().encode(`\uFEFF${txt}`);
  onProgress(100, 'done');
  return {
    audit,
    extractedText: txt,
    artifacts: [{ fileName: sanitizeFileName(`${op.outputBaseName}-split-check`, '.md'), mimeType: 'text/markdown', byteLength: outBytes.byteLength, buffer: toIndependentBuffer(outBytes) }],
  };
}

async function renderAccessibleVariantPdf(
  questions: readonly SavedBankQuestion[],
  variant: AccessibleVariantKind,
  examTitle: string,
  courseCode: string,
  direction: 'rtl' | 'ltr',
  arabicFontBytes: ArrayBuffer | undefined,
): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  let regular: PDFFont;
  let bold: PDFFont;
  let hasUnicode = false;
  if (arabicFontBytes !== undefined && arabicFontBytes.byteLength > 0) {
    doc.registerFontkit(fontkit);
    regular = await doc.embedFont(new Uint8Array(arabicFontBytes), { subset: false, features: { liga: true, rlig: true, calt: true, mark: true, mkmk: true } });
    bold = regular;
    hasUnicode = true;
  } else {
    regular = await doc.embedFont(StandardFonts.Helvetica);
    bold = await doc.embedFont(StandardFonts.HelveticaBold);
  }

  const fmt = (t: string): string => (hasUnicode ? prepareArabicPdfText(t) : sanitizeForWinAnsi(t));
  const isRtl = direction === 'rtl' && hasUnicode;
  const dir: 'rtl' | 'ltr' = isRtl ? 'rtl' : 'ltr';

  const bodySize = variant === 'large-type' ? 17 : variant === 'high-contrast' ? 15 : 13.5;
  const lineStep = variant === 'extra-spacing' ? bodySize * 2.15 : bodySize * 1.65;
  const isHighContrast = variant === 'high-contrast';
  const bgColor = isHighContrast ? rgb(0.99, 0.98, 0.88) : rgb(1, 1, 1); // soft high-contrast cream/black
  const inkColor = rgb(0, 0, 0);

  const addStyledPage = () => {
    const p = doc.addPage(PageSizes.A4);
    const { width, height } = p.getSize();
    p.drawRectangle({ x: 0, y: 0, width, height, color: bgColor });
    return p;
  };

  let page = addStyledPage();
  const { width, height } = page.getSize();
  const margin = 44;
  const maxW = width - margin * 2;
  let y = height - 56;

  const badgeLabel = variant === 'large-type' ? 'LARGE PRINT (17pt)' : variant === 'extra-spacing' ? 'EXTRA SPACING (2.15×)' : 'HIGH CONTRAST';
  const hdr = fmt(`${examTitle || 'Exam'}${courseCode ? ` (${courseCode})` : ''} — ${badgeLabel}`);
  const hw = measureBiDiTextWidth(hdr, bold, 16, dir);
  drawBiDiText(page, hdr, { x: isRtl ? Math.max(margin, width - margin - hw) : margin, y, size: 16, font: bold, color: inkColor, baseDir: dir });
  y -= 36;

  questions.forEach((q, idx) => {
    // Question ID stays aligned across standard & all accessible variants: Q1, Q2, ...
    const qHeader = fmt(`[Q${String(idx + 1)} · ${String(q.points)} pts] ${q.topic}`);
    if (y < 120) { page = addStyledPage(); y = height - 56; }
    const qhw = measureBiDiTextWidth(qHeader, bold, bodySize, dir);
    drawBiDiText(page, qHeader, { x: isRtl ? Math.max(margin, width - margin - qhw) : margin, y, size: bodySize, font: bold, color: inkColor, baseDir: dir });
    y -= lineStep;

    const words = fmt(q.promptText).split(/\s+/).filter((w) => w.length > 0);
    let cur = '';
    const emit = (ln: string): void => {
      if (ln.length === 0) return;
      if (y < 76) { page = addStyledPage(); y = height - 56; }
      const lw = measureBiDiTextWidth(ln, regular, bodySize, dir);
      drawBiDiText(page, ln, { x: isRtl ? Math.max(margin, width - margin - lw) : margin, y, size: bodySize, font: regular, color: inkColor, baseDir: dir });
      y -= lineStep;
    };
    for (const w of words) {
      const cand = cur.length === 0 ? w : `${cur} ${w}`;
      if (measureBiDiTextWidth(cand, regular, bodySize, dir) <= maxW) cur = cand;
      else { emit(cur); cur = w; }
    }
    emit(cur);

    // Extra spacious answer lines
    for (let l = 0; l < 2; l += 1) {
      if (y < 64) { page = addStyledPage(); y = height - 56; }
      y -= lineStep * 0.7;
      page.drawLine({ start: { x: margin, y }, end: { x: width - margin, y }, thickness: isHighContrast ? 1.1 : 0.6, color: inkColor });
    }
    y -= lineStep * 0.8;
  });

  return await doc.save({ useObjectStreams: true });
}

/**
 * Teacher 20: Accessible Exam Variants — generates large-type, extra-spacing, and high-contrast
 * exam PDFs from the structured Question Bank with identical question IDs (`Q1`, `Q2`, ...) across all versions!
 */
export async function executeAccessibleExamVariants(
  op: Extract<Stage6ToolOperation, { readonly tool: 'accessible-exam-variants' }>,
  onProgress: ProgressCallback,
): Promise<readonly OutputArtifact[]> {
  if (op.questions.length === 0) {
    throw new PdfToolboxDomainError('EMPTY_PAGE_SELECTION', 'Select at least one question from the Question Bank.');
  }
  const variants = op.variants.length > 0 ? op.variants : (['large-type', 'extra-spacing', 'high-contrast'] as const);
  const hasArabic = op.questions.some((q) => containsArabicScript(q.promptText) || containsArabicScript(q.topic));
  if (hasArabic && (op.arabicFontBytes === undefined || op.arabicFontBytes.byteLength === 0)) {
    throw new PdfToolboxDomainError('ARABIC_FONT_REQUIRED', 'Arabic questions require attaching an Arabic TTF/OTF font.');
  }

  const zipInput: Zippable = {};
  const renderedList: { readonly fileName: string; readonly bytes: Uint8Array }[] = [];
  for (let i = 0; i < variants.length; i += 1) {
    const v = variants[i];
    if (v === undefined) continue;
    const bytes = await renderAccessibleVariantPdf(op.questions, v, op.examTitle, op.courseCode, op.direction, op.arabicFontBytes);
    const entryName = sanitizeZipEntryName(`${op.outputBaseName}-${v}.pdf`);
    zipInput[entryName] = [bytes, { level: 0 }];
    renderedList.push({ fileName: entryName, bytes });
    onProgress(15 + Math.round(((i + 1) / variants.length) * 80), 'rendering-accessible-variants');
  }

  if (renderedList.length === 1) {
    const only = renderedList[0];
    if (only !== undefined) {
      onProgress(100, 'done');
      return [{ fileName: only.fileName, mimeType: 'application/pdf', byteLength: only.bytes.byteLength, buffer: toIndependentBuffer(only.bytes) }];
    }
  }

  const zipBytes = zipSync(zipInput);
  onProgress(100, 'done');
  return [{ fileName: sanitizeFileName(`${op.outputBaseName}-accessible-variants`, '.zip'), mimeType: 'application/zip', byteLength: zipBytes.byteLength, buffer: toIndependentBuffer(zipBytes) }];
}
