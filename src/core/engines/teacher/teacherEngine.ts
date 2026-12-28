import { createAnyTextWriter } from '../../utils/anyTextWriter';
import fontkit from '../../utils/arabicFontkit';
import { zipSync, type Zippable } from 'fflate';
import {
  PDFDocument,
  PDFName,
  PageSizes,
  StandardFonts,
  rgb,
  type PDFFont,
  type PDFPage,
} from 'pdf-lib';
import { PdfToolboxDomainError } from '../../errors';
import { asDocumentId, type DocumentId, type OutputArtifact } from '../../types';
import type { RedactionBox } from '../../types.campus';
import type { Stage6ToolOperation } from '../../types.teacher';
import { openLocalPdfJsDocument } from '../../rendering/pdfjsLoader';
import { drawArabicCanvasFallback } from '../../utils/arabicCanvasFallback';
import { assessTextLayerHealth } from '../arabic/arabicTextCore';
import { pageMatchesAnyNormalizedPattern, type RedactionTermStat, type SearchMatchPreview } from '../../utils/arabicSearchIndex';
import { createRobustTextSource, findRedactionMatchesWithFallback } from '../arabic/robustPageText';
import { drawBiDiText, measureBiDiTextWidth } from '../../utils/bidiPdfDraw';
import { parseCsvRows } from '../../utils/csvUtils';
import { getVisualPageGeometry, visualToPdfCoords } from '../../utils/pageGeometry';
import { SIGNIN_SHEET_LAYOUT } from '../../utils/signinSheetLayout';
import {
  containsArabicScript,
  getLocalIsoDate,
  prepareArabicPdfText,
  sanitizeFileName,
  sanitizeForWinAnsi,
  sanitizeZipEntryName,
} from '../../utils/securityUtils';
import type { RedactionPages } from '../../types.redaction';
import { redactWithReport } from '../campus/reviewPrivacyEngine';
import { generateQrMatrix } from '../everyday/qrEncoder';
import type { ProgressCallback } from '../structural/structuralEngine';
import { openMuPdfRasterSession } from '../raster/mupdfRasterizer';
import { mergeGradeIntoRosterCsv } from './teacherExpansionEngine';
import { findHiddenTextMatches, type HiddenTextMatch } from '../../utils/pdfAnnotationText';
import { copyPagesClean, savePdfClean } from '../../utils/pdfCleanSave';

const MM_TO_PT = 72 / 25.4;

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

async function resolveTeacherFonts(
  doc: PDFDocument,
  arabicFontBytes: ArrayBuffer | undefined,
): Promise<{ readonly regular: PDFFont; readonly bold: PDFFont; readonly hasUnicode: boolean }> {
  const unicodeBytes =
    arabicFontBytes !== undefined && arabicFontBytes.byteLength > 0 ? arabicFontBytes : null;
  if (unicodeBytes !== null) {
    doc.registerFontkit(fontkit);
    const f = await doc.embedFont(new Uint8Array(unicodeBytes), {
      subset: false,
      features: { liga: true, rlig: true, calt: true, mark: true, mkmk: true },
    });
    return { regular: f, bold: f, hasUnicode: true };
  }
  const regular = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  return { regular, bold, hasUnicode: false };
}

function drawQrOnPage(
  page: PDFPage,
  payload: string,
  vx0: number,
  vy0: number,
  qrSizePt: number,
): void {
  const qr = generateQrMatrix(payload);
  const geom = getVisualPageGeometry(page);
  const quietZone = 4;
  const cellPt = qrSizePt / (qr.size + quietZone * 2);

  const bgPos = visualToPdfCoords(geom, vx0, vy0);
  page.drawRectangle({
    x: bgPos.x,
    y: bgPos.y,
    width: qrSizePt,
    height: qrSizePt,
    rotate: bgPos.rotate,
    color: rgb(1, 1, 1),
    borderColor: rgb(0.8, 0.84, 0.9),
    borderWidth: 0.5,
  });

  for (let row = 0; row < qr.size; row += 1) {
    const rowData = qr.modules[row];
    if (rowData === undefined) continue;
    for (let col = 0; col < qr.size; col += 1) {
      if (rowData[col] === true) {
        const modPos = visualToPdfCoords(
          geom,
          vx0 + (col + quietZone) * cellPt,
          vy0 + qrSizePt - (row + quietZone + 1) * cellPt,
        );
        page.drawRectangle({
          x: modPos.x,
          y: modPos.y,
          width: cellPt + 0.15,
          height: cellPt + 0.15,
          rotate: modPos.rotate,
          color: rgb(0.05, 0.07, 0.12),
        });
      }
    }
  }
}

export interface ParsedRosterStudent {
  readonly name: string;
  readonly id: string;
}


export function parseClassRosterText(raw: string): readonly ParsedRosterStudent[] {
  const rows = parseCsvRows(raw);
  const out: ParsedRosterStudent[] = [];
  for (let i = 0; i < rows.length; i += 1) {
    const parts = rows[i] ?? [];
    const first = parts[0] ?? '';
    const second = parts[1] ?? '';
    if (i === 0 && /^(?:name|student|student\s*name|الاسم)$/i.test(first) && /^(?:id|student.?id|الرقم)/i.test(second)) continue;
    if (first.length > 0) out.push({ name: first, id: second || String(out.length + 1).padStart(3, '0') });
  }
  return out;
}

/**
 * Teacher 1: Exam Builder (merges Q+A docs, stamps Name/ID header box, exports Version A & optional Version B)
 */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Computes a deterministic page permutation for Version B that is guaranteed to differ
 * from Version A whenever the exam has 2+ pages (keeping page 0 fixed as instructions when >= 3 pages).
 */
export function computeExamVersionBOrder(totalPages: number, seed = 20261217): readonly number[] {
  if (totalPages <= 1) return Array.from({ length: totalPages }, (_, i) => i);
  if (totalPages === 2) return [1, 0];

  const rest = Array.from({ length: totalPages - 1 }, (_, i) => i + 1);
  const rand = mulberry32(seed);
  for (let i = rest.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rand() * (i + 1));
    const a = rest[i];
    const b = rest[j];
    if (a !== undefined && b !== undefined) {
      rest[i] = b;
      rest[j] = a;
    }
  }
  // Guarantee non-identity permutation
  const isIdentity = rest.every((val, idx) => val === idx + 1);
  if (isIdentity && rest.length >= 2) {
    const first = rest[0];
    const second = rest[1];
    if (first !== undefined && second !== undefined) {
      rest[0] = second;
      rest[1] = first;
    }
  }
  return [0, ...rest];
}

/**
 * Teacher 1 + Critical 8: Exam Builder (merges Q+A docs, stamps Name/ID header box,
 * generates Version A and genuinely shuffled Version B + Answer Key Page-Mapping Sheet in ZIP).
 */
