import { createAnyTextWriter } from '../../utils/anyTextWriter';
import fontkit from '../../utils/arabicFontkit';
import { zipSync, type Zippable } from 'fflate';
import { PDFDocument, PageSizes, StandardFonts, rgb, type PDFFont } from 'pdf-lib';
import { PdfToolboxDomainError } from '../../errors';
import type { DocumentId, OutputArtifact } from '../../types';
import type { SavedBankQuestion, Stage6ToolOperation } from '../../types.teacher';
import { drawBiDiText, measureBiDiTextWidth } from '../../utils/bidiPdfDraw';
import { isScoreHeader, parseCsvRows, studentColumns } from '../../utils/csvUtils';
import { parseGradeReportRows, type GradeCsvPreview, type ParsedGradeRow } from '../../utils/gradeCsvParser';
import { getSignatureCellBoundsRatio } from '../../utils/signinSheetLayout';
import {
  containsArabicScript,
  getLocalIsoDate,
  prepareArabicPdfText,
  sanitizeFileName,
  sanitizeForWinAnsi,
  sanitizeZipEntryName,
} from '../../utils/securityUtils';
import { escapeCsvCell } from '../campus/extractionEngine';
import { openMuPdfRasterSession } from '../raster/mupdfRasterizer';
import type { ProgressCallback } from '../structural/structuralEngine';
import { parseClassRosterText } from './teacherEngine';
import { savePdfClean } from '../../utils/pdfCleanSave';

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

async function resolveOptionalFont(
  doc: PDFDocument,
  arabicFontBytes: ArrayBuffer | undefined,
): Promise<{ readonly regular: PDFFont; readonly bold: PDFFont; readonly hasUnicode: boolean }> {
  if (arabicFontBytes !== undefined && arabicFontBytes.byteLength > 0) {
    doc.registerFontkit(fontkit);
    const f = await doc.embedFont(new Uint8Array(arabicFontBytes), {
      subset: false,
      features: { liga: true, rlig: true, calt: true, mark: true, mkmk: true },
    });
    return { regular: f, bold: f, hasUnicode: true };
  }
  return {
    regular: await doc.embedFont(StandardFonts.Helvetica),
    bold: await doc.embedFont(StandardFonts.HelveticaBold),
    hasUnicode: false,
  };
}

function wrapBiDi(text: string, font: PDFFont, size: number, maxW: number, dir: 'rtl' | 'ltr'): readonly string[] {
  const words = text.split(/\s+/).filter((w) => w.length > 0);
  const out: string[] = [];
  let cur = '';
  for (const w of words) {
    const cand = cur.length === 0 ? w : `${cur} ${w}`;
    if (measureBiDiTextWidth(cand, font, size, dir) <= maxW) cur = cand;
    else { if (cur.length > 0) out.push(cur); cur = w; }
  }
  if (cur.length > 0) out.push(cur);
  return out;
}

/**
 * Deterministic Fisher-Yates question shuffler guaranteed to differ from Version A when n >= 2!
 */

/**
 * Teacher 16: Shuffles question blocks as cohesive units so a reading passage, diagram,
 * and its follow-up questions (sharing the same `blockGroupId`) stay locked together in order!
 */
export function buildBlockAwareShuffledOrder(
  questions: readonly SavedBankQuestion[],
  seed = 20261218,
): readonly number[] {
  const blocks: number[][] = [];
  const blockIndexById = new Map<string, number>();

  questions.forEach((q, idx) => {
    const gid = q.blockGroupId?.trim() ?? '';
    if (gid.length > 0) {
      const existing = blockIndexById.get(gid);
      if (existing !== undefined) {
        blocks[existing]?.push(idx);
      } else {
        blockIndexById.set(gid, blocks.length);
        blocks.push([idx]);
      }
    } else {
      blocks.push([idx]);
    }
  });

  if (blocks.length <= 1) return questions.map((_, i) => i);
  const blockOrder = buildShuffledQuestionOrder(blocks.length, seed);
  const flatOrder: number[] = [];
  for (const bIdx of blockOrder) {
    const grp = blocks[bIdx];
    if (grp !== undefined) flatOrder.push(...grp);
  }
  return flatOrder;
}

export function buildShuffledQuestionOrder(count: number, seed = 20261218): readonly number[] {
  const order = Array.from({ length: count }, (_, i) => i);
  if (count <= 1) return order;
  let s = seed >>> 0;
  for (let i = order.length - 1; i > 0; i -= 1) {
    s = (s * 1664525 + 1013904223) >>> 0;
    const j = s % (i + 1);
    const a = order[i];
    const b = order[j];
    if (a !== undefined && b !== undefined) {
      order[i] = b;
      order[j] = a;
    }
  }
  // Guarantee at least one position differs from [0, 1, ..., n-1]
  if (order.every((v, idx) => v === idx)) {
    const first = order[0];
    const second = order[1];
    if (first !== undefined && second !== undefined) {
      order[0] = second;
      order[1] = first;
    }
  }
  return order;
}

