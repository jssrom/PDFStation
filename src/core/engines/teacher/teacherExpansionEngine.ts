import fontkit from '@pdf-lib/fontkit';
import { zipSync, type Zippable } from 'fflate';
import { PDFDocument, PDFName, PageSizes, StandardFonts, rgb, type PDFFont } from 'pdf-lib';
import { PdfToolboxDomainError } from '../../errors';
import type { DocumentId, OutputArtifact } from '../../types';
import type { RedactionBox } from '../../types.campus';
import type { Stage6ToolOperation } from '../../types.teacher';
import { drawArabicCanvasFallback } from '../../utils/arabicCanvasFallback';
import { drawBiDiText, measureBiDiTextWidth } from '../../utils/bidiPdfDraw';
import { getVisualPageGeometry, visualToPdfCoords } from '../../utils/pageGeometry';
import {
  containsArabicScript,
  getLocalIsoDate,
  prepareArabicPdfText,
  sanitizeFileName,
  sanitizeForWinAnsi,
  sanitizeZipEntryName,
} from '../../utils/securityUtils';
import { escapeCsvCell } from '../campus/extractionEngine';
import { executeTrueRedaction } from '../campus/reviewPrivacyEngine';
import type { ProgressCallback } from '../structural/structuralEngine';
import { parseClassRosterText } from './teacherEngine';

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