export async function executeExamBuilder(
  op: Extract<Stage6ToolOperation, { readonly tool: 'exam-builder' }>,
  sourceBuffers: Readonly<Record<DocumentId, ArrayBuffer>>,
  onProgress: ProgressCallback,
): Promise<readonly OutputArtifact[]> {
  if (op.documentIds.length === 0) {
    throw new PdfToolboxDomainError('EMPTY_PAGE_SELECTION', 'Load at least one exam question or answer sheet PDF.');
  }

  // First assemble combined source pages to inspect total page count
  const combinedSource = await PDFDocument.create();
  for (const docId of op.documentIds) {
    const src = await PDFDocument.load(getBytes(sourceBuffers, docId), { updateMetadata: false });
    const indices = Array.from({ length: src.getPageCount() }, (_, i) => i);
    const copied = await copyPagesClean(combinedSource, src, indices);
    for (const p of copied) combinedSource.addPage(p);
  }
  const combinedBytes = await savePdfClean(combinedSource);
  const totalPages = combinedSource.getPageCount();
  const shuffleSeed = 20261217 + totalPages * 31;

  const buildVersion = async (
    versionLabel: 'A' | 'B',
    pageOrder: readonly number[],
  ): Promise<Uint8Array> => {
    const srcDoc = await PDFDocument.load(combinedBytes, { updateMetadata: false });
    const outDoc = await PDFDocument.create();
    const copied = await copyPagesClean(outDoc, srcDoc, [...pageOrder]);
    for (const p of copied) outDoc.addPage(p);

    const { regular, bold, hasUnicode } = await resolveTeacherFonts(outDoc, op.arabicFontBytes);
    const fmt = (t: string): string => (hasUnicode ? prepareArabicPdfText(t) : sanitizeForWinAnsi(t));
    const pages = outDoc.getPages();

    for (let i = 0; i < pages.length; i += 1) {
      const page = pages[i];
      if (page === undefined) continue;
      const geom = getVisualPageGeometry(page);

      if (op.addStudentHeaderBox) {
        const boxH = 26;
        const boxPos = visualToPdfCoords(geom, 28, geom.visualHeight - boxH - 12);
        page.drawRectangle({
          x: boxPos.x,
          y: boxPos.y,
          width: geom.visualWidth - 56,
          height: boxH,
          rotate: boxPos.rotate,
          color: rgb(0.97, 0.98, 1),
          borderColor: rgb(0.25, 0.35, 0.5),
          borderWidth: 0.75,
        });

        const versionTag =
          versionLabel === 'B' && totalPages <= 1
            ? 'Copy B (1-page exam)'
            : `Version ${versionLabel}`;
        const headerText = fmt(
          `${op.courseCode ? `${op.courseCode} | ` : ''}${op.examTitle || 'Exam'}  [${versionTag}]   Name: ___________________   ID: __________`,
        );
        const txtPos = visualToPdfCoords(geom, 36, geom.visualHeight - boxH - 3);
        drawBiDiText(page, headerText, {
          x: txtPos.x,
          y: txtPos.y,
          rotate: txtPos.rotate,
          size: 9,
          font: bold,
          color: rgb(0.1, 0.16, 0.28),
        });
      }

      const footer = fmt(`Version ${versionLabel} — Page ${String(i + 1)} / ${String(pages.length)}`);
      const fw = measureBiDiTextWidth(footer, regular, 9);
      const fPos = visualToPdfCoords(geom, (geom.visualWidth - fw) / 2, 16);
      drawBiDiText(page, footer, {
        x: fPos.x,
        y: fPos.y,
        rotate: fPos.rotate,
        size: 9,
        font: regular,
        color: rgb(0.35, 0.4, 0.48),
      });
    }

    return await savePdfClean(outDoc);
  };

  onProgress(20, 'building-version-a');
  const orderA = Array.from({ length: totalPages }, (_, i) => i);
  const bytesA = await buildVersion('A', orderA);

  if (!op.includeVersionB) {
    onProgress(100, 'done');
    return [
      {
        fileName: sanitizeFileName(`${op.outputBaseName}-Version-A`, '.pdf'),
        mimeType: 'application/pdf',
        byteLength: bytesA.byteLength,
        buffer: toIndependentBuffer(bytesA),
      },
    ];
  }

  onProgress(55, 'building-version-b');
  const orderB = computeExamVersionBOrder(totalPages, shuffleSeed);
  const bytesB = await buildVersion('B', orderB);

  // Build printable Answer Key / Page-Mapping Cross-Reference Sheet for the teacher
  onProgress(80, 'building-answer-key-map');
  const keyDoc = await PDFDocument.create();
  const keyFont = await keyDoc.embedFont(StandardFonts.Helvetica);
  const keyBold = await keyDoc.embedFont(StandardFonts.HelveticaBold);
  const keyPage = keyDoc.addPage(PageSizes.A4);
  const { height: kh } = keyPage.getSize();
  const typed = await createAnyTextWriter(keyDoc, [op.examTitle]);
  typed.write(keyPage, `${op.examTitle || 'Exam'} — Version A / B Answer Key Map`, {
    x: 48,
    right: keyPage.getWidth() - 48,
    y: kh - 64,
    size: 16,
    font: keyBold,
    color: rgb(0.06, 0.18, 0.4),
  });
  keyPage.drawText(`Shuffle Seed: ${String(shuffleSeed)}   |   Generated: ${getLocalIsoDate()}   |   Total Pages: ${String(totalPages)}`, {
    x: 48,
    y: kh - 88,
    size: 10,
    font: keyFont,
    color: rgb(0.35, 0.4, 0.48),
  });
  if (totalPages <= 1) {
    keyPage.drawText('Note: Exam has only 1 page; add 2+ question pages to shuffle page order between Version A and Version B.', {
      x: 48,
      y: kh - 122,
      size: 10.5,
      font: keyFont,
      color: rgb(0.75, 0.25, 0.1),
    });
  } else {
    let ky = kh - 126;
    orderB.forEach((origIdx, bIdx) => {
      if (ky < 60) return;
      keyPage.drawText(
        `Version B Page ${String(bIdx + 1)}   --->   Version A Page ${String(origIdx + 1)}${bIdx === 0 && origIdx === 0 ? '  (Cover / Instructions Fixed)' : ''}`,
        { x: 48, y: ky, size: 11, font: keyFont, color: rgb(0.12, 0.16, 0.24) },
      );
      ky -= 22;
    });
  }
  const keyBytes = await savePdfClean(keyDoc);

  onProgress(92, 'archiving-versions-zip');
  const zipInput: Zippable = {
    [sanitizeZipEntryName(`${op.outputBaseName}-Version-A.pdf`)]: [bytesA, { level: 0 }],
    [sanitizeZipEntryName(`${op.outputBaseName}-Version-B.pdf`)]: [bytesB, { level: 0 }],
    [sanitizeZipEntryName(`${op.outputBaseName}-Answer-Key-Map.pdf`)]: [keyBytes, { level: 0 }],
  };
  const zipBytes = zipSync(zipInput);
  onProgress(100, 'done');
  return [
    {
      fileName: sanitizeFileName(`${op.outputBaseName}-Versions-AB`, '.zip'),
      mimeType: 'application/zip',
      byteLength: zipBytes.byteLength,
      buffer: toIndependentBuffer(zipBytes),
    },
  ];
}

/**
 * Teacher 2: Personalize from Class List (CSV Name,ID -> one stamped + QR-tagged PDF per student in ZIP)
 */