async function renderExamVersionPdf(
  questions: readonly SavedBankQuestion[],
  versionLabel: string,
  examTitle: string,
  courseCode: string,
  direction: 'rtl' | 'ltr',
  arabicFontBytes: ArrayBuffer | undefined,
): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const { regular, bold, hasUnicode } = await resolveOptionalFont(doc, arabicFontBytes);
  const fmt = (t: string): string => (hasUnicode ? prepareArabicPdfText(t) : sanitizeForWinAnsi(t));
  const isRtl = direction === 'rtl' && hasUnicode;
  const dir: 'rtl' | 'ltr' = isRtl ? 'rtl' : 'ltr';

  let page = doc.addPage(PageSizes.A4);
  const { width, height } = page.getSize();
  const margin = 46;
  const maxW = width - margin * 2;
  let y = height - 54;

  // Header & Student Name/ID box
  const totalPts = questions.reduce((sum, q) => sum + q.points, 0);
  const titleStr = fmt(`${examTitle || 'Exam'}${courseCode ? ` (${courseCode})` : ''} — ${versionLabel}`);
  const tw = measureBiDiTextWidth(titleStr, bold, 16, dir);
  drawBiDiText(page, titleStr, { x: isRtl ? Math.max(margin, width - margin - tw) : margin, y, size: 16, font: bold, color: rgb(0.05, 0.2, 0.44), baseDir: dir });
  y -= 28;

  page.drawRectangle({ x: margin, y: y - 28, width: maxW, height: 30, borderColor: rgb(0.55, 0.62, 0.72), borderWidth: 0.8, color: rgb(0.97, 0.98, 1) });
  const idBoxStr = fmt(
    isRtl
      ? `الاسم: ___________________________   الرقم: ______________   الدرجة: ____ / ${String(totalPts)}`
      : `Name: __________________________   ID: ______________   Score: ____ / ${String(totalPts)}`,
  );
  const ibw = measureBiDiTextWidth(idBoxStr, regular, 10, dir);
  drawBiDiText(page, idBoxStr, { x: isRtl ? Math.max(margin + 8, width - margin - 8 - ibw) : margin + 8, y: y - 18, size: 10, font: regular, color: rgb(0.15, 0.2, 0.28), baseDir: dir });
  y -= 50;

  questions.forEach((q, idx) => {
    const qHeader = fmt(
      isRtl
        ? `س${String(idx + 1)} (${String(q.points)} درجات · ${q.topic}):`
        : `Q${String(idx + 1)} (${String(q.points)} pts · ${q.topic}):`,
    );
    const wrappedPrompt = wrapBiDi(fmt(q.promptText), regular, 11.5, maxW - 12, dir);
    const neededH = 22 + wrappedPrompt.length * 17 + 44;
    if (y - neededH < 50) {
      page = doc.addPage(PageSizes.A4);
      y = height - 56;
    }

    const qhw = measureBiDiTextWidth(qHeader, bold, 11.5, dir);
    drawBiDiText(page, qHeader, { x: isRtl ? Math.max(margin, width - margin - qhw) : margin, y, size: 11.5, font: bold, color: rgb(0.06, 0.22, 0.46), baseDir: dir });
    y -= 18;

    for (const line of wrappedPrompt) {
      const lw = measureBiDiTextWidth(line, regular, 11.5, dir);
      drawBiDiText(page, line, { x: isRtl ? Math.max(margin + 8, width - margin - 8 - lw) : margin + 8, y, size: 11.5, font: regular, color: rgb(0.1, 0.14, 0.2), baseDir: dir });
      y -= 17;
    }

    // Write-in answer lines
    for (let l = 0; l < 2; l += 1) {
      y -= 14;
      page.drawLine({ start: { x: margin + 8, y }, end: { x: width - margin - 8, y }, thickness: 0.4, color: rgb(0.75, 0.8, 0.88), dashArray: [2, 2] });
    }
    y -= 18;
  });

  return await savePdfClean(doc);
}

/**
 * Teacher 1: Question Bank Exam Builder — builds Version A, a genuinely question-shuffled Version B,
 * and a question-by-question Answer Key CSV mapping Version B Q# back to Version A Q# + Model Answers!
 */