async function resolveOptionalArabicFont(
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

/**
 * Teacher 1: Writes a student's graded total score into a new column of a class roster CSV, matched by Student ID.
 */
function parseCsvLineSimple(line: string): readonly string[] {
  const fields: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i] ?? '';
    if (inQuotes) {
      if (ch === '"') {
        if (line[i + 1] === '"') { cur += '"'; i += 1; }
        else inQuotes = false;
      } else cur += ch;
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      fields.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  fields.push(cur.trim());
  return fields;
}

/**
 * Critical 3: Preserves ALL existing columns and previously entered marks in a class roster CSV,
 * updates only the matched student's cell in `columnName`, and throws a clear error if the
 * Student ID is not found in the roster (never fabricating a fake row).
 */
export function mergeGradeIntoRosterCsv(
  rosterCsv: string,
  studentId: string,
  scoreText: string,
  columnName = 'Score',
): string {
  const rawLines = rosterCsv
    .replace(/\uFEFF/g, '')
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  if (rawLines.length === 0) {
    throw new PdfToolboxDomainError('EMPTY_PAGE_SELECTION', 'Class roster CSV is empty.');
  }

  const targetId = studentId.trim().toLowerCase();
  if (targetId.length === 0) {
    throw new PdfToolboxDomainError('EMPTY_PAGE_SELECTION', 'Enter a Student ID to match in the class roster.');
  }

  const colHeader = columnName.trim() || 'Score';
  const firstRow = parseCsvLineSimple(rawLines[0] ?? '');
  const hasHeader =
    firstRow.length >= 2 &&
    /^(?:name|student|student\s*name|الاسم)$/i.test(firstRow[0] ?? '') &&
    /^(?:id|student.?id|الرقم)/i.test(firstRow[1] ?? '');

  const headers = hasHeader ? [...firstRow] : ['Name', 'ID'];
  const dataLines = hasHeader ? rawLines.slice(1) : rawLines;

  let colIdx = headers.findIndex((h) => h.trim().toLowerCase() === colHeader.toLowerCase());
  if (colIdx === -1) {
    headers.push(colHeader);
    colIdx = headers.length - 1;
  }

  const outRows: string[] = [headers.map((h) => escapeCsvCell(h)).join(',')];
  let matchedAny = false;

  for (const line of dataLines) {
    const cells = [...parseCsvLineSimple(line)];
    while (cells.length < headers.length) cells.push('');
    const rowId = (cells[1] ?? '').trim().toLowerCase();
    if (rowId === targetId) {
      cells[colIdx] = scoreText;
      matchedAny = true;
    }
    outRows.push(cells.map((c) => escapeCsvCell(c)).join(','));
  }

  if (!matchedAny) {
    throw new PdfToolboxDomainError(
      'UNKNOWN_PROCESSING_ERROR',
      `Student ID "${studentId}" was not found in the class roster CSV. Check the ID and try again.`,
    );
  }

  return outRows.join('\n');
}

export { restoreNamesToAnonymousMarksCsv } from '../../utils/anonymousMarksCsv';

/**
 * Teacher 4: Anonymous Marking — masks the student name region on page 1 of every submission
 * with an opaque badge stamped with a blind code (e.g. ANON-001) and exports a ZIP + private mapping CSV.
 */

export interface RotatedPageNotice {
  readonly pageNumber: number; // 1-based
  readonly rotation: 90 | 180 | 270;
}

/**
 * Pure helper (F01): computes visual-upright redaction boxes for every page,
 * adding rotation-mapped edge bands whenever a page carries non-zero /Rotate metadata
 * so student headers authored at the unrotated top edge cannot survive sideways.
 */
export function buildAnonymousMaskBoxesForPages(
  pageRotationsDeg: readonly number[],
  maskTopRatio: number,
  maskHeightRatio: number,
  rotatedPageStrategy: 'require-review' | 'dual-edge' = 'require-review',
): { readonly boxes: readonly RedactionBox[]; readonly rotatedPages: readonly RotatedPageNotice[] } {
  const clampedTop = Math.max(0, Math.min(0.4, maskTopRatio));
  const clampedHeight = Math.max(0.04, Math.min(0.25, maskHeightRatio));
  const boxes: RedactionBox[] = [];
  const rotatedPages: RotatedPageNotice[] = [];

  for (let pIdx = 0; pIdx < pageRotationsDeg.length; pIdx += 1) {
    const raw = pageRotationsDeg[pIdx] ?? 0;
    const norm = ((raw % 360) + 360) % 360;
    const rot: 0 | 90 | 180 | 270 = norm === 90 ? 90 : norm === 180 ? 180 : norm === 270 ? 270 : 0;

    // Always mask the visual upright top band across the full page width
    boxes.push({
      pageIndex: pIdx,
      xRatio: 0,
      yRatio: clampedTop,
      widthRatio: 1,
      heightRatio: clampedHeight,
    });

    if (rot !== 0) {
      rotatedPages.push({ pageNumber: pIdx + 1, rotation: rot });
      if (rotatedPageStrategy === 'dual-edge') {
        if (rot === 90 || rot === 270) {
          // Guard both left and right visual edges against rotated headers
          boxes.push({
            pageIndex: pIdx,
            xRatio: clampedTop,
            yRatio: 0,
            widthRatio: Math.min(1, clampedHeight),
            heightRatio: 1,
          });
          boxes.push({
            pageIndex: pIdx,
            xRatio: Math.max(0, 1 - clampedTop - clampedHeight),
            yRatio: 0,
            widthRatio: Math.min(1, clampedHeight),
            heightRatio: 1,
          });
        } else {
          // 180 deg: unrotated top edge sits along the visual bottom edge
          boxes.push({
            pageIndex: pIdx,
            xRatio: 0,
            yRatio: Math.max(0, 1 - clampedTop - clampedHeight),
            widthRatio: 1,
            heightRatio: Math.min(1, clampedHeight),
          });
        }
      }
    }
  }

  return { boxes, rotatedPages };
}

export async function executeAnonymousMarking(
  op: Extract<Stage6ToolOperation, { readonly tool: 'anonymous-marking' }>,
  sourceBuffers: Readonly<Record<DocumentId, ArrayBuffer>>,
  onProgress: ProgressCallback,
  redactorOverride?: typeof executeTrueRedaction,
): Promise<readonly OutputArtifact[]> {
  if (op.documentIds.length === 0) {
    throw new PdfToolboxDomainError('EMPTY_PAGE_SELECTION', 'Load at least one student submission PDF for anonymous marking.');
  }

  const prefix = (op.codePrefix.trim() || 'ANON').replace(/[^A-Za-z0-9_-]/g, '');
  const zipInput: Zippable = {};
  const keyRows: string[] = ['Code,Original File,Date'];
  const dateStamp = getLocalIsoDate();

  for (let i = 0; i < op.documentIds.length; i += 1) {
    const docId = op.documentIds[i];
    if (docId === undefined) continue;
    const origName = op.fileNamesById[docId] ?? `submission_${String(i + 1)}.pdf`;
    const blindCode = `${prefix}-${String(i + 1).padStart(3, '0')}`;

    // F01 (P0) & F02 (P0): Detect mixed/rotated page orientations and fail closed on any redaction error!
    const clampedTop = Math.max(0, Math.min(0.4, op.maskTopRatio));
    const clampedHeight = Math.max(0.04, Math.min(0.25, op.maskHeightRatio));
    const probeDoc = await PDFDocument.load(getBytes(sourceBuffers, docId), { updateMetadata: false });
    const pageRotations = probeDoc.getPages().map((pg) => pg.getRotation().angle);
    const strategy = op.rotatedPageStrategy ?? 'require-review';
    const { boxes: allPageBoxes, rotatedPages } = buildAnonymousMaskBoxesForPages(
      pageRotations,
      clampedTop,
      clampedHeight,
      strategy,
    );

    if (rotatedPages.length > 0 && strategy === 'require-review') {
      const details = rotatedPages.map((rp) => `p.${String(rp.pageNumber)} (${String(rp.rotation)}°)`).join(', ');
      throw new PdfToolboxDomainError(
        'UNKNOWN_PROCESSING_ERROR',
        `Anonymous marking halted for "${origName}": rotated page(s) detected [${details}]. Switch rotated-page handling to "Mask top & rotated edges (dual-edge)" or normalize rotations first so student names cannot remain visible sideways.`,
      );
    }

    // Fail closed (F02): never fall back to original bytes if redaction throws or returns empty output.
    const runRedactor = redactorOverride ?? executeTrueRedaction;
    const redactedArtifacts = await runRedactor(
      {
        tool: 'true-redaction',
        documentId: docId,
        boxes: allPageBoxes,
        dpi: 150,
        outputFileName: `${blindCode}.pdf`,
      },
      sourceBuffers,
      () => {},
    );
    const firstBuf = redactedArtifacts[0]?.buffer;
    if (firstBuf === undefined || firstBuf.byteLength === 0) {
      throw new PdfToolboxDomainError(
        'UNKNOWN_PROCESSING_ERROR',
        `Redaction produced an empty output for "${origName}". Anonymous marking aborted to protect student identities.`,
      );
    }
    const workingBytes = new Uint8Array(firstBuf);

    const doc = await PDFDocument.load(workingBytes, { updateMetadata: false });
    const bold = await doc.embedFont(StandardFonts.HelveticaBold);
    doc.setTitle(blindCode);
    doc.setAuthor('');
    doc.setSubject('');
    doc.setKeywords([]);
    doc.setCreator('');
    doc.setProducer('');
    doc.catalog.delete(PDFName.of('Metadata'));

    const firstPage = doc.getPage(0);
    const geom = getVisualPageGeometry(firstPage);
    const maskH = Math.max(24, Math.min(geom.visualHeight * 0.25, clampedHeight * geom.visualHeight));
    const maskTopY = Math.max(0, Math.min(geom.visualHeight - maskH, clampedTop * geom.visualHeight));
    const vyBottom = geom.visualHeight - maskTopY - maskH;
    const maskX = 24;
    const maskW = Math.max(80, geom.visualWidth - 48);

    const rectPos = visualToPdfCoords(geom, maskX, vyBottom);
    firstPage.drawRectangle({
      x: rectPos.x,
      y: rectPos.y,
      width: maskW,
      height: maskH,
      rotate: rectPos.rotate,
      color: rgb(0.95, 0.96, 0.98),
      borderColor: rgb(0.15, 0.25, 0.42),
      borderWidth: 1.2,
    });

    const badgeText = `ANONYMOUS CODE: ${blindCode}`;
    const textPos = visualToPdfCoords(geom, maskX + 12, vyBottom + (maskH - 12) / 2);
    firstPage.drawText(badgeText, {
      x: textPos.x,
      y: textPos.y,
      rotate: textPos.rotate,
      size: 12,
      font: bold,
      color: rgb(0.08, 0.2, 0.42),
    });

    const saved = await doc.save({ useObjectStreams: true });
    zipInput[sanitizeZipEntryName(`${blindCode}.pdf`)] = [saved, { level: 0 }];
    keyRows.push([escapeCsvCell(blindCode), escapeCsvCell(origName), dateStamp].join(','));
    onProgress(10 + Math.round(((i + 1) / op.documentIds.length) * 80), 'anonymizing-submissions');
  }

  onProgress(95, 'archiving-anonymous-zip');
  const zipBytes = zipSync(zipInput);
  const keyBytes = new TextEncoder().encode(`\uFEFF${keyRows.join('\n')}`);
  onProgress(100, 'done');

  // Critical 2: Ship the private key CSV as a SEPARATE artifact — NEVER inside the ZIP sent to markers!
  return [
    {
      fileName: sanitizeFileName(op.outputZipName, '.zip'),
      mimeType: 'application/zip',
      byteLength: zipBytes.byteLength,
      buffer: toIndependentBuffer(zipBytes),
    },
    {
      fileName: 'anonymous_key_KEEP_PRIVATE.csv',
      mimeType: 'text/csv',
      byteLength: keyBytes.byteLength,
      buffer: toIndependentBuffer(keyBytes),
    },
  ];
}

/**
 * Teacher 5: Practice Paper Generator — Arabic handwriting lines with dotted guide rows,
 * squared 5 mm maths paper, and 1 mm / 5 mm / 10 mm engineering graph paper in A4 & A3!
 */
export async function executePracticePaper(
  op: Extract<Stage6ToolOperation, { readonly tool: 'practice-paper' }>,
  onProgress: ProgressCallback,
): Promise<readonly OutputArtifact[]> {
  onProgress(10, 'generating-practice-paper');
  const doc = await PDFDocument.create();
  const { regular, bold, hasUnicode } = await resolveOptionalArabicFont(doc, op.arabicFontBytes);
  const fmt = (t: string): string => (hasUnicode ? prepareArabicPdfText(t) : sanitizeForWinAnsi(t));
  const dims: readonly [number, number] = op.paperSize === 'A3' ? PageSizes.A3 : PageSizes.A4;
  const pageCount = Math.max(1, Math.min(20, Math.floor(op.pageCount)));
  const margin = 14 * MM_TO_PT;

  for (let p = 0; p < pageCount; p += 1) {
    const page = doc.addPage([dims[0], dims[1]]);
    const { width, height } = page.getSize();
    const topContentY = height - margin - 26;

    const rawHeader =
      op.title.trim() ||
      (op.kind === 'arabic-handwriting'
        ? hasUnicode
          ? 'ورقة تدريب الخط العربي'
          : 'Arabic Handwriting Practice Sheet'
        : op.kind === 'squared-math'
          ? 'Squared Mathematics Paper (5 mm)'
          : 'Millimeter Graph Paper (1 mm / 5 mm / 10 mm)');

    const hasArabicHeader = containsArabicScript(rawHeader);
    let drewCanvasHeader = false;
    if (!hasUnicode && hasArabicHeader) {
      drewCanvasHeader = await drawArabicCanvasFallback(doc, page, rawHeader, {
        align: 'right',
        anchorX: width - margin,
        baselineY: height - margin - 8,
        fontSizePt: 13,
        colorHex: '#1f335c',
        bold: true,
        maxWidthPt: width - margin * 2,
      });
    }
    if (!drewCanvasHeader) {
      const safeHeader = fmt(rawHeader);
      if (safeHeader.trim().length > 0) {
        const isArTitle = hasUnicode && hasArabicHeader;
        const hw = measureBiDiTextWidth(safeHeader, bold, 13, isArTitle ? 'rtl' : 'ltr');
        drawBiDiText(page, safeHeader, {
          x: isArTitle ? Math.max(margin, width - margin - hw) : margin,
          y: height - margin - 8,
          size: 13,
          font: bold,
          color: rgb(0.12, 0.2, 0.36),
          baseDir: isArTitle ? 'rtl' : 'ltr',
        });
      }
    }

    if (op.kind === 'arabic-handwriting') {
      // 4-line Arabic calligraphy band: ascender (dashed), mid-line (dashed), solid baseline, descender (light)
      const bandStep = 18 * MM_TO_PT;
      const ascOffset = 7.5 * MM_TO_PT;
      const midOffset = 3.5 * MM_TO_PT;
      const descOffset = 4 * MM_TO_PT;

      const sampleLetters = ['أ', 'ب', 'ت', 'ث', 'ج', 'ح', 'د', 'ر', 'س', 'ص', 'ع', 'ف', 'ق', 'ك', 'ل', 'م', 'ن', 'هـ', 'و', 'ي'];
      let rowIdx = 0;

      for (let baseY = topContentY - ascOffset; baseY > margin + descOffset; baseY -= bandStep) {
        // Ascender guide (dashed light blue)
        page.drawLine({ start: { x: margin, y: baseY + ascOffset }, end: { x: width - margin, y: baseY + ascOffset }, thickness: 0.45, color: rgb(0.68, 0.78, 0.92), dashArray: [4, 3] });
        // Mid-height guide (dashed teal)
        page.drawLine({ start: { x: margin, y: baseY + midOffset }, end: { x: width - margin, y: baseY + midOffset }, thickness: 0.45, color: rgb(0.62, 0.84, 0.8), dashArray: [2, 3] });
        // Main solid baseline (dark navy)
        page.drawLine({ start: { x: margin, y: baseY }, end: { x: width - margin, y: baseY }, thickness: 1.0, color: rgb(0.24, 0.35, 0.56) });
        // Descender guide
        page.drawLine({ start: { x: margin, y: baseY - descOffset }, end: { x: width - margin, y: baseY - descOffset }, thickness: 0.4, color: rgb(0.82, 0.86, 0.92) });

        // Light traceable letter guides along each row when an Arabic font is loaded (or dotted ovals as tracing anchors!)
        if (hasUnicode) {
          const letter = sampleLetters[rowIdx % sampleLetters.length] ?? 'ب';
          for (let gx = width - margin - 26; gx > margin + 20; gx -= 44) {
            drawBiDiText(page, letter, {
              x: gx,
              y: baseY + 2,
              size: 16,
              font: regular,
              color: rgb(0.78, 0.82, 0.88),
              baseDir: 'rtl',
            });
          }
        } else {
          const letter = sampleLetters[rowIdx % sampleLetters.length] ?? 'ب';
          let usedCanvasLetters = false;
          for (let gx = width - margin - 14; gx > margin + 24; gx -= 44) {
            const drew = await drawArabicCanvasFallback(doc, page, letter, {
              align: 'right',
              anchorX: gx,
              baselineY: baseY + 2,
              fontSizePt: 16,
              colorHex: '#c7d1e0',
            });
            if (drew) {
              usedCanvasLetters = true;
            } else {
              break;
            }
          }
          if (!usedCanvasLetters) {
            for (let gx = width - margin - 26; gx > margin + 20; gx -= 40) {
              page.drawCircle({ x: gx, y: baseY + 4, size: 3.5, borderColor: rgb(0.76, 0.82, 0.9), borderWidth: 0.5, borderDashArray: [1.5, 1.5] });
            }
          }
        }
        rowIdx += 1;
      }
    } else if (op.kind === 'squared-math') {
      // 5 mm squared mathematics paper with crisp border
      const step = 5 * MM_TO_PT;
      const gridW = Math.floor((width - margin * 2) / step) * step;
      const gridH = Math.floor((topContentY - margin) / step) * step;
      const x0 = (width - gridW) / 2;
      const y0 = margin;

      for (let x = x0; x <= x0 + gridW + 0.5; x += step) {
        page.drawLine({ start: { x, y: y0 }, end: { x, y: y0 + gridH }, thickness: 0.4, color: rgb(0.66, 0.76, 0.88) });
      }
      for (let y = y0; y <= y0 + gridH + 0.5; y += step) {
        page.drawLine({ start: { x: x0, y }, end: { x: x0 + gridW, y }, thickness: 0.4, color: rgb(0.66, 0.76, 0.88) });
      }
      page.drawRectangle({ x: x0, y: y0, width: gridW, height: gridH, borderColor: rgb(0.32, 0.44, 0.62), borderWidth: 0.9 });
    } else {
      // True 1 mm / 5 mm / 10 mm engineering millimeter graph paper
      const mm1 = 1 * MM_TO_PT;
      const colsMm = Math.floor((width - margin * 2) / mm1);
      const rowsMm = Math.floor((topContentY - margin) / mm1);
      const gridW = colsMm * mm1;
      const gridH = rowsMm * mm1;
      const x0 = (width - gridW) / 2;
      const y0 = margin;

      for (let c = 0; c <= colsMm; c += 1) {
        const x = x0 + c * mm1;
        const isMajor10 = c % 10 === 0;
        const isMid5 = c % 5 === 0;
        page.drawLine({
          start: { x, y: y0 },
          end: { x, y: y0 + gridH },
          thickness: isMajor10 ? 0.75 : isMid5 ? 0.45 : 0.2,
          color: isMajor10 ? rgb(0.32, 0.54, 0.46) : isMid5 ? rgb(0.58, 0.76, 0.7) : rgb(0.8, 0.89, 0.86),
        });
      }
      for (let r = 0; r <= rowsMm; r += 1) {
        const y = y0 + r * mm1;
        const isMajor10 = r % 10 === 0;
        const isMid5 = r % 5 === 0;
        page.drawLine({
          start: { x: x0, y },
          end: { x: x0 + gridW, y },
          thickness: isMajor10 ? 0.75 : isMid5 ? 0.45 : 0.2,
          color: isMajor10 ? rgb(0.32, 0.54, 0.46) : isMid5 ? rgb(0.58, 0.76, 0.7) : rgb(0.8, 0.89, 0.86),
        });
      }
    }

    onProgress(15 + Math.round(((p + 1) / pageCount) * 80), 'drawing-paper');
  }

  const saved = await doc.save({ useObjectStreams: true });
  onProgress(100, 'done');
  return [{ fileName: op.outputFileName, mimeType: 'application/pdf', byteLength: saved.byteLength, buffer: toIndependentBuffer(saved) }];
}

/**
 * Teacher 6: Exam Room Desk Labels (2×4 cuttable cards per A4 page) + optional Visual Seating Plan grid!
 */
export async function executeExamRoomLabels(
  op: Extract<Stage6ToolOperation, { readonly tool: 'exam-room-labels' }>,
  onProgress: ProgressCallback,
): Promise<readonly OutputArtifact[]> {
  const roster = parseClassRosterText(op.rosterCsvText);
  if (roster.length === 0) {
    throw new PdfToolboxDomainError('EMPTY_PAGE_SELECTION', 'Paste at least one student (Name, ID) to create desk labels.');
  }
  const needsArRoom =
    containsArabicScript(op.roomName) ||
    containsArabicScript(op.examTitle) ||
    roster.some((r) => containsArabicScript(r.name));
  if (needsArRoom && (op.arabicFontBytes === undefined || op.arabicFontBytes.byteLength === 0)) {
    throw new PdfToolboxDomainError(
      'ARABIC_FONT_REQUIRED',
      'Arabic student names or room labels detected. Attach an Arabic TTF/OTF font first.',
    );
  }

  onProgress(15, 'building-exam-room-labels');
  const doc = await PDFDocument.create();
  const { regular, bold, hasUnicode } = await resolveOptionalArabicFont(doc, op.arabicFontBytes);
  const fmt = (t: string): string => (hasUnicode ? prepareArabicPdfText(t) : sanitizeForWinAnsi(t));
  const isRtl = op.direction === 'rtl' && hasUnicode;
  const dir: 'rtl' | 'ltr' = isRtl ? 'rtl' : 'ltr';

  // Optional Page 1: Visual Room Seating Plan grid
  if (op.includeSeatingPlan) {
    const planPage = doc.addPage([PageSizes.A4[1], PageSizes.A4[0]]); // Landscape A4 for room map
    const { width, height } = planPage.getSize();
    const margin = 36;
    const planHeader = fmt(
      isRtl
        ? `مخطط جلوس القاعة: ${op.roomName || 'قاعة الاختبار'} — ${op.examTitle || ''}`
        : `Seating Plan: ${op.roomName || 'Exam Hall'} — ${op.examTitle || ''}`,
    );
    const phw = measureBiDiTextWidth(planHeader, bold, 15, dir);
    drawBiDiText(planPage, planHeader, {
      x: isRtl ? Math.max(margin, width - margin - phw) : margin,
      y: height - 44,
      size: 15,
      font: bold,
      color: rgb(0.06, 0.18, 0.38),
      baseDir: dir,
    });

    // Front of Room / Board indicator bar
    planPage.drawRectangle({ x: width / 2 - 120, y: height - 80, width: 240, height: 22, color: rgb(0.9, 0.94, 0.99), borderColor: rgb(0.2, 0.42, 0.72), borderWidth: 0.8 });
    const frontTxt = fmt(isRtl ? 'مقدمة القاعة / السبورة' : 'FRONT OF ROOM / BOARD');
    const ftw = measureBiDiTextWidth(frontTxt, bold, 9.5, dir);
    drawBiDiText(planPage, frontTxt, { x: width / 2 - ftw / 2, y: height - 72, size: 9.5, font: bold, color: rgb(0.08, 0.22, 0.46), baseDir: dir });

    const cols = Math.max(2, Math.min(8, Math.floor(op.seatsPerRow)));
    const rows = Math.max(1, Math.ceil(roster.length / cols));
    const gap = 8;
    const cellW = (width - margin * 2 - gap * (cols - 1)) / cols;
    const cellH = Math.min(62, Math.max(32, (height - 130 - gap * (rows - 1)) / rows));

    roster.forEach((student, idx) => {
      const r = Math.floor(idx / cols);
      const rawC = idx % cols;
      const c = isRtl ? cols - 1 - rawC : rawC;
      const x = margin + c * (cellW + gap);
      const y = height - 100 - (r + 1) * cellH - r * gap;
      if (y < 24) return;

      const seatCode = `S-${String(idx + 1).padStart(2, '0')}`;
      planPage.drawRectangle({ x, y, width: cellW, height: cellH, borderColor: rgb(0.45, 0.55, 0.7), borderWidth: 0.8, color: rgb(0.98, 0.99, 1) });
      planPage.drawText(seatCode, { x: x + 5, y: y + cellH - 13, size: 8.5, font: bold, color: rgb(0.06, 0.35, 0.65) });
      drawBiDiText(planPage, fmt(student.name).slice(0, 20), { x: x + 5, y: y + cellH - 27, size: 8.5, font: regular, color: rgb(0.1, 0.14, 0.22), baseDir: dir });
      planPage.drawText(sanitizeForWinAnsi(student.id).slice(0, 16), { x: x + 5, y: y + 6, size: 7.5, font: regular, color: rgb(0.35, 0.42, 0.5) });
    });
  }

  // Desk Labels: 2 columns × 4 rows = 8 cards per portrait A4 sheet
  const cardsPerPage = 8;
  const cols = 2;
  const rows = 4;
  const margin = 28;
  const gap = 12;

  for (let i = 0; i < roster.length; i += cardsPerPage) {
    const page = doc.addPage(PageSizes.A4);
    const { width, height } = page.getSize();
    const cardW = (width - margin * 2 - gap) / cols;
    const cardH = (height - margin * 2 - gap * (rows - 1)) / rows;
    const slice = roster.slice(i, i + cardsPerPage);

    slice.forEach((student, slot) => {
      const seatNum = i + slot + 1;
      const r = Math.floor(slot / cols);
      const c = slot % cols;
      const x = margin + c * (cardW + gap);
      const y = height - margin - (r + 1) * cardH - r * gap;

      // Dashed cut outline + top accent strip
      page.drawRectangle({ x, y, width: cardW, height: cardH, borderColor: rgb(0.5, 0.58, 0.7), borderWidth: 0.8, borderDashArray: [4, 3] });
      page.drawRectangle({ x, y: y + cardH - 34, width: cardW, height: 34, color: rgb(0.05, 0.32, 0.58) });

      const seatTag = fmt(isRtl ? `المقعد ${String(seatNum)}` : `SEAT ${String(seatNum).padStart(2, '0')}`);
      const roomTag = fmt(op.roomName.trim() || (isRtl ? 'قاعة الاختبار' : 'Exam Room'));
      drawBiDiText(page, seatTag, { x: x + 12, y: y + cardH - 23, size: 13, font: bold, color: rgb(1, 1, 1), baseDir: dir });
      const rtw = measureBiDiTextWidth(roomTag, regular, 9.5, dir);
      drawBiDiText(page, roomTag, { x: Math.max(x + 90, x + cardW - 12 - rtw), y: y + cardH - 21, size: 9.5, font: regular, color: rgb(0.86, 0.94, 1), baseDir: dir });

      const nameTxt = fmt(student.name);
      const nw = measureBiDiTextWidth(nameTxt, bold, 14, dir);
      drawBiDiText(page, nameTxt, {
        x: isRtl ? Math.max(x + 12, x + cardW - 12 - nw) : x + 12,
        y: y + cardH - 68,
        size: 14,
        font: bold,
        color: rgb(0.06, 0.12, 0.24),
        baseDir: dir,
      });

      const idTxt = fmt(isRtl ? `الرقم الجامعي: ${student.id}` : `Student ID: ${student.id}`);
      const iw = measureBiDiTextWidth(idTxt, regular, 11, dir);
      drawBiDiText(page, idTxt, {
        x: isRtl ? Math.max(x + 12, x + cardW - 12 - iw) : x + 12,
        y: y + cardH - 94,
        size: 11,
        font: regular,
        color: rgb(0.24, 0.3, 0.4),
        baseDir: dir,
      });

      if (op.examTitle.trim().length > 0) {
        const exTxt = fmt(op.examTitle.trim());
        const ew = measureBiDiTextWidth(exTxt, regular, 9, dir);
        drawBiDiText(page, exTxt, {
          x: isRtl ? Math.max(x + 12, x + cardW - 12 - ew) : x + 12,
          y: y + 18,
          size: 9,
          font: regular,
          color: rgb(0.4, 0.46, 0.56),
          baseDir: dir,
        });
      }
    });
    onProgress(20 + Math.round((Math.min(i + cardsPerPage, roster.length) / roster.length) * 75), 'generating-labels');
  }

  const saved = await doc.save({ useObjectStreams: true });
  onProgress(100, 'done');
  return [{ fileName: op.outputFileName, mimeType: 'application/pdf', byteLength: saved.byteLength, buffer: toIndependentBuffer(saved) }];
}