export async function executeClassListPersonalize(
  op: Extract<Stage6ToolOperation, { readonly tool: 'class-list-personalize' }>,
  sourceBuffers: Readonly<Record<DocumentId, ArrayBuffer>>,
  onProgress: ProgressCallback,
): Promise<readonly OutputArtifact[]> {
  const roster = parseClassRosterText(op.csvText);
  if (roster.length === 0) {
    throw new PdfToolboxDomainError('EMPTY_PAGE_SELECTION', 'Provide at least one student row (Name, ID).');
  }
  if (
    roster.some((r) => containsArabicScript(r.name)) &&
    (op.arabicFontBytes === undefined || op.arabicFontBytes.byteLength === 0)
  ) {
    throw new PdfToolboxDomainError(
      'ARABIC_FONT_REQUIRED',
      'Arabic student names detected in class roster. Attach an Arabic TTF/OTF font first.',
    );
  }

  const baseBytes = getBytes(sourceBuffers, op.documentId);
  const zipInput: Zippable = {};

  for (let i = 0; i < roster.length; i += 1) {
    const student = roster[i];
    if (student === undefined) continue;

    const doc = await PDFDocument.load(baseBytes, { updateMetadata: false });
    const needsCustomFont = containsArabicScript(student.name) || containsArabicScript(student.id);
    const { bold, hasUnicode } = await resolveTeacherFonts(doc, needsCustomFont ? op.arabicFontBytes : undefined);
    const fmt = (t: string): string => (hasUnicode ? prepareArabicPdfText(t) : sanitizeForWinAnsi(t));
    const pages = doc.getPages();

    if (op.includeQrCode) {
      const qrPayload = `${student.id}|${student.name}`;
      const qrBytes = new TextEncoder().encode(qrPayload).byteLength;
      if (qrBytes > 106) throw new PdfToolboxDomainError('UNKNOWN_PROCESSING_ERROR', `QR payload for "${student.name}" is ${String(qrBytes)} UTF-8 bytes (max 106 bytes). Shorten the name or ID.`);
    }

    for (let pIdx = 0; pIdx < pages.length; pIdx += 1) {
      const page = pages[pIdx];
      if (page === undefined) continue;
      const geom = getVisualPageGeometry(page);
      const label = fmt(`${student.name} — ID: ${student.id}`);
      const pos = visualToPdfCoords(geom, 32, geom.visualHeight - 24);
      drawBiDiText(page, label, { x: pos.x, y: pos.y, rotate: pos.rotate, size: 10, font: bold, color: rgb(0.08, 0.25, 0.52) });
      if (op.includeQrCode && pIdx === 0) drawQrOnPage(page, `${student.id}|${student.name}`, geom.visualWidth - 64, geom.visualHeight - 66, 48);
    }

    const saved = await savePdfClean(doc);
    const entryName = sanitizeZipEntryName(`${student.id}_${student.name}.pdf`);
    zipInput[entryName] = [saved, { level: 0 }];
    onProgress(10 + Math.round(((i + 1) / roster.length) * 80), 'personalizing-class-pdfs');
  }

  onProgress(95, 'archiving-class-zip');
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
 * Teacher 3: Tap-to-Grade Marks (tick, cross, score, comments + optional Total Score Summary page)
 */
export async function executeTapToGrade(
  op: Extract<Stage6ToolOperation, { readonly tool: 'tap-to-grade' }>,
  sourceBuffers: Readonly<Record<DocumentId, ArrayBuffer>>,
  onProgress: ProgressCallback,
): Promise<readonly OutputArtifact[]> {
  if (op.marks.length === 0 && (op.rubricRows?.length ?? 0) === 0) {
    throw new PdfToolboxDomainError('EMPTY_PAGE_SELECTION', 'Add at least one grading mark or rubric score before saving.');
  }

  onProgress(15, 'applying-grade-marks');
  const doc = await PDFDocument.load(getBytes(sourceBuffers, op.documentId), { updateMetadata: false });
  const { regular, bold, hasUnicode } = await resolveTeacherFonts(doc, op.arabicFontBytes);
  const fmt = (t: string): string => (hasUnicode ? prepareArabicPdfText(t) : sanitizeForWinAnsi(t));
  const pages = doc.getPages();

  let totalEarned = 0;
  let totalMax = 0;
  let tickCount = 0;
  let crossCount = 0;

  for (let i = 0; i < op.marks.length; i += 1) {
    const mark = op.marks[i];
    if (mark === undefined) continue;
    const page = pages[Math.max(0, Math.min(pages.length - 1, mark.pageNumber - 1))];
    if (page === undefined) continue;

    const geom = getVisualPageGeometry(page);
    const vx = Math.max(12, Math.min(geom.visualWidth - 12, mark.xRatio * geom.visualWidth));
    const vy = Math.max(12, Math.min(geom.visualHeight - 12, geom.visualHeight - mark.yRatio * geom.visualHeight));

    if (mark.kind === 'tick') {
      tickCount += 1;
      const green = rgb(0.05, 0.56, 0.32);
      const p1 = visualToPdfCoords(geom, vx, vy + 7);
      const p2 = visualToPdfCoords(geom, vx + 6, vy);
      const p3 = visualToPdfCoords(geom, vx + 17, vy + 15);
      page.drawLine({ start: { x: p1.x, y: p1.y }, end: { x: p2.x, y: p2.y }, thickness: 2.5, color: green });
      page.drawLine({ start: { x: p2.x, y: p2.y }, end: { x: p3.x, y: p3.y }, thickness: 2.5, color: green });
    } else if (mark.kind === 'cross') {
      crossCount += 1;
      const red = rgb(0.82, 0.14, 0.18);
      const a1 = visualToPdfCoords(geom, vx, vy);
      const a2 = visualToPdfCoords(geom, vx + 14, vy + 14);
      const b1 = visualToPdfCoords(geom, vx, vy + 14);
      const b2 = visualToPdfCoords(geom, vx + 14, vy);
      page.drawLine({ start: { x: a1.x, y: a1.y }, end: { x: a2.x, y: a2.y }, thickness: 2.5, color: red });
      page.drawLine({ start: { x: b1.x, y: b1.y }, end: { x: b2.x, y: b2.y }, thickness: 2.5, color: red });
    } else if (mark.kind === 'score') {
      const earned = mark.pointsEarned ?? 0;
      const maxPts = mark.pointsMax ?? 0;
      totalEarned += earned;
      totalMax += maxPts;
      const scoreText = mark.text.trim() || `${String(earned)}/${String(maxPts)}`;
      const pos = visualToPdfCoords(geom, vx, vy);
      drawBiDiText(page, fmt(scoreText), {
        x: pos.x,
        y: pos.y,
        rotate: pos.rotate,
        size: 14,
        font: bold,
        color: rgb(0.8, 0.1, 0.16),
      });
    } else {
      const comment = fmt(mark.text.trim());
      if (comment.length > 0) {
        const pos = visualToPdfCoords(geom, vx, vy);
        drawBiDiText(page, comment, {
          x: pos.x,
          y: pos.y,
          rotate: pos.rotate,
          size: 11,
          font: regular,
          color: rgb(0.08, 0.28, 0.62),
        });
      }
    }
    onProgress(15 + Math.round(((i + 1) / op.marks.length) * 70), 'stamping-grades');
  }

  const rubricRows = op.rubricRows ?? [];
  for (const rRow of rubricRows) {
    totalEarned += rRow.pointsEarned;
    totalMax += rRow.pointsMax;
  }

  const scoreFractionText = totalMax > 0 ? `${String(totalEarned)}/${String(totalMax)}` : `${String(tickCount)} ticks`;

  if (op.addSummaryPage || rubricRows.length > 0) {
    const summary = doc.addPage(PageSizes.A4);
    const { width, height } = summary.getSize();
    drawBiDiText(summary, fmt('Grading Summary & Rubric Report'), { x: 52, y: height - 76, size: 19, font: bold, color: rgb(0.08, 0.2, 0.42) });
    drawBiDiText(summary, fmt(`Student: ${op.studentLabel || '—'}   |   Date: ${getLocalIsoDate()}`), { x: 52, y: height - 104, size: 12, font: regular, color: rgb(0.3, 0.35, 0.44) });

    const scoreLine =
      totalMax > 0
        ? `Total Score: ${String(totalEarned)} / ${String(totalMax)} (${String(Math.round((totalEarned / totalMax) * 100))}%)`
        : `Correct Marks: ${String(tickCount)}   |   Incorrect Marks: ${String(crossCount)}`;

    summary.drawRectangle({ x: 52, y: height - 168, width: width - 104, height: 44, color: rgb(0.94, 0.97, 1), borderColor: rgb(0.2, 0.45, 0.78), borderWidth: 1 });
    drawBiDiText(summary, fmt(scoreLine), { x: 66, y: height - 150, size: 15, font: bold, color: rgb(0.05, 0.22, 0.46) });

    let y = height - 204;

    // Teacher 2: Stamp Rubric Table (criteria, selected level, earned/max points)
    if (rubricRows.length > 0) {
      const tableW = width - 104;
      summary.drawRectangle({ x: 52, y: y - 22, width: tableW, height: 24, color: rgb(0.9, 0.94, 0.99), borderColor: rgb(0.65, 0.72, 0.84), borderWidth: 0.7 });
      summary.drawText('Criterion', { x: 58, y: y - 14, size: 10, font: bold, color: rgb(0.08, 0.16, 0.3) });
      summary.drawText('Level', { x: 52 + tableW * 0.55, y: y - 14, size: 10, font: bold, color: rgb(0.08, 0.16, 0.3) });
      summary.drawText('Points', { x: 52 + tableW * 0.82, y: y - 14, size: 10, font: bold, color: rgb(0.08, 0.16, 0.3) });
      y -= 24;

      for (const rr of rubricRows) {
        if (y < 90) break;
        summary.drawRectangle({ x: 52, y: y - 22, width: tableW, height: 24, borderColor: rgb(0.8, 0.84, 0.9), borderWidth: 0.5 });
        drawBiDiText(summary, fmt(rr.criterion).slice(0, 42), { x: 58, y: y - 14, size: 10, font: regular, color: rgb(0.12, 0.16, 0.24) });
        drawBiDiText(summary, fmt(rr.selectedLevel).slice(0, 20), { x: 52 + tableW * 0.55, y: y - 14, size: 10, font: regular, color: rgb(0.12, 0.16, 0.24) });
        summary.drawText(`${String(rr.pointsEarned)} / ${String(rr.pointsMax)}`, { x: 52 + tableW * 0.82, y: y - 14, size: 10, font: bold, color: rgb(0.06, 0.25, 0.48) });
        y -= 24;
      }
      y -= 18;
    }

    for (const mark of op.marks) {
      if (y < 60) break;
      const line = fmt(`Page ${String(mark.pageNumber)} [${mark.kind.toUpperCase()}]: ${mark.text || (mark.pointsEarned !== undefined ? `${String(mark.pointsEarned)}/${String(mark.pointsMax ?? 0)}` : '—')}`);
      drawBiDiText(summary, line.slice(0, 88), { x: 52, y, size: 10.5, font: regular, color: rgb(0.15, 0.2, 0.28) });
      y -= 20;
    }
  }

  const saved = await savePdfClean(doc);
  const artifacts: OutputArtifact[] = [
    { fileName: op.outputFileName, mimeType: 'application/pdf', byteLength: saved.byteLength, buffer: toIndependentBuffer(saved) },
  ];

  // Teacher 1: Write student's total score back into class roster CSV matched by Student ID!
  if (op.rosterCsvText !== undefined && op.rosterCsvText.trim().length > 0 && op.studentIdForRoster !== undefined && op.studentIdForRoster.trim().length > 0) {
    const updatedCsv = mergeGradeIntoRosterCsv(
      op.rosterCsvText,
      op.studentIdForRoster,
      scoreFractionText,
      op.rosterColumnName ?? 'Grade',
    );
    const csvBytes = new TextEncoder().encode(`\uFEFF${updatedCsv}`);
    artifacts.push({
      fileName: sanitizeFileName('graded-class-roster', '.csv'),
      mimeType: 'text/csv',
      byteLength: csvBytes.byteLength,
      buffer: toIndependentBuffer(csvBytes),
    });
  }

  onProgress(100, 'done');
  return artifacts;
}

/**
 * Teacher 4: Bubble Answer Sheet Generator (10-100 questions, A-D/E bubbles + QR Student ID box)
 */
export async function executeBubbleAnswerSheet(
  op: Extract<Stage6ToolOperation, { readonly tool: 'bubble-answer-sheet' }>,
  onProgress: ProgressCallback,
): Promise<readonly OutputArtifact[]> {
  onProgress(15, 'drawing-bubble-sheet');
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const { bold: titleFont, hasUnicode } = await resolveTeacherFonts(doc, op.arabicFontBytes);

  const page = doc.addPage(PageSizes.A4);
  const { width, height } = page.getSize();
  const qCount = Math.max(10, Math.min(100, Math.floor(op.questionCount)));
  const choices = op.choicesPerQuestion === 5 ? ['A', 'B', 'C', 'D', 'E'] : ['A', 'B', 'C', 'D'];

  for (const [fx, fy] of [[20, 20], [width - 32, 20], [20, height - 32], [width - 32, height - 32]] as const) {
    page.drawRectangle({ x: fx, y: fy, width: 12, height: 12, color: rgb(0, 0, 0) });
  }

  const rawTitle = op.examTitle.trim() || 'OMR Bubble Answer Sheet';
  const hasArabicTitle = containsArabicScript(rawTitle);
  const qrReserve = op.qrPayload.trim().length > 0 ? 72 : 0;
  let drewCanvasTitle = false;
  if (!hasUnicode && hasArabicTitle) {
    drewCanvasTitle = await drawArabicCanvasFallback(doc, page, rawTitle, {
      align: 'right',
      anchorX: width - 48 - qrReserve,
      baselineY: height - 58,
      fontSizePt: 16,
      colorHex: '#0f244d',
      bold: true,
      maxWidthPt: width - 96 - qrReserve,
    });
  }
  if (!drewCanvasTitle) {
    const titleText = hasUnicode ? prepareArabicPdfText(rawTitle) : sanitizeForWinAnsi(rawTitle) || 'OMR Bubble Answer Sheet';
    const isArabicTitle = hasUnicode && hasArabicTitle;
    const titleW = measureBiDiTextWidth(titleText, titleFont, 16, isArabicTitle ? 'rtl' : 'ltr');
    drawBiDiText(page, titleText, { x: isArabicTitle ? Math.max(48, width - 48 - qrReserve - titleW) : 48, y: height - 58, size: 16, font: titleFont, color: rgb(0.06, 0.14, 0.3), baseDir: isArabicTitle ? 'rtl' : 'ltr' });
  }

  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  page.drawText('Name: ____________________________________   Student ID: ___________________', { x: 48, y: height - 82, size: 10, font, color: rgb(0.2, 0.24, 0.32) });
  page.drawText('Instructions: Fill bubbles completely with a dark pen or pencil. Do not fold.', { x: 48, y: height - 100, size: 8.5, font, color: rgb(0.4, 0.45, 0.52) });

  const qrTrimmed = op.qrPayload.trim();
  if (qrTrimmed.length > 0) {
    const qrByteLen = new TextEncoder().encode(qrTrimmed).byteLength;
    if (qrByteLen > 106) throw new PdfToolboxDomainError('UNKNOWN_PROCESSING_ERROR', `QR code text is ${String(qrByteLen)} UTF-8 bytes (max 106 bytes). Please shorten it.`);
    drawQrOnPage(page, qrTrimmed, width - 104, height - 104, 56);
  }

  const cols = qCount <= 25 ? 1 : qCount <= 50 ? 2 : qCount <= 75 ? 3 : 4;
  const rowsPerCol = Math.ceil(qCount / cols);
  const colW = (width - 96) / cols;
  const startY = height - 134;
  const rowStep = Math.min(24, Math.max(16, (startY - 48) / Math.max(1, rowsPerCol)));

  for (let q = 0; q < qCount; q += 1) {
    const c = Math.floor(q / rowsPerCol);
    const r = q % rowsPerCol;
    const baseX = 48 + c * colW;
    const y = startY - r * rowStep;

    page.drawText(`${String(q + 1).padStart(2, '0')}.`, {
      x: baseX,
      y: y - 3,
      size: 9,
      font: bold,
      color: rgb(0.12, 0.16, 0.24),
    });

    choices.forEach((letter, cIdx) => {
      const bx = baseX + 26 + cIdx * 20;
      page.drawCircle({ x: bx, y, size: 6.5, borderColor: rgb(0.15, 0.2, 0.3), borderWidth: 0.9 });
      page.drawText(letter, { x: bx - 2.6, y: y - 2.8, size: 7.5, font, color: rgb(0.35, 0.4, 0.48) });
    });
  }

  doc.setSubject(`OMR-TEMPLATE:v1;Q=${String(qCount)};C=${String(choices.length)};PAGE=A4`);
  doc.setKeywords(['OMR-TEMPLATE:v1', `Q:${String(qCount)}`, `C:${String(choices.length)}`]);
  const saved = await savePdfClean(doc);
  onProgress(100, 'done');
  return [{ fileName: op.outputFileName, mimeType: 'application/pdf', byteLength: saved.byteLength, buffer: toIndependentBuffer(saved) }];
}

/**
 * Teacher 6: Accessible Large-Print Handout (scales every page onto A3 or 150% large-print sheet)
 */
export async function executeAccessibleHandout(
  op: Extract<Stage6ToolOperation, { readonly tool: 'accessible-handout' }>,
  sourceBuffers: Readonly<Record<DocumentId, ArrayBuffer>>,
  onProgress: ProgressCallback,
): Promise<readonly OutputArtifact[]> {
  onProgress(10, 'preparing-large-print');
  const srcDoc = await PDFDocument.load(getBytes(sourceBuffers, op.documentId), { updateMetadata: false });
  const srcPages = srcDoc.getPages();
  if (srcPages.length === 0) throw new PdfToolboxDomainError('EMPTY_PAGE_SELECTION', 'Document has no pages.');

  for (const p of srcPages) {
    if (!p.node.has(PDFName.of('Contents'))) {
      p.drawRectangle({ x: 0, y: 0, width: 0, height: 0, opacity: 0 });
    }
  }

  const outDoc = await PDFDocument.create();
  outDoc.setTitle(`${srcDoc.getTitle() ?? 'Handout'} (Large Print)`);
  const embedded = await outDoc.embedPages(srcPages);

  for (let i = 0; i < embedded.length; i += 1) {
    const emb = embedded[i];
    if (emb === undefined) continue;

    if (op.mode === 'a3-large-print') {
      const isLandscape = emb.width > emb.height;
      const targetW = isLandscape ? PageSizes.A3[1] : PageSizes.A3[0];
      const targetH = isLandscape ? PageSizes.A3[0] : PageSizes.A3[1];
      const margin = 24;
      const scale = Math.min((targetW - margin * 2) / Math.max(1, emb.width), (targetH - margin * 2) / Math.max(1, emb.height));
      const drawW = emb.width * scale;
      const drawH = emb.height * scale;
      const outPage = outDoc.addPage([targetW, targetH]);
      outPage.drawPage(emb, { x: (targetW - drawW) / 2, y: (targetH - drawH) / 2, width: drawW, height: drawH });
    } else {
      const sheetW = PageSizes.A4[1]; const sheetH = PageSizes.A4[0]; const margin = 20;
      const scale = (sheetW - margin * 2) / Math.max(1, emb.width);
      const drawW = emb.width * scale; const drawH = emb.height * scale;
      const topSheet = outDoc.addPage([sheetW, sheetH]);
      topSheet.drawPage(emb, { x: (sheetW - drawW) / 2, y: sheetH - margin - drawH, width: drawW, height: drawH });
      const bottomSheet = outDoc.addPage([sheetW, sheetH]);
      bottomSheet.drawPage(emb, { x: (sheetW - drawW) / 2, y: margin, width: drawW, height: drawH });
    }
    onProgress(15 + Math.round(((i + 1) / embedded.length) * 80), 'scaling-large-print');
  }

  const saved = await savePdfClean(outDoc);
  onProgress(100, 'done');
  return [{ fileName: op.outputFileName, mimeType: 'application/pdf', byteLength: saved.byteLength, buffer: toIndependentBuffer(saved) }];
}

/**
 * Teacher 7: Redact by Search (finds text/regex matches via PDF.js coordinates & permanently blacks them out via MuPDF True Redaction!)
 */

/**
 * Bug 10: Scans a PDF locally and returns a reviewable preview of every search-redaction
 * match (page number, matched snippet, and box) BEFORE burning pixels into flat images.
 */
function hiddenMatchToPreview(match: HiddenTextMatch): SearchMatchPreview {
  return { pageNumber: match.pageIndex + 1, matchedText: match.text, term: match.term, box: match.box, hiddenIn: match.kind };
}

export async function previewRedactBySearchMatches(
  buffer: ArrayBuffer,
  patternsText: string,
  caseSensitive: boolean,
): Promise<{
  readonly previews: readonly SearchMatchPreview[];
  readonly totalPages: number;
  readonly pagesWithTextLayer: number;
}> {
  const rawTerms = patternsText
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
  if (rawTerms.length === 0) return { previews: [], totalPages: 0, pagesWithTextLayer: 0 };

  const pdfJsDoc = await openLocalPdfJsDocument(new Uint8Array(buffer));
  const textSource = createRobustTextSource(buffer);
  const previews: SearchMatchPreview[] = [];
  let pagesWithTextLayer = 0;

  try {
    for (let i = 0; i < pdfJsDoc.numPages; i += 1) {
      const page = await pdfJsDoc.getPage(i + 1);
      try {
        const vp = page.getViewport({ scale: 1 });
        const tc = await page.getTextContent();
        if (tc.items.some((it) => (it.str ?? '').trim().length > 0)) pagesWithTextLayer += 1;
        const found = await findRedactionMatchesWithFallback(tc.items, vp, i, rawTerms, caseSensitive, textSource);
        previews.push(...found.previews);
      } finally {
        page.cleanup();
      }
    }
    // Same order as the redaction itself, because matches are unticked by their number.
    const hidden = findHiddenTextMatches(await PDFDocument.load(buffer, { updateMetadata: false }), rawTerms, caseSensitive);
    previews.push(...hidden.map(hiddenMatchToPreview));
    return { previews, totalPages: pdfJsDoc.numPages, pagesWithTextLayer };
  } finally {
    textSource.close();
    await pdfJsDoc.destroy();
  }
}

export async function executeRedactBySearch(
  op: Extract<Stage6ToolOperation, { readonly tool: 'redact-by-search' }>,
  sourceBuffers: Readonly<Record<DocumentId, ArrayBuffer>>,
  onProgress: ProgressCallback,
): Promise<{
  readonly artifacts: readonly OutputArtifact[];
  readonly matchCount: number;
  readonly extractedText: string;
  readonly redactionReport: {
    readonly status: 'verified' | 'partial';
    readonly totalMatchedRegions: number;
    readonly missedTerms: readonly string[];
    readonly termStats: readonly RedactionTermStat[];
    readonly pixelCoverageVerified: boolean;
    readonly damagedTextLayerDetected: boolean;
    readonly warningNote?: string;
  };
  readonly redactionPages: RedactionPages;
}> {
  const rawTerms = op.patternsText
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
  if (rawTerms.length === 0) {
    throw new PdfToolboxDomainError('EMPTY_PAGE_SELECTION', 'Enter at least one word or regex pattern to redact.');
  }

  onProgress(10, 'searching-text-coordinates');
  const bytes = getBytes(sourceBuffers, op.documentId);
  const pdfJsDoc = await openLocalPdfJsDocument(bytes);
  const textSource = createRobustTextSource(bytes);
  const boxes: RedactionBox[] = [];
  const allPreviews: SearchMatchPreview[] = [];
  const termCounts = new Map<string, number>(rawTerms.map((t) => [t, 0]));
  const termPages = new Map<string, Set<number>>(rawTerms.map((t) => [t, new Set<number>()]));
  let damagedTextLayerDetected = false;
  const pagesWithoutText: number[] = [];

  try {
    for (let i = 0; i < pdfJsDoc.numPages; i += 1) {
      const page = await pdfJsDoc.getPage(i + 1);
      try {
        const vp = page.getViewport({ scale: 1 });
        const tc = await page.getTextContent();
        if (!tc.items.some((it) => (it.str ?? '').trim().length > 0)) pagesWithoutText.push(i + 1);
        if (assessTextLayerHealth(tc.items).isDamagedArabicLayer) {
          damagedTextLayerDetected = true;
        }
        const found = await findRedactionMatchesWithFallback(tc.items, vp, i, rawTerms, op.caseSensitive, textSource);
        boxes.push(...found.boxes);
        allPreviews.push(...found.previews);
        for (const t of rawTerms) {
          const cnt = found.termHitsOnPage[t] ?? 0;
          if (cnt > 0) {
            termCounts.set(t, (termCounts.get(t) ?? 0) + cnt);
            termPages.get(t)?.add(i + 1);
          }
        }
      } finally {
        page.cleanup();
      }
      onProgress(10 + Math.round(((i + 1) / Math.max(1, pdfJsDoc.numPages)) * 30), 'locating-matches');
    }
  } finally {
    textSource.close();
    await pdfJsDoc.destroy();
  }

  // Comments, form fields and link addresses are not page text, but they hold names too.
  const pageTextMatchCount = boxes.length;
  const hiddenMatches = findHiddenTextMatches(await PDFDocument.load(bytes, { updateMetadata: false }), rawTerms, op.caseSensitive);
  for (const match of hiddenMatches) {
    boxes.push(match.box);
    allPreviews.push(hiddenMatchToPreview(match));
    termCounts.set(match.term, (termCounts.get(match.term) ?? 0) + 1);
    termPages.get(match.term)?.add(match.pageIndex + 1);
  }

  const termStats: RedactionTermStat[] = rawTerms.map((term) => ({
    term,
    matchCount: termCounts.get(term) ?? 0,
    pages: Array.from(termPages.get(term) ?? []).sort((a, b) => a - b),
  }));
  const missedTerms = termStats.filter((s) => s.matchCount === 0).map((s) => s.term);

  const excludedSet = new Set(op.excludedMatchIndices ?? []);
  const selectedMatches = boxes.filter((_, idx) => !excludedSet.has(idx));
  const selectedHidden = hiddenMatches.filter((_, idx) => !excludedSet.has(pageTextMatchCount + idx));
  // Text painted on the page gets a black box; a comment or a link address is taken out instead.
  const selectedBoxes = [
    ...boxes.slice(0, pageTextMatchCount).filter((_, idx) => !excludedSet.has(idx)),
    ...selectedHidden.filter((m) => m.visible).map((m) => m.box),
  ];
  const annotationsToRemove = new Map<number, Set<number>>();
  for (const m of selectedHidden) {
    if (m.visible) continue;
    annotationsToRemove.set(m.pageIndex, (annotationsToRemove.get(m.pageIndex) ?? new Set<number>()).add(m.annotIndex));
  }
  const selectedPreviews = allPreviews.filter((_, idx) => !excludedSet.has(idx));

  if (selectedMatches.length === 0) {
    throw new PdfToolboxDomainError(
      'EMPTY_PAGE_SELECTION',
      damagedTextLayerDetected
        ? '0 matches found — this PDF has a fragmented Arabic text layer. Run Offline OCR first, then re-run Redact by Search.'
        : '0 matches found for your search term(s). Check spelling or run Offline OCR first if this PDF is scanned.',
    );
  }

  const { artifacts, pages: redactedPages } = await redactWithReport(
    {
      tool: 'true-redaction',
      documentId: op.documentId,
      boxes: selectedBoxes,
      dpi: op.dpi,
      keepText: op.keepText === true,
      outputFileName: op.outputFileName,
    },
    sourceBuffers,
    (pct, stage) => { onProgress(40 + Math.round(pct * 0.42), stage); },
    annotationsToRemove,
  );

  onProgress(85, 'verifying-redaction');
  let pixelCoverageVerified = false;
  const redactedBuf = artifacts[0]?.buffer;
  if (redactedBuf !== undefined) {
    if (excludedSet.size === 0) {
      const verifyDoc = await openLocalPdfJsDocument(new Uint8Array(redactedBuf));
      try {
        for (let i = 0; i < verifyDoc.numPages; i += 1) {
          const vPage = await verifyDoc.getPage(i + 1);
          try {
            const tc = await vPage.getTextContent();
            if (pageMatchesAnyNormalizedPattern(tc.items, rawTerms, op.caseSensitive)) {
              throw new PdfToolboxDomainError(
                'UNKNOWN_PROCESSING_ERROR',
                `Redaction verification failed: matched text still present on page ${String(i + 1)}. Output aborted for safety.`,
              );
            }
          } finally {
            vPage.cleanup();
          }
        }
      } finally {
        await verifyDoc.destroy();
      }
      const leftBehind = findHiddenTextMatches(await PDFDocument.load(redactedBuf, { updateMetadata: false }), rawTerms, op.caseSensitive)[0];
      if (leftBehind !== undefined) {
        throw new PdfToolboxDomainError(
          'UNKNOWN_PROCESSING_ERROR',
          `Redaction verification failed: matched text still present in a ${leftBehind.kind} on page ${String(leftBehind.pageIndex + 1)}. Output aborted for safety.`,
        );
      }
    }

    try {
      const verifySession = await openMuPdfRasterSession(new Uint8Array(redactedBuf));
      try {
        let allBoxesCovered = true;
        const boxesByPage = new Map<number, RedactionBox[]>();
        for (const b of selectedBoxes) {
          const list = boxesByPage.get(b.pageIndex) ?? [];
          list.push(b);
          boxesByPage.set(b.pageIndex, list);
        }
        for (const [pageIdx0, pageBoxes] of boxesByPage.entries()) {
          if (pageIdx0 < 0 || pageIdx0 >= verifySession.numPages) continue;
          const rendered = verifySession.renderPageRgba(pageIdx0, 1);
          for (const b of pageBoxes) {
            const x0 = Math.max(0, Math.floor(b.xRatio * rendered.width) + 1);
            const y0 = Math.max(0, Math.floor(b.yRatio * rendered.height) + 1);
            const x1 = Math.min(rendered.width, Math.ceil((b.xRatio + b.widthRatio) * rendered.width) - 1);
            const y1 = Math.min(rendered.height, Math.ceil((b.yRatio + b.heightRatio) * rendered.height) - 1);
            let totalSamples = 0;
            let darkSamples = 0;
            for (let py = y0; py < y1; py += 2) {
              for (let px = x0; px < x1; px += 2) {
                const off = (py * rendered.width + px) * 4;
                const lum =
                  0.299 * (rendered.rgba[off] ?? 255) +
                  0.587 * (rendered.rgba[off + 1] ?? 255) +
                  0.114 * (rendered.rgba[off + 2] ?? 255);
                totalSamples += 1;
                if (lum < 40) darkSamples += 1;
              }
            }
            if (totalSamples > 0 && darkSamples / totalSamples < 0.85) {
              allBoxesCovered = false;
            }
          }
        }
        pixelCoverageVerified = allBoxesCovered;
      } finally {
        verifySession.destroy();
      }
    } catch {
      pixelCoverageVerified = false;
    }
  }

  const isPartial = missedTerms.length > 0 || excludedSet.size > 0 || !pixelCoverageVerified || pagesWithoutText.length > 0;
  const warningParts: string[] = [];
  if (missedTerms.length > 0) {
    warningParts.push(`Missed term(s) with 0 matches: ${missedTerms.join(', ')}. Review pages carefully before sharing.`);
  }
  if (damagedTextLayerDetected) {
    warningParts.push('Fragmented Arabic text layer detected — run Offline OCR first if any word was missed.');
  }
  if (pagesWithoutText.length > 0) {
    warningParts.push(`Page(s) ${pagesWithoutText.slice(0, 12).join(', ')} are pictures with no text to search. Run Offline OCR first, or black out names there by hand.`);
  }
  const warningNote = warningParts.length > 0 ? warningParts.join(' ') : undefined;

  const statusHeading = isPartial
    ? `# Search Redaction Summary — PARTLY DONE (${String(selectedMatches.length)} region(s) redacted · ${String(missedTerms.length)} term(s) had 0 matches)`
    : `# Search Redaction Summary (${String(selectedMatches.length)} matched region(s) permanently redacted & pixel-verified)`;

  const previewLines = [
    statusHeading,
    ...(warningNote !== undefined ? [`> ⚠ ${warningNote}`] : []),
    '',
    '## Term Breakdown',
    ...termStats.map((st) =>
      st.matchCount === 0
        ? `- ❌ \`${st.term}\` — **0 found**`
        : `- ✓ \`${st.term}\` — **${String(st.matchCount)} match(es)** (p. ${st.pages.join(', ')})`,
    ),
    '',
    '## Redacted Regions',
    ...selectedPreviews.slice(0, 40).map(
      (pv, idx) => `- #${String(idx + 1)} **Page ${String(pv.pageNumber)}${pv.hiddenIn !== undefined ? ` (${pv.hiddenIn})` : ''}:** \`${pv.matchedText}\``,
    ),
  ];

  onProgress(100, 'done');
  return {
    artifacts,
    matchCount: selectedMatches.length,
    extractedText: previewLines.join('\n'),
    redactionReport: {
      status: isPartial ? 'partial' : 'verified',
      totalMatchedRegions: selectedMatches.length,
      missedTerms,
      termStats,
      pixelCoverageVerified,
      damagedTextLayerDetected,
      ...(warningNote !== undefined ? { warningNote } : {}),
    },
    redactionPages: redactedPages,
  };
}

/**
 * Teacher 8: Per-Page QR Codes (stamps line N onto page N of a handout)
 */
export async function executePerPageQr(
  op: Extract<Stage6ToolOperation, { readonly tool: 'per-page-qr' }>,
  sourceBuffers: Readonly<Record<DocumentId, ArrayBuffer>>,
  onProgress: ProgressCallback,
): Promise<readonly OutputArtifact[]> {
  const lines = op.linksText.replace(/\r\n/g, '\n').split('\n').map((l) => l.trim());
  if (lines.every((l) => l.length === 0)) {
    throw new PdfToolboxDomainError('EMPTY_PAGE_SELECTION', 'Enter at least one link or QR text (one per line).');
  }

  onProgress(15, 'stamping-per-page-qrs');
  const doc = await PDFDocument.load(getBytes(sourceBuffers, op.documentId), { updateMetadata: false });
  const pages = doc.getPages();
  const qrSizePt = Math.max(48, Math.min(180, op.sizeMm * MM_TO_PT));
  const margin = 24;

  for (let i = 0; i < pages.length; i += 1) {
    const payload = lines[i] ?? '';
    const page = pages[i];
    if (page === undefined || payload.length === 0) continue;
    const geom = getVisualPageGeometry(page);
    const vx0 = op.placement === 'top-left' || op.placement === 'bottom-left' ? margin : geom.visualWidth - qrSizePt - margin;
    const vy0 = op.placement === 'bottom-left' || op.placement === 'bottom-right' ? margin : geom.visualHeight - qrSizePt - margin;
    drawQrOnPage(page, payload, vx0, vy0, qrSizePt);
    onProgress(15 + Math.round(((i + 1) / Math.max(1, pages.length)) * 80), 'stamping-per-page-qrs');
  }

  const saved = await savePdfClean(doc);
  onProgress(100, 'done');
  return [{ fileName: op.outputFileName, mimeType: 'application/pdf', byteLength: saved.byteLength, buffer: toIndependentBuffer(saved) }];
}

/**
 * Teacher 9: Sign-In / Attendance Sheet Generator (CSV/lines -> clean multi-page table with Signature column)
 */
export async function executeSignInSheetGenerator(
  op: Extract<Stage6ToolOperation, { readonly tool: 'signin-sheet-generator' }>,
  onProgress: ProgressCallback,
): Promise<readonly OutputArtifact[]> {
  const roster = parseClassRosterText(op.rosterText);
  if (roster.length === 0) {
    throw new PdfToolboxDomainError('EMPTY_PAGE_SELECTION', 'Paste at least one student name to generate a sign-in sheet.');
  }
  const hasArabicRoster =
    containsArabicScript(op.title) ||
    roster.some((r) => containsArabicScript(r.name));
  if (hasArabicRoster && (op.arabicFontBytes === undefined || op.arabicFontBytes.byteLength === 0)) {
    throw new PdfToolboxDomainError(
      'ARABIC_FONT_REQUIRED',
      'Arabic student names or titles detected. Attach an Arabic TTF/OTF font so Arabic names do not disappear.',
    );
  }

  onProgress(15, 'generating-attendance-table');
  const doc = await PDFDocument.create();
  const { regular, bold, hasUnicode } = await resolveTeacherFonts(doc, op.arabicFontBytes);
  const fmt = (t: string): string => (hasUnicode ? prepareArabicPdfText(t) : sanitizeForWinAnsi(t));
  const isRtl = op.direction === 'rtl' && hasUnicode;

  const rowsPerPage = SIGNIN_SHEET_LAYOUT.defaultRowsPerPage;
  const totalPages = Math.ceil(roster.length / rowsPerPage);

  for (let p = 0; p < totalPages; p += 1) {
    const page = doc.addPage(PageSizes.A4);
    const { width, height } = page.getSize();
    const margin = SIGNIN_SHEET_LAYOUT.marginPt;
    const tableW = width - margin * 2;

    const titleStr = fmt(op.title.trim() || (isRtl ? 'كشف الحضور والتوقيع' : 'Class Attendance Sign-In Sheet'));
    const dateStr = fmt(`${isRtl ? 'التاريخ:' : 'Date:'} ${op.dateText || getLocalIsoDate()}   (${String(p + 1)}/${String(totalPages)})`);

    const sheetDir: 'rtl' | 'ltr' = isRtl ? 'rtl' : 'ltr';
    const titleW = measureBiDiTextWidth(titleStr, bold, 16, sheetDir);
    const dateW = measureBiDiTextWidth(dateStr, regular, 10.5, sheetDir);
    drawBiDiText(page, titleStr, { x: isRtl ? Math.max(margin, width - margin - titleW) : margin, y: height - 56, size: 16, font: bold, color: rgb(0.06, 0.18, 0.38), baseDir: sheetDir });
    drawBiDiText(page, dateStr, { x: isRtl ? Math.max(margin, width - margin - dateW) : margin, y: height - 76, size: 10.5, font: regular, color: rgb(0.35, 0.4, 0.48), baseDir: sheetDir });

    const { numColWidthPt, idColWidthPt, sigColWidthPt, headerYBaselineFromTopPt, rowHeightPt } = SIGNIN_SHEET_LAYOUT;
    const nameColW = tableW - numColWidthPt - idColWidthPt - sigColWidthPt;
    const colWidths = isRtl ? ([sigColWidthPt, nameColW, idColWidthPt, numColWidthPt] as const) : ([numColWidthPt, idColWidthPt, nameColW, sigColWidthPt] as const);
    const headers = isRtl ? (['التوقيع', 'اسم الطالب', 'الرقم الجامعي', 'م'] as const) : (['#', 'Student ID', 'Student Name', 'Signature'] as const);
    let y = height - headerYBaselineFromTopPt;
    const rowH = rowHeightPt;
    page.drawRectangle({ x: margin, y: y - rowH + 6, width: tableW, height: rowH, color: rgb(0.9, 0.94, 0.99), borderColor: rgb(0.65, 0.72, 0.84), borderWidth: 0.8 });
    let cx = margin;
    headers.forEach((h, idx) => {
      const cw = colWidths[idx] ?? 80;
      const hTxt = fmt(h);
      const hw = measureBiDiTextWidth(hTxt, bold, 10, sheetDir);
      drawBiDiText(page, hTxt, { x: isRtl ? Math.max(cx + 4, cx + cw - 6 - hw) : cx + 6, y: y - 12, size: 10, font: bold, color: rgb(0.08, 0.16, 0.3), baseDir: sheetDir });
      cx += cw;
    });
    y -= rowH;

    const slice = roster.slice(p * rowsPerPage, (p + 1) * rowsPerPage);
    slice.forEach((student, rowIdx) => {
      const globalNum = p * rowsPerPage + rowIdx + 1;
      page.drawRectangle({ x: margin, y: y - rowH + 6, width: tableW, height: rowH, borderColor: rgb(0.8, 0.84, 0.9), borderWidth: 0.5 });
      const vals = isRtl ? (['', student.name, student.id, String(globalNum)] as const) : ([String(globalNum), student.id, student.name, ''] as const);
      let rx = margin;
      vals.forEach((val, idx) => {
        const cw = colWidths[idx] ?? 80;
        if (val.length > 0) {
          const vTxt = fmt(val).slice(0, 36);
          const vw = measureBiDiTextWidth(vTxt, regular, 10, sheetDir);
          drawBiDiText(page, vTxt, { x: isRtl ? Math.max(rx + 4, rx + cw - 6 - vw) : rx + 6, y: y - 12, size: 10, font: regular, color: rgb(0.12, 0.16, 0.24), baseDir: sheetDir });
        }
        if (idx > 0) page.drawLine({ start: { x: rx, y: y + 6 }, end: { x: rx, y: y - rowH + 6 }, thickness: 0.4, color: rgb(0.8, 0.84, 0.9) });
        rx += cw;
      });
      y -= rowH;
    });

    onProgress(15 + Math.round(((p + 1) / totalPages) * 80), 'drawing-attendance-pages');
  }

  const saved = await savePdfClean(doc);
  onProgress(100, 'done');
  return [{ fileName: op.outputFileName, mimeType: 'application/pdf', byteLength: saved.byteLength, buffer: toIndependentBuffer(saved) }];
}

/**
 * Teacher 10: Split Scanned Submissions Stack (splits one big scan into one PDF per student at blank separator sheets -> ZIP)
 */
export async function executeSplitSubmissions(
  op: Extract<Stage6ToolOperation, { readonly tool: 'split-submissions' }>,
  sourceBuffers: Readonly<Record<DocumentId, ArrayBuffer>>,
  onProgress: ProgressCallback,
): Promise<readonly OutputArtifact[]> {
  onProgress(10, 'detecting-separator-sheets');
  const bytes = getBytes(sourceBuffers, op.documentId);
  const srcDoc = await PDFDocument.load(bytes, { updateMetadata: false });
  const session = await openMuPdfRasterSession(bytes);

  const groups: number[][] = [];
  let currentGroup: number[] = [];

  try {
    const total = session.numPages;
    for (let i = 0; i < total; i += 1) {
      const rendered = session.renderPageRgba(i, 0.4);
      const data = rendered.rgba;
      const hist = new Uint32Array(256);
      for (let p = 0; p < data.length; p += 4) {
        const lum = Math.round(0.299 * (data[p] ?? 255) + 0.587 * (data[p + 1] ?? 255) + 0.114 * (data[p + 2] ?? 255));
        hist[lum] = (hist[lum] ?? 0) + 1;
      }
      let bgLum = 255;
      let maxCount = 0;
      for (let l = 180; l <= 255; l += 1) {
        const c = hist[l] ?? 0;
        if (c > maxCount) { maxCount = c; bgLum = l; }
      }
      let inkPixels = 0;
      const inkCutoff = Math.max(0, bgLum - 32);
      for (let p = 0; p < data.length; p += 4) {
        const lum = 0.299 * (data[p] ?? 255) + 0.587 * (data[p + 1] ?? 255) + 0.114 * (data[p + 2] ?? 255);
        if (lum < inkCutoff) inkPixels += 1;
      }
      const isSeparatorBlank = inkPixels < 25;

      if (isSeparatorBlank) {
        if (currentGroup.length > 0) {
          groups.push(currentGroup);
          currentGroup = [];
        }
        if (!op.dropSeparatorSheets) {
          currentGroup.push(i);
        }
      } else {
        currentGroup.push(i);
      }
      onProgress(10 + Math.round(((i + 1) / Math.max(1, total)) * 45), 'scanning-separators');
    }
    if (currentGroup.length > 0) groups.push(currentGroup);
  } finally {
    session.destroy();
  }

  if (groups.length === 0) {
    throw new PdfToolboxDomainError('EMPTY_PAGE_SELECTION', 'No non-blank student submissions found in this stack.');
  }

  const zipInput: Zippable = {};
  for (let g = 0; g < groups.length; g += 1) {
    const indices = groups[g];
    if (indices === undefined || indices.length === 0) continue;
    const subDoc = await PDFDocument.create();
    const copied = await copyPagesClean(subDoc, srcDoc, indices);
    for (const p of copied) subDoc.addPage(p);
    const saved = await savePdfClean(subDoc);
    const numLabel = String(g + 1).padStart(3, '0');
    zipInput[sanitizeZipEntryName(`${op.outputBaseName}_student_${numLabel}.pdf`)] = [saved, { level: 0 }];
    onProgress(55 + Math.round(((g + 1) / groups.length) * 35), 'packaging-submissions');
  }

  onProgress(95, 'archiving-zip');
  const zipBytes = zipSync(zipInput);
  onProgress(100, 'done');
  return [
    {
      fileName: sanitizeFileName(`${op.outputBaseName}_submissions`, '.zip'),
      mimeType: 'application/zip',
      byteLength: zipBytes.byteLength,
      buffer: toIndependentBuffer(zipBytes),
    },
  ];
}

// Keep asDocumentId referenced for type consistency when needed
export { asDocumentId };