export async function executeQuestionBankExam(
  op: Extract<Stage6ToolOperation, { readonly tool: 'question-bank-exam' }>,
  onProgress: ProgressCallback,
): Promise<{ readonly artifacts: readonly OutputArtifact[]; readonly extractedText: string }> {
  if (op.questions.length === 0) {
    throw new PdfToolboxDomainError('EMPTY_PAGE_SELECTION', 'Add or select at least one question from the Question Bank.');
  }
  const hasArabic = op.questions.some((q) => containsArabicScript(q.promptText) || containsArabicScript(q.topic));
  if (hasArabic && (op.arabicFontBytes === undefined || op.arabicFontBytes.byteLength === 0)) {
    throw new PdfToolboxDomainError('ARABIC_FONT_REQUIRED', 'Arabic questions require attaching an Arabic TTF/OTF font.');
  }

  onProgress(20, 'building-version-a');
  const verABytes = await renderExamVersionPdf(
    op.questions,
    op.direction === 'rtl' ? 'النموذج أ' : 'Version A',
    op.examTitle,
    op.courseCode,
    op.direction,
    op.arabicFontBytes,
  );

  if (!op.includeVersionB || op.questions.length < 2) {
    onProgress(100, 'done');
    return {
      extractedText: `Generated Version A with ${String(op.questions.length)} question(s).`,
      artifacts: [
        {
          fileName: sanitizeFileName(`${op.outputBaseName}-version-A`, '.pdf'),
          mimeType: 'application/pdf',
          byteLength: verABytes.byteLength,
          buffer: toIndependentBuffer(verABytes),
        },
      ],
    };
  }

  onProgress(55, 'shuffling-questions-version-b');
  const orderB = buildBlockAwareShuffledOrder(op.questions);
  const shuffledQuestions = orderB.map((origIdx) => op.questions[origIdx]).filter((q): q is SavedBankQuestion => q !== undefined);
  const verBBytes = await renderExamVersionPdf(
    shuffledQuestions,
    op.direction === 'rtl' ? 'النموذج ب' : 'Version B',
    op.examTitle,
    op.courseCode,
    op.direction,
    op.arabicFontBytes,
  );

  const keyLines = ['Version B Q#,Version A Q#,Topic,Points,Model Answer'];
  const summaryLines = ['# Question-by-Question Answer Key Map (Version B -> Version A)', ''];
  orderB.forEach((origIdx, bIdx) => {
    const q = op.questions[origIdx];
    if (q === undefined) return;
    keyLines.push(
      [`Q${String(bIdx + 1)}`, `Q${String(origIdx + 1)}`, escapeCsvCell(q.topic), String(q.points), escapeCsvCell(q.answerKey)].join(','),
    );
    summaryLines.push(`- **Ver B Q${String(bIdx + 1)} = Ver A Q${String(origIdx + 1)}** (${q.topic}, ${String(q.points)} pts): ${q.answerKey}`);
  });

  const keyCsvBytes = new TextEncoder().encode(`\uFEFF${keyLines.join('\n')}`);
  const zipInput: Zippable = {};
  zipInput[sanitizeZipEntryName(`${op.outputBaseName}-Version-A.pdf`)] = [verABytes, { level: 0 }];
  zipInput[sanitizeZipEntryName(`${op.outputBaseName}-Version-B-Shuffled.pdf`)] = [verBBytes, { level: 0 }];
  zipInput['Answer-Key-Map-A-to-B.csv'] = [keyCsvBytes, { level: 0 }];

  const zipBytes = zipSync(zipInput);
  onProgress(100, 'done');
  return {
    extractedText: summaryLines.join('\n'),
    artifacts: [
      {
        fileName: sanitizeFileName(`${op.outputBaseName}-exam-pack`, '.zip'),
        mimeType: 'application/zip',
        byteLength: zipBytes.byteLength,
        buffer: toIndependentBuffer(zipBytes),
      },
    ],
  };
}

export { parseGradeReportRows, type GradeCsvPreview, type ParsedGradeRow };

export interface GradeDistributionStats {
  readonly totalRows: number;
  readonly studentCount: number; // denominator actually included in statistics
  readonly scoredCount: number;
  readonly missingCount: number;
  readonly invalidCount: number;
  readonly missingPolicy: 'exclude-missing' | 'count-as-zero';
  readonly scoreColumnIndex: number;
  readonly averageScore: number;
  readonly averagePercent: number;
  readonly medianScore: number;
  readonly minScore: number;
  readonly maxScore: number;
  readonly passCount: number;
  readonly passRatePercent: number;
  readonly buckets: Readonly<Record<'A' | 'B' | 'C' | 'D' | 'F', number>>;
}

/**
 * Computes grade distribution statistics strictly from the mapped score column (F13, F14, F15).
 */
export function computeGradeDistributionStats(
  marksCsv: string,
  maxScore: number,
  passThresholdPercent: number,
  options?: {
    readonly scoreColumnIndex?: number;
    readonly missingPolicy?: 'exclude-missing' | 'count-as-zero';
  },
): GradeDistributionStats {
  const safeMax = Math.max(1, maxScore);
  const missingPolicy = options?.missingPolicy ?? 'exclude-missing';
  const preview = parseGradeReportRows(marksCsv, safeMax, options?.scoreColumnIndex);

  const scores: number[] = [];
  for (const row of preview.rows) {
    if (row.status === 'scored' && row.parsedScore !== null) {
      scores.push(row.parsedScore);
    } else if (row.status === 'missing' && missingPolicy === 'count-as-zero') {
      scores.push(0);
    }
  }

  if (scores.length === 0) {
    throw new PdfToolboxDomainError(
      'EMPTY_PAGE_SELECTION',
      'No valid scores found in the selected score column. Check the column selection or Arabic/Western digits.',
    );
  }

  const sorted = [...scores].sort((a, b) => a - b);
  const sum = scores.reduce((a, b) => a + b, 0);
  const avg = sum / scores.length;

  // F15: Average the central pair for even-sized classes!
  const mid = Math.floor(sorted.length / 2);
  const median =
    sorted.length % 2 === 1
      ? (sorted[mid] ?? 0)
      : ((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2;

  const buckets: Record<'A' | 'B' | 'C' | 'D' | 'F', number> = { A: 0, B: 0, C: 0, D: 0, F: 0 };
  let passCount = 0;

  for (const sc of scores) {
    const pct = (sc / safeMax) * 100;
    if (pct >= passThresholdPercent) passCount += 1;
    if (pct >= 90) buckets.A += 1;
    else if (pct >= 80) buckets.B += 1;
    else if (pct >= 70) buckets.C += 1;
    else if (pct >= passThresholdPercent) buckets.D += 1;
    else buckets.F += 1;
  }

  return {
    totalRows: preview.rows.length,
    studentCount: scores.length,
    scoredCount: preview.scoredCount,
    missingCount: preview.missingCount,
    invalidCount: preview.invalidCount,
    missingPolicy,
    scoreColumnIndex: preview.detectedScoreColumnIndex,
    averageScore: Number(avg.toFixed(2)),
    averagePercent: Number(((avg / safeMax) * 100).toFixed(1)),
    medianScore: Number(median.toFixed(2)),
    minScore: sorted[0] ?? 0,
    maxScore: sorted[sorted.length - 1] ?? 0,
    passCount,
    passRatePercent: Number(((passCount / scores.length) * 100).toFixed(1)),
    buckets,
  };
}

/**
 * Teacher 3: Department Grade Report PDF — one-page executive summary with KPI cards
 * and a clean vector grade distribution bar chart (A, B, C, D, F).
 */
export async function executeGradeReportPdf(
  op: Extract<Stage6ToolOperation, { readonly tool: 'grade-report-pdf' }>,
  onProgress: ProgressCallback,
): Promise<{ readonly artifacts: readonly OutputArtifact[]; readonly extractedText: string; readonly stats: GradeDistributionStats }> {
  onProgress(20, 'computing-grade-statistics');
  const stats = computeGradeDistributionStats(op.marksCsvText, op.maxScore, op.passThresholdPercent, {
    ...(op.scoreColumnIndex !== undefined ? { scoreColumnIndex: op.scoreColumnIndex } : {}),
    ...(op.missingPolicy !== undefined ? { missingPolicy: op.missingPolicy } : {}),
  });

  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const page = doc.addPage(PageSizes.A4);
  const { width, height } = page.getSize();
  const margin = 48;

  // Header band
  page.drawRectangle({ x: 0, y: height - 86, width, height: 86, color: rgb(0.01, 0.36, 0.56) });
  const typed = await createAnyTextWriter(doc, [op.courseTitle]);
  typed.write(page, op.courseTitle.trim() || 'Department Grade Report', {
    x: margin,
    right: width - margin,
    y: height - 46,
    size: 20,
    font: bold,
    color: rgb(1, 1, 1),
  });
  page.drawText(`Generated: ${getLocalIsoDate()}  •  Scored: ${String(stats.studentCount)} (Missing: ${String(stats.missingCount)}, ${stats.missingPolicy === 'count-as-zero' ? 'counted as 0' : 'excluded'})  •  Pass: ${String(op.passThresholdPercent)}%`, {
    x: margin,
    y: height - 68,
    size: 10,
    font,
    color: rgb(0.86, 0.94, 1),
  });

  // 4 KPI metric cards
  const kpis: readonly { readonly label: string; readonly value: string }[] = [
    { label: 'Class Average', value: `${String(stats.averageScore)} / ${String(op.maxScore)} (${String(stats.averagePercent)}%)` },
    { label: 'Pass Rate', value: `${String(stats.passRatePercent)}% (${String(stats.passCount)}/${String(stats.studentCount)})` },
    { label: 'Median Score', value: `${String(stats.medianScore)} / ${String(op.maxScore)}` },
    { label: 'Range (Min – Max)', value: `${String(stats.minScore)} – ${String(stats.maxScore)}` },
  ];
  const cardGap = 12;
  const cardW = (width - margin * 2 - cardGap) / 2;
  const cardH = 56;
  kpis.forEach((kpi, idx) => {
    const col = idx % 2;
    const row = Math.floor(idx / 2);
    const x = margin + col * (cardW + cardGap);
    const y = height - 114 - (row + 1) * cardH - row * cardGap;
    page.drawRectangle({ x, y, width: cardW, height: cardH, color: rgb(0.96, 0.98, 1), borderColor: rgb(0.75, 0.82, 0.9), borderWidth: 0.8 });
    page.drawText(kpi.label, { x: x + 12, y: y + 36, size: 9.5, font, color: rgb(0.32, 0.4, 0.5) });
    page.drawText(kpi.value, { x: x + 12, y: y + 14, size: 13.5, font: bold, color: rgb(0.05, 0.18, 0.36) });
  });

  // Vector Grade Distribution Bar Chart
  const chartTop = height - 295;
  const chartBottom = 210;
  const chartH = chartTop - chartBottom;
  const chartW = width - margin * 2;
  page.drawText('Grade Distribution (A / B / C / D / F)', { x: margin, y: chartTop + 18, size: 13, font: bold, color: rgb(0.08, 0.16, 0.3) });
  page.drawLine({ start: { x: margin, y: chartBottom }, end: { x: width - margin, y: chartBottom }, thickness: 1, color: rgb(0.4, 0.46, 0.56) });

  const labels: readonly ('A' | 'B' | 'C' | 'D' | 'F')[] = ['A', 'B', 'C', 'D', 'F'];
  const colors = [
    rgb(0.04, 0.55, 0.38),
    rgb(0.01, 0.41, 0.63),
    rgb(0.26, 0.45, 0.78),
    rgb(0.82, 0.52, 0.05),
    rgb(0.76, 0.16, 0.16),
  ] as const;
  const maxBucket = Math.max(1, ...labels.map((l) => stats.buckets[l]));
  const slotW = chartW / labels.length;
  const barW = Math.min(64, slotW * 0.55);

  labels.forEach((lbl, idx) => {
    const count = stats.buckets[lbl];
    const barH = (count / maxBucket) * (chartH - 36);
    const bx = margin + idx * slotW + (slotW - barW) / 2;
    page.drawRectangle({ x: bx, y: chartBottom + 1, width: barW, height: Math.max(2, barH), color: colors[idx] ?? rgb(0.1, 0.4, 0.7) });
    const countStr = `${String(count)} (${String(Math.round((count / stats.studentCount) * 100))}%)`;
    page.drawText(countStr, { x: bx, y: chartBottom + barH + 8, size: 9.5, font: bold, color: rgb(0.12, 0.18, 0.28) });
    page.drawText(`Grade ${lbl}`, { x: bx + 6, y: chartBottom - 16, size: 10.5, font: bold, color: rgb(0.12, 0.18, 0.28) });
  });

  // Department sign-off footer
  page.drawText('Instructor Signature: ________________________     Department Chair: ________________________', {
    x: margin,
    y: 96,
    size: 10,
    font,
    color: rgb(0.28, 0.34, 0.44),
  });

  const saved = await savePdfClean(doc);
  onProgress(100, 'done');
  const summary = `Average: ${String(stats.averageScore)}/${String(op.maxScore)} (${String(stats.averagePercent)}%) | Median: ${String(stats.medianScore)} | Pass rate: ${String(stats.passRatePercent)}% (${String(stats.passCount)}/${String(stats.studentCount)}) | Missing: ${String(stats.missingCount)} (${stats.missingPolicy}) | Invalid: ${String(stats.invalidCount)} | A:${String(stats.buckets.A)} B:${String(stats.buckets.B)} C:${String(stats.buckets.C)} D:${String(stats.buckets.D)} F:${String(stats.buckets.F)}`;
  return {
    stats,
    extractedText: summary,
    artifacts: [{ fileName: op.outputFileName, mimeType: 'application/pdf', byteLength: saved.byteLength, buffer: toIndependentBuffer(saved) }],
  };
}

/**
 * Computes dark-ink pixel ratio inside a rectangular crop of an RGBA page image.
 */
export function measureSignatureBoxInkRatio(
  rgba: Uint8ClampedArray,
  imgWidth: number,
  imgHeight: number,
  x0Ratio: number,
  y0Ratio: number,
  x1Ratio: number,
  y1Ratio: number,
): number {
  const x0 = Math.max(0, Math.floor(x0Ratio * imgWidth));
  const y0 = Math.max(0, Math.floor(y0Ratio * imgHeight));
  const x1 = Math.min(imgWidth, Math.ceil(x1Ratio * imgWidth));
  const y1 = Math.min(imgHeight, Math.ceil(y1Ratio * imgHeight));
  let total = 0;
  let dark = 0;

  for (let y = y0; y < y1; y += 1) {
    for (let x = x0; x < x1; x += 1) {
      const idx = (y * imgWidth + x) * 4;
      const luma = 0.299 * (rgba[idx] ?? 255) + 0.587 * (rgba[idx + 1] ?? 255) + 0.114 * (rgba[idx + 2] ?? 255);
      total += 1;
      if (luma < 165) dark += 1;
    }
  }
  return total === 0 ? 0 : dark / total;
}

/**
 * Teacher 4: Attendance from Scanned Sign-In Sheets — detects ink inside each student's
 * signature box on our generated (or matching) sign-in table and writes an Attendance CSV!
 */
export async function executeAttendanceFromScan(
  op: Extract<Stage6ToolOperation, { readonly tool: 'attendance-from-scan' }>,
  sourceBuffers: Readonly<Record<DocumentId, ArrayBuffer>>,
  onProgress: ProgressCallback,
): Promise<{ readonly artifacts: readonly OutputArtifact[]; readonly extractedText: string }> {
  const roster = parseClassRosterText(op.rosterCsvText);
  if (roster.length === 0) {
    throw new PdfToolboxDomainError('EMPTY_PAGE_SELECTION', 'Paste the class roster (Name, ID) matching the sign-in sheet.');
  }

  onProgress(15, 'scanning-signature-boxes');
  const session = await openMuPdfRasterSession(getBytes(sourceBuffers, op.documentId));
  const rowsPerPage = Math.max(5, Math.min(40, op.rowsPerPage));
  const csvRows = ['Name,ID,Status,Ink Score'];
  const mdLines = ['# Detected Attendance Report', ''];
  let presentCount = 0;
  let uncertainCount = 0;

  try {
    for (let p = 0; p < session.numPages; p += 1) {
      const slice = roster.slice(p * rowsPerPage, (p + 1) * rowsPerPage);
      if (slice.length === 0) break;
      const rendered = session.renderPageRgba(p, 1.5);

      slice.forEach((student, rowIdx) => {
        // F20: Sample exact cell coordinates shared with executeSignInSheetGenerator
        const bounds = getSignatureCellBoundsRatio(rendered.pageWidthPt, rendered.pageHeightPt, rowIdx, op.direction);
        const inkRatio = measureSignatureBoxInkRatio(
          rendered.rgba,
          rendered.width,
          rendered.height,
          bounds.x0,
          bounds.y0,
          bounds.x1,
          bounds.y1,
        );
        const status: 'Present' | 'Uncertain' | 'Absent' =
          inkRatio >= 0.015 ? 'Present' : inkRatio >= 0.004 ? 'Uncertain' : 'Absent';
        if (status === 'Present') presentCount += 1;
        else if (status === 'Uncertain') uncertainCount += 1;
        const icon = status === 'Present' ? '✓ Present' : status === 'Uncertain' ? '⚠ Uncertain (inspect box)' : '× Absent';
        csvRows.push([escapeCsvCell(student.name), escapeCsvCell(student.id), status, `${(inkRatio * 100).toFixed(2)}%`].join(','));
        mdLines.push(`- **${student.name}** (${student.id}): ${icon} (${(inkRatio * 100).toFixed(2)}% ink)`);
      });
      onProgress(20 + Math.round(((p + 1) / Math.max(1, session.numPages)) * 75), 'detecting-signatures');
    }
  } finally {
    session.destroy();
  }

  mdLines.splice(
    1,
    0,
    `Present: **${String(presentCount)} / ${String(roster.length)}**${uncertainCount > 0 ? ` · Uncertain (review required): **${String(uncertainCount)}**` : ''}`,
    '',
  );
  const csvBytes = new TextEncoder().encode(`\uFEFF${csvRows.join('\n')}`);
  onProgress(100, 'done');
  return {
    extractedText: mdLines.join('\n'),
    artifacts: [
      {
        fileName: sanitizeFileName(`${op.outputBaseName}-attendance`, '.csv'),
        mimeType: 'text/csv',
        byteLength: csvBytes.byteLength,
        buffer: toIndependentBuffer(csvBytes),
      },
    ],
  };
}

/**
 * Teacher 5: Report-Card Mail-Merge Letters — generates one personalized Arabic or English
 * progress report PDF per student from a CSV (Name,ID,Mark,Comment) inside a single ZIP!
 */
export async function executeReportCardMerge(
  op: Extract<Stage6ToolOperation, { readonly tool: 'report-card-merge' }>,
  onProgress: ProgressCallback,
): Promise<readonly OutputArtifact[]> {
  const parsedRows = parseCsvRows(op.studentsCsvText);
  const records: { readonly name: string; readonly id: string; readonly mark: string; readonly comment: string }[] = [];

  const columns = studentColumns(parsedRows[0] ?? []);
  const named = columns.hasHeader ? (parsedRows[0] ?? []).findIndex(isScoreHeader) : -1;
  const mark = named >= 0 ? named : 2;
  for (let i = columns.hasHeader ? 1 : 0; i < parsedRows.length; i += 1) {
    const parts = parsedRows[i] ?? [];
    const name = parts[columns.name] ?? '';
    if (name.length > 0) {
      records.push({
        name,
        id: parts[columns.id] ?? String(records.length + 1).padStart(3, '0'),
        mark: parts[mark] ?? '—',
        comment: parts.filter((_, k) => k !== columns.name && k !== columns.id && k !== mark).join(', ') || (op.language === 'ar' ? 'أداء جيد، نتمنى لك مزيداً من التقدم.' : 'Good progress this term.'),
      });
    }
  }

  if (records.length === 0) {
    throw new PdfToolboxDomainError('EMPTY_PAGE_SELECTION', 'Paste student rows (Name,ID,Mark,Comment) first.');
  }
  const needsAr = op.language === 'ar' || records.some((r) => containsArabicScript(r.name) || containsArabicScript(r.comment));
  if (needsAr && (op.arabicFontBytes === undefined || op.arabicFontBytes.byteLength === 0)) {
    throw new PdfToolboxDomainError('ARABIC_FONT_REQUIRED', 'Arabic report cards require attaching an Arabic TTF/OTF font.');
  }

  const zipInput: Zippable = {};
  for (let i = 0; i < records.length; i += 1) {
    const stu = records[i];
    if (stu === undefined) continue;
    const doc = await PDFDocument.create();
    const { regular, bold, hasUnicode } = await resolveOptionalFont(doc, op.arabicFontBytes);
    const fmt = (t: string): string => (hasUnicode ? prepareArabicPdfText(t) : sanitizeForWinAnsi(t));
    const isRtl = op.language === 'ar' && hasUnicode;
    const dir: 'rtl' | 'ltr' = isRtl ? 'rtl' : 'ltr';

    const page = doc.addPage(PageSizes.A4);
    const { width, height } = page.getSize();
    const margin = 52;
    const maxW = width - margin * 2;

    page.drawRectangle({ x: 0, y: height - 74, width, height: 74, color: rgb(0.01, 0.38, 0.58) });
    const head = fmt(op.schoolName.trim() || (isRtl ? 'تقرير مستوى الطالب' : 'Student Progress Report Card'));
    const hw = measureBiDiTextWidth(head, bold, 18, dir);
    drawBiDiText(page, head, { x: isRtl ? Math.max(margin, width - margin - hw) : margin, y: height - 46, size: 18, font: bold, color: rgb(1, 1, 1), baseDir: dir });

    const termStr = fmt(`${op.termLabel.trim() || (isRtl ? 'الفصل الدراسي' : 'Academic Term')} · ${getLocalIsoDate()}`);
    const tsw = measureBiDiTextWidth(termStr, regular, 10, dir);
    drawBiDiText(page, termStr, { x: isRtl ? Math.max(margin, width - margin - tsw) : margin, y: height - 64, size: 10, font: regular, color: rgb(0.86, 0.94, 1), baseDir: dir });

    let y = height - 118;
    const intro = fmt(
      op.introTemplate.trim() ||
        (isRtl
          ? `ولي أمر الطالب/ة الفاضل، نرفق لكم أدناه ملخص أداء ومستوى الطالب/ة خلال الفصل الحالي:`
          : `Dear Parent / Guardian, please find below a summary of your student's performance for this term:`),
    );
    for (const line of wrapBiDi(intro, regular, 11.5, maxW, dir)) {
      const lw = measureBiDiTextWidth(line, regular, 11.5, dir);
      drawBiDiText(page, line, { x: isRtl ? Math.max(margin, width - margin - lw) : margin, y, size: 11.5, font: regular, color: rgb(0.14, 0.18, 0.26), baseDir: dir });
      y -= 19;
    }
    y -= 16;

    // Student info & score card box
    page.drawRectangle({ x: margin, y: y - 92, width: maxW, height: 96, color: rgb(0.95, 0.98, 1), borderColor: rgb(0.62, 0.72, 0.84), borderWidth: 0.9 });
    const rows = [
      isRtl ? `اسم الطالب: ${stu.name}` : `Student Name: ${stu.name}`,
      isRtl ? `الرقم المدرسي: ${stu.id}` : `Student ID: ${stu.id}`,
      isRtl ? `الدرجة / التقدير: ${stu.mark}` : `Grade / Mark: ${stu.mark}`,
    ];
    let ry = y - 22;
    for (const row of rows) {
      const safeRow = fmt(row);
      const rw = measureBiDiTextWidth(safeRow, bold, 13, dir);
      drawBiDiText(page, safeRow, { x: isRtl ? Math.max(margin + 14, width - margin - 14 - rw) : margin + 14, y: ry, size: 13, font: bold, color: rgb(0.05, 0.2, 0.42), baseDir: dir });
      ry -= 28;
    }

    y -= 126;
    const cLabel = fmt(isRtl ? 'ملاحظات المعلم:' : 'Teacher Comments:');
    const clw = measureBiDiTextWidth(cLabel, bold, 12, dir);
    drawBiDiText(page, cLabel, { x: isRtl ? Math.max(margin, width - margin - clw) : margin, y, size: 12, font: bold, color: rgb(0.08, 0.16, 0.3), baseDir: dir });
    y -= 22;
    for (const cl of wrapBiDi(fmt(stu.comment), regular, 11.5, maxW, dir)) {
      const cw = measureBiDiTextWidth(cl, regular, 11.5, dir);
      drawBiDiText(page, cl, { x: isRtl ? Math.max(margin, width - margin - cw) : margin, y, size: 11.5, font: regular, color: rgb(0.14, 0.18, 0.26), baseDir: dir });
      y -= 18;
    }

    const pdfBytes = await savePdfClean(doc);
    const entryName = sanitizeZipEntryName(`${stu.id}_${stu.name.replace(/\s+/g, '_')}_report.pdf`);
    zipInput[entryName] = [pdfBytes, { level: 0 }];
    onProgress(10 + Math.round(((i + 1) / records.length) * 82), 'merging-report-cards');
  }

  const zipBytes = zipSync(zipInput);
  onProgress(100, 'done');
  return [
    {
      fileName: sanitizeFileName(op.outputZipName, '.zip'),
      mimeType: 'application/zip',
      byteLength: zipBytes.byteLength,
      buffer: toIndependentBuffer(zipBytes),
    },
  ];
}

/**
 * Teacher 6: Ministry of Education Planning Templates — Weekly Plan & Daily Lesson Plan
 * structured bilingual table exported directly to landscape A4 PDF!
 */
export async function executeMinistryPlanTemplate(
  op: Extract<Stage6ToolOperation, { readonly tool: 'ministry-plan-template' }>,
  onProgress: ProgressCallback,
): Promise<readonly OutputArtifact[]> {
  const allTxt = [op.schoolName, op.teacherName, op.subjectName, op.gradeLevel, op.unitOrWeekTitle, op.homeworkNote, ...op.rows.map((r) => `${r.dayOrPhase} ${r.topic} ${r.objectives} ${r.activities} ${r.assessment}`)].join(' ');
  const hasArabic = op.language === 'ar' || containsArabicScript(allTxt);
  if (hasArabic && (op.arabicFontBytes === undefined || op.arabicFontBytes.byteLength === 0)) {
    throw new PdfToolboxDomainError('ARABIC_FONT_REQUIRED', 'Arabic Ministry planning templates require attaching an Arabic TTF/OTF font.');
  }

  onProgress(20, 'building-ministry-plan');
  const doc = await PDFDocument.create();
  const { regular, bold, hasUnicode } = await resolveOptionalFont(doc, op.arabicFontBytes);
  const fmt = (t: string): string => (hasUnicode ? prepareArabicPdfText(t) : sanitizeForWinAnsi(t));
  const isRtl = op.language === 'ar' && hasUnicode;
  const dir: 'rtl' | 'ltr' = isRtl ? 'rtl' : 'ltr';

  // Landscape A4 for spacious 5-column planning table
  const page = doc.addPage([PageSizes.A4[1], PageSizes.A4[0]]);
  const { width, height } = page.getSize();
  const margin = 34;
  const tableW = width - margin * 2;

  page.drawRectangle({ x: 0, y: height - 58, width, height: 58, color: rgb(0.02, 0.34, 0.52) });
  const titleStr = fmt(
    op.planKind === 'weekly-plan'
      ? isRtl ? 'الخطة الأسبوعية للمادة الدراسية' : 'Ministry Weekly Instructional Plan'
      : isRtl ? 'نموذج تحضير الدرس اليومي' : 'Ministry Daily Lesson Plan',
  );
  const tw = measureBiDiTextWidth(titleStr, bold, 16, dir);
  drawBiDiText(page, titleStr, { x: isRtl ? Math.max(margin, width - margin - tw) : margin, y: height - 36, size: 16, font: bold, color: rgb(1, 1, 1), baseDir: dir });

  // Metadata strip
  const metaText = fmt(
    isRtl
      ? `المدرسة: ${op.schoolName || '—'}  |  المعلم: ${op.teacherName || '—'}  |  المادة: ${op.subjectName || '—'}  |  الصف: ${op.gradeLevel || '—'}  |  الوحدة/الأسبوع: ${op.unitOrWeekTitle || '—'}`
      : `School: ${op.schoolName || '—'}  |  Teacher: ${op.teacherName || '—'}  |  Subject: ${op.subjectName || '—'}  |  Grade: ${op.gradeLevel || '—'}  |  Unit/Week: ${op.unitOrWeekTitle || '—'}`,
  );
  const mw = measureBiDiTextWidth(metaText, bold, 9.5, dir);
  drawBiDiText(page, metaText, { x: isRtl ? Math.max(margin, width - margin - mw) : margin, y: height - 80, size: 9.5, font: bold, color: rgb(0.12, 0.2, 0.34), baseDir: dir });

  const colRatios = [0.14, 0.2, 0.24, 0.24, 0.18] as const;
  const rawHeaders = isRtl
    ? [op.planKind === 'weekly-plan' ? 'اليوم' : 'المرحلة', 'الموضوع', 'الأهداف التعليمية', 'الأنشطة والاستراتيجيات', 'التقويم']
    : [op.planKind === 'weekly-plan' ? 'Day' : 'Phase', 'Topic', 'Learning Objectives', 'Activities', 'Assessment'];
  const headers = isRtl ? [...rawHeaders].reverse() : rawHeaders;
  const widths = (isRtl ? [...colRatios].reverse() : [...colRatios]).map((r) => r * tableW);

  let y = height - 102;
  const hdrH = 26;
  page.drawRectangle({ x: margin, y: y - hdrH, width: tableW, height: hdrH, color: rgb(0.9, 0.94, 0.99), borderColor: rgb(0.55, 0.65, 0.78), borderWidth: 0.8 });

  let cx = margin;
  headers.forEach((h, idx) => {
    const cw = widths[idx] ?? 100;
    const hTxt = fmt(h);
    const hw = measureBiDiTextWidth(hTxt, bold, 9.5, dir);
    drawBiDiText(page, hTxt, { x: isRtl ? Math.max(cx + 4, cx + cw - 6 - hw) : cx + 6, y: y - 16, size: 9.5, font: bold, color: rgb(0.06, 0.16, 0.32), baseDir: dir });
    if (idx > 0) page.drawLine({ start: { x: cx, y }, end: { x: cx, y: y - hdrH }, thickness: 0.5, color: rgb(0.65, 0.72, 0.82) });
    cx += cw;
  });
  y -= hdrH;

  const rowH = Math.min(72, Math.max(46, Math.floor((y - 96) / Math.max(1, op.rows.length))));
  for (const row of op.rows) {
    if (y - rowH < 72) break;
    page.drawRectangle({ x: margin, y: y - rowH, width: tableW, height: rowH, borderColor: rgb(0.75, 0.8, 0.88), borderWidth: 0.6 });
    const rawVals = [row.dayOrPhase, row.topic, row.objectives, row.activities, row.assessment];
    const vals = isRtl ? [...rawVals].reverse() : rawVals;

    let rx = margin;
    vals.forEach((val, idx) => {
      const cw = widths[idx] ?? 100;
      const lines = wrapBiDi(fmt(val), regular, 9, cw - 10, dir).slice(0, 4);
      let ly = y - 14;
      for (const ln of lines) {
        const lw = measureBiDiTextWidth(ln, regular, 9, dir);
        drawBiDiText(page, ln, { x: isRtl ? Math.max(rx + 4, rx + cw - 5 - lw) : rx + 5, y: ly, size: 9, font: regular, color: rgb(0.14, 0.18, 0.24), baseDir: dir });
        ly -= 12;
      }
      if (idx > 0) page.drawLine({ start: { x: rx, y }, end: { x: rx, y: y - rowH }, thickness: 0.5, color: rgb(0.75, 0.8, 0.88) });
      rx += cw;
    });
    y -= rowH;
  }

  if (op.homeworkNote.trim().length > 0) {
    const hwStr = fmt(`${isRtl ? 'الواجب المنزلي / الملاحظات:' : 'Homework / Notes:'} ${op.homeworkNote.trim()}`);
    const hww = measureBiDiTextWidth(hwStr, regular, 9.5, dir);
    drawBiDiText(page, hwStr, { x: isRtl ? Math.max(margin, width - margin - hww) : margin, y: 42, size: 9.5, font: regular, color: rgb(0.2, 0.25, 0.34), baseDir: dir });
  }

  const saved = await savePdfClean(doc);
  onProgress(100, 'done');
  return [{ fileName: op.outputFileName, mimeType: 'application/pdf', byteLength: saved.byteLength, buffer: toIndependentBuffer(saved) }];
}
