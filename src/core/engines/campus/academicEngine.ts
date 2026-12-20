import fontkit from '@pdf-lib/fontkit';
import { PDFDocument, PDFName, PageSizes, StandardFonts, rgb, type PDFFont } from 'pdf-lib';
import { PdfToolboxDomainError } from '../../errors';
import type { CompressionProfile, CompressionReport, DocumentId, OutputArtifact } from '../../types';
import type { CampusToolOperation, FrontMatterStyle } from '../../types.campus';
import { drawBiDiText, measureBiDiTextWidth } from '../../utils/bidiPdfDraw';
import { resolveDefaultArabicFontBytes } from '../../utils/localArabicFontLoader';
import { getVisualPageGeometry, resolveHorizontalVisualX, visualToPdfCoords } from '../../utils/pageGeometry';
import { containsArabicScript, getLocalIsoDate, prepareArabicPdfText, sanitizeForWinAnsi } from '../../utils/securityUtils';
import { attachPageLabels, attachRootOutlines, type PageLabelRangeSpec } from '../structural/outlineBuilder';
import type { ProgressCallback } from '../structural/structuralEngine';
import { buildCompressionReport } from '../wasm/compressionProfiles';
import { executeSplitBySize } from '../everyday/normalUserToolsEngine';
import { downsampleEmbeddedImages } from '../wasm/imageDownsampler';
import { loadMuPdfWasm } from '../wasm/wasmLoader';

const ARABIC_INDIC = ['٠', '١', '٢', '٣', '٤', '٥', '٦', '٧', '٨', '٩'] as const;
const ARABIC_ABJAD = [
  'أ', 'ب', 'ج', 'د', 'هـ', 'و', 'ز', 'ح', 'ط', 'ي',
  'ك', 'ل', 'م', 'ن', 'س', 'ع', 'ف', 'ص', 'ق', 'ر',
  'ش', 'ت', 'ث', 'خ', 'ذ', 'ض', 'ظ', 'غ',
] as const;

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

export function toRomanNumeral(num: number): string {
  const table: readonly (readonly [number, string])[] = [
    [1000, 'm'], [900, 'cm'], [500, 'd'], [400, 'cd'],
    [100, 'c'], [90, 'xc'], [50, 'l'], [40, 'xl'],
    [10, 'x'], [9, 'ix'], [5, 'v'], [4, 'iv'], [1, 'i'],
  ];
  let remaining = Math.max(1, Math.floor(num));
  let out = '';
  for (const [value, symbol] of table) {
    while (remaining >= value) { out += symbol; remaining -= value; }
  }
  return out;
}

export function toArabicAbjad(num: number): string {
  const idx = Math.max(1, Math.floor(num)) - 1;
  const direct = ARABIC_ABJAD[idx];
  if (direct !== undefined) return direct;
  const repeat = Math.floor(idx / ARABIC_ABJAD.length) + 1;
  return (ARABIC_ABJAD[idx % ARABIC_ABJAD.length] ?? 'أ').repeat(repeat);
}

export function formatDigits(num: number, style: 'arabic-indic' | 'western'): string {
  const str = String(num);
  if (style === 'western') return str;
  let out = '';
  for (const ch of str) {
    const code = ch.charCodeAt(0) - 48;
    out += code >= 0 && code <= 9 ? (ARABIC_INDIC[code] ?? ch) : ch;
  }
  return out;
}

function formatFrontMatter(num: number, style: FrontMatterStyle, hasUnicodeFont: boolean): string {
  return style === 'arabic-abjad' && hasUnicodeFont ? toArabicAbjad(num) : toRomanNumeral(num);
}

async function resolveFontPair(
  doc: PDFDocument,
  arabicFontBytes: ArrayBuffer | undefined,
): Promise<{ readonly regular: PDFFont; readonly bold: PDFFont; readonly hasUnicodeFont: boolean }> {
  const resolvedBytes = await resolveDefaultArabicFontBytes(arabicFontBytes);
  if (resolvedBytes !== null && resolvedBytes.byteLength > 0) {
    doc.registerFontkit(fontkit);
    const customFont = await doc.embedFont(new Uint8Array(resolvedBytes), {
      subset: false,
      features: { liga: true, rlig: true, calt: true, mark: true, mkmk: true },
    });
    return { regular: customFont, bold: customFont, hasUnicodeFont: true };
  }
  const regular = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  return { regular, bold, hasUnicodeFont: false };
}

function encodeDrawText(text: string, hasUnicodeFont: boolean): string {
  return hasUnicodeFont ? prepareArabicPdfText(text) : sanitizeForWinAnsi(text);
}

function wrapCenteredLines(text: string, font: PDFFont, size: number, maxWidth: number): readonly string[] {
  const words = text.split(/\s+/).filter((w) => w.length > 0);
  if (words.length === 0) return [];
  const lines: string[] = [];
  let current = '';
  for (const word of words) {
    const candidate = current.length === 0 ? word : `${current} ${word}`;
    if (font.widthOfTextAtSize(candidate, size) <= maxWidth) {
      current = candidate;
    } else {
      if (current.length > 0) lines.push(current);
      current = word;
    }
  }
  if (current.length > 0) lines.push(current);
  return lines;
}

export async function executeTargetSizeCompress(
  op: Extract<CampusToolOperation, { readonly tool: 'compress-target-size' }>,
  sourceBuffers: Readonly<Record<DocumentId, ArrayBuffer>>,
  onProgress: ProgressCallback,
): Promise<{ readonly artifacts: readonly OutputArtifact[]; readonly compressionReport: CompressionReport }> {
  const originalBytes = getBytes(sourceBuffers, op.documentId);
  // F25: Keep the exact user-requested decimal cap separate from any internal compression margin!
  const userCapBytes = Math.max(50_000, Math.round(op.targetMaxBytes));
  const internalStopBytes = Math.max(50_000, Math.round(userCapBytes * 0.97));

  if (originalBytes.byteLength <= userCapBytes) {
    let finalBytes = originalBytes;
    let keptOriginal = true;
    if (op.stripMetadata) {
      const strippedDoc = await PDFDocument.load(originalBytes, { updateMetadata: false });
      strippedDoc.setTitle('');
      strippedDoc.setAuthor('');
      strippedDoc.setSubject('');
      strippedDoc.setKeywords([]);
      strippedDoc.setCreator('');
      strippedDoc.setProducer('');
      strippedDoc.catalog.delete(PDFName.of('Metadata'));
      finalBytes = await strippedDoc.save({ useObjectStreams: true });
      keptOriginal = false;
    }
    onProgress(100, 'already-under-target');
    const baseReport = buildCompressionReport(originalBytes.byteLength, finalBytes.byteLength, keptOriginal);
    const earlyArtifacts: OutputArtifact[] = [
      { fileName: op.outputFileName, mimeType: 'application/pdf', byteLength: finalBytes.byteLength, buffer: toIndependentBuffer(finalBytes) },
    ];
    if (op.includeArchiveCopy === true) {
      const archiveName = `archive-hq-${op.outputFileName.replace(/^(?:under-[^-]+mb-|compressed-)/i, '')}`;
      earlyArtifacts.push({
        fileName: archiveName,
        mimeType: 'application/pdf',
        byteLength: originalBytes.byteLength,
        buffer: toIndependentBuffer(originalBytes),
      });
    }
    return {
      artifacts: earlyArtifacts,
      compressionReport: { ...baseReport, targetBytes: userCapBytes, internalTargetBytes: internalStopBytes, targetMet: finalBytes.byteLength <= userCapBytes },
    };
  }

  // B11: Respect op.stripMetadata on EVERY pass (never force stripMetadata: true when user unticked it)
  const ladder: readonly CompressionProfile[] = [
    { preset: 'print', targetDpi: 300, jpegQuality: 0.85, stripMetadata: op.stripMetadata, keepOriginalIfLarger: true },
    { preset: 'balanced', targetDpi: 150, jpegQuality: 0.78, stripMetadata: op.stripMetadata, keepOriginalIfLarger: true },
    { preset: 'balanced', targetDpi: 150, jpegQuality: 0.62, stripMetadata: op.stripMetadata, keepOriginalIfLarger: true },
    { preset: 'web', targetDpi: 96, jpegQuality: 0.65, stripMetadata: op.stripMetadata, keepOriginalIfLarger: true },
    { preset: 'web', targetDpi: 96, jpegQuality: 0.45, stripMetadata: op.stripMetadata, keepOriginalIfLarger: true },
    { preset: 'web', targetDpi: 96, jpegQuality: 0.3, stripMetadata: op.stripMetadata, keepOriginalIfLarger: true },
  ];

  onProgress(10, 'loading-wasm-engine');
  const mupdf = await loadMuPdfWasm();
  let bestBytes: Uint8Array = originalBytes;

  for (let i = 0; i < ladder.length; i += 1) {
    const step = ladder[i];
    if (step === undefined) continue;
    onProgress(15 + Math.round(((i + 1) / ladder.length) * 75), `target-pass-${String(i + 1)}`);
    const downsampled = await downsampleEmbeddedImages(originalBytes, step);
    const doc = mupdf.PDFDocument.openDocument(downsampled, 'application/pdf');
    try {
      if (step.stripMetadata) {
        doc.getTrailer().delete('Info');
        const root = doc.getTrailer().get('Root');
        if (root !== null && root.isDictionary()) root.delete('Metadata');
      }
      const candidate = doc.saveToBuffer('garbage=4,compress,compress-images,compress-fonts,clean,sanitize').asUint8Array();
      if (candidate.byteLength < bestBytes.byteLength) bestBytes = new Uint8Array(candidate);
      if (candidate.byteLength <= internalStopBytes) { bestBytes = new Uint8Array(candidate); break; }
    } finally {
      doc.destroy();
    }
  }

  const baseReport = buildCompressionReport(originalBytes.byteLength, bestBytes.byteLength, true);
  const finalBytes = baseReport.keptOriginal ? originalBytes : bestBytes;
  const targetMet = finalBytes.byteLength <= userCapBytes;

  // B10: Do not name the file "under-2mb-..." if the target was NOT actually met!
  const honestFileName = targetMet
    ? op.outputFileName
    : op.outputFileName.replace(/^under-[^-]+mb-/i, 'compressed-');

  const finalArtifacts: OutputArtifact[] = [
    { fileName: honestFileName, mimeType: 'application/pdf', byteLength: finalBytes.byteLength, buffer: toIndependentBuffer(finalBytes) },
  ];
  if (!targetMet && op.autoSplitOnCapMiss === true) {
    onProgress(92, 'auto-splitting-under-cap');
    const splitId = op.documentId;
    const splitOut = await executeSplitBySize(
      {
        tool: 'split-by-size',
        documentId: splitId,
        maxPartSizeMb: Number((userCapBytes / 1_000_000).toFixed(2)),
        outputBaseName: honestFileName.replace(/\.pdf$/i, ''),
      },
      { [splitId]: toIndependentBuffer(finalBytes) },
      () => {},
    );
    finalArtifacts.push(...splitOut.artifacts);
  }
  if (op.includeArchiveCopy === true) {
    const archiveName = `archive-hq-${op.outputFileName.replace(/^(?:under-[^-]+mb-|compressed-)/i, '')}`;
    finalArtifacts.push({
      fileName: archiveName,
      mimeType: 'application/pdf',
      byteLength: originalBytes.byteLength,
      buffer: toIndependentBuffer(originalBytes),
    });
  }

  onProgress(100, 'done');
  return {
    artifacts: finalArtifacts,
    compressionReport: { ...baseReport, targetBytes: userCapBytes, internalTargetBytes: internalStopBytes, targetMet },
  };
}

export async function executeAcademicCover(
  op: Extract<CampusToolOperation, { readonly tool: 'academic-cover' }>,
  sourceBuffers: Readonly<Record<DocumentId, ArrayBuffer>>,
  onProgress: ProgressCallback,
): Promise<readonly OutputArtifact[]> {
  onProgress(10, 'creating-cover');

  // B2: Edit the existing document IN PLACE when provided so bookmarks, metadata, forms & page labels survive!
  const combinedCoverText = [op.university, op.department, op.course, op.title, op.studentName, op.instructor].join(' ');
  if (containsArabicScript(combinedCoverText) && (op.arabicFontBytes === undefined || op.arabicFontBytes.byteLength === 0)) {
    throw new PdfToolboxDomainError(
      'ARABIC_FONT_REQUIRED',
      'Arabic text detected on the cover page, but no Arabic TTF/OTF font was provided.',
    );
  }

  const outDoc =
    op.documentId !== undefined
      ? await PDFDocument.load(getBytes(sourceBuffers, op.documentId), { updateMetadata: false })
      : await PDFDocument.create();

  const { regular: font, bold: boldFont, hasUnicodeFont } = await resolveFontPair(outDoc, op.arabicFontBytes);

  const page =
    op.documentId !== undefined ? outDoc.insertPage(0, PageSizes.A4) : outDoc.addPage(PageSizes.A4);
  const { width, height } = page.getSize();
  const maxTextW = width - 116;

  const parseHexRgb = (hex: string | undefined): readonly [number, number, number] => {
    const clean = (hex ?? '').replace('#', '').trim();
    if (/^[0-9a-fA-F]{6}$/.test(clean)) {
      return [
        Number.parseInt(clean.slice(0, 2), 16) / 255,
        Number.parseInt(clean.slice(2, 4), 16) / 255,
        Number.parseInt(clean.slice(4, 6), 16) / 255,
      ];
    }
    return [0.08, 0.24, 0.46];
  };
  const [ar, ag, ab] = parseHexRgb(op.accentColorHex);
  const accent = rgb(ar, ag, ab);
  const template = op.template ?? 'classic';

  if (template === 'modern') {
    page.drawRectangle({ x: 0, y: height - 120, width, height: 120, color: accent });
    page.drawRectangle({ x: 0, y: 0, width: 14, height, color: accent });
    page.drawRectangle({ x: 0, y: 0, width, height: 22, color: accent, opacity: 0.14 });
  } else if (template === 'calligraphic') {
    page.drawRectangle({ x: 28, y: 28, width: width - 56, height: height - 56, borderColor: accent, borderWidth: 2.2 });
    page.drawRectangle({ x: 36, y: 36, width: width - 72, height: height - 72, borderColor: accent, borderWidth: 0.8, opacity: 0.7 });
    page.drawRectangle({ x: 36, y: height - 108, width: width - 72, height: 72, color: accent, opacity: 0.1 });
    for (const [cx, cy] of [[44, 44], [width - 44, 44], [44, height - 44], [width - 44, height - 44]] as const) {
      page.drawCircle({ x: cx, y: cy, size: 7, borderColor: accent, borderWidth: 1.2 });
    }
  } else {
    page.drawRectangle({ x: 32, y: 32, width: width - 64, height: height - 64, borderColor: accent, borderWidth: 1.5 });
    page.drawRectangle({ x: 38, y: 38, width: width - 76, height: height - 76, borderColor: rgb(0.65, 0.72, 0.82), borderWidth: 0.6 });
  }

  let cursorY = height - 86;
  if (op.logoBytes !== undefined && op.logoBytes.byteLength > 0) {
    const logoArr = new Uint8Array(op.logoBytes);
    const embeddedLogo = op.logoMimeType === 'image/jpeg' ? await outDoc.embedJpg(logoArr) : await outDoc.embedPng(logoArr);
    const scale = Math.min(88 / embeddedLogo.width, 88 / embeddedLogo.height);
    const lw = embeddedLogo.width * scale;
    const lh = embeddedLogo.height * scale;
    page.drawImage(embeddedLogo, { x: (width - lw) / 2, y: cursorY - lh, width: lw, height: lh });
    cursorY -= lh + 26;
  }

  // B24: Wrap long titles/course names cleanly inside the cover border
  const drawCentered = (text: string, size: number, useBold: boolean, color = rgb(0.1, 0.14, 0.22)): void => {
    const rendered = encodeDrawText(text.trim(), hasUnicodeFont);
    if (rendered.length === 0) return;
    const f = useBold ? boldFont : font;
    const wrapped = wrapCenteredLines(rendered, f, size, maxTextW);
    for (const line of wrapped) {
      const tw = measureBiDiTextWidth(line, f, size, op.direction);
      drawBiDiText(page, line, { x: Math.max(54, (width - tw) / 2), y: cursorY, size, font: f, color, baseDir: op.direction });
      cursorY -= size * 1.55;
    }
    cursorY -= size * 0.2;
  };

  drawCentered(op.university, 18, true, template === 'modern' ? rgb(1, 1, 1) : accent);
  drawCentered(op.department, 13, false, template === 'modern' ? rgb(0.9, 0.94, 1) : rgb(0.28, 0.34, 0.44));
  cursorY -= 10;
  page.drawLine({ start: { x: 110, y: cursorY }, end: { x: width - 110, y: cursorY }, thickness: 1, color: accent });
  cursorY -= 44;
  drawCentered(op.course, 14, false, rgb(0.22, 0.3, 0.42));
  cursorY -= 8;
  drawCentered(op.title, 21, true, rgb(0.06, 0.1, 0.2));

  cursorY = Math.min(cursorY - 24, 260);
  const labels =
    op.direction === 'rtl' && hasUnicodeFont
      ? { student: 'إعداد الطالب:', id: 'الرقم الجامعي:', instructor: 'إشراف الدكتور:', date: 'التاريخ:' }
      : { student: 'Submitted by:', id: 'Student ID:', instructor: 'Instructor:', date: 'Date:' };

  const infoRows: readonly (readonly [string, string])[] = [
    [labels.student, op.studentName],
    [labels.id, op.studentId],
    [labels.instructor, op.instructor],
    [labels.date, op.dateText],
  ];
  for (const [label, value] of infoRows) {
    if (value.trim().length > 0) drawCentered(`${label} ${value}`, 13, false, rgb(0.15, 0.2, 0.3));
  }

  onProgress(85, 'saving-pdf');
  const saved = await outDoc.save({ useObjectStreams: true });
  onProgress(100, 'done');
  return [{ fileName: op.outputFileName, mimeType: 'application/pdf', byteLength: saved.byteLength, buffer: toIndependentBuffer(saved) }];
}

export async function executeEditBookmarks(
  op: Extract<CampusToolOperation, { readonly tool: 'edit-bookmarks' }>,
  sourceBuffers: Readonly<Record<DocumentId, ArrayBuffer>>,
  onProgress: ProgressCallback,
): Promise<readonly OutputArtifact[]> {
  onProgress(15, 'loading-source');
  const doc = await PDFDocument.load(getBytes(sourceBuffers, op.documentId), { updateMetadata: false });
  const entries = op.bookmarks
    .filter((b) => b.title.trim().length > 0)
    .map((b) => ({ title: b.title.trim(), targetPageIndex: Math.max(0, Math.min(doc.getPageCount() - 1, b.pageNumber - 1)) }));
  attachRootOutlines(doc, entries);
  const saved = await doc.save({ useObjectStreams: true });
  onProgress(100, 'done');
  return [{ fileName: op.outputFileName, mimeType: 'application/pdf', byteLength: saved.byteLength, buffer: toIndependentBuffer(saved) }];
}

export async function executeMixedNumbering(
  op: Extract<CampusToolOperation, { readonly tool: 'mixed-numbering' }>,
  sourceBuffers: Readonly<Record<DocumentId, ArrayBuffer>>,
  onProgress: ProgressCallback,
): Promise<readonly OutputArtifact[]> {
  onProgress(10, 'loading-source');
  const doc = await PDFDocument.load(getBytes(sourceBuffers, op.documentId), { updateMetadata: false });
  const { regular: font, hasUnicodeFont } = await resolveFontPair(doc, op.arabicFontBytes);
  const pages = doc.getPages();
  let frontCounter = 1;
  let mainCounter = 1;
  const drawnLabelByPage0 = new Map<number, string>();

  for (let i = 0; i < pages.length; i += 1) {
    const page = pages[i];
    if (page === undefined) continue;
    const p1 = i + 1;
    if (p1 <= op.skipFirstPages) continue;

    let rawLabel: string;
    if (op.frontMatterEndPage > 0 && p1 <= op.frontMatterEndPage) {
      rawLabel = formatFrontMatter(frontCounter, op.frontMatterStyle, hasUnicodeFont);
      frontCounter += 1;
    } else {
      rawLabel = formatDigits(mainCounter, hasUnicodeFont ? op.mainDigitStyle : 'western');
      mainCounter += 1;
    }

    const label = encodeDrawText(rawLabel, hasUnicodeFont);
    drawnLabelByPage0.set(i, label);
    const geom = getVisualPageGeometry(page);
    const textW = measureBiDiTextWidth(label, font, 11);
    const pos = visualToPdfCoords(geom, (geom.visualWidth - textW) / 2, 22);
    drawBiDiText(page, label, { x: pos.x, y: pos.y, rotate: pos.rotate, size: 11, font, color: rgb(0.2, 0.22, 0.28) });
    onProgress(15 + Math.round(((i + 1) / Math.max(1, pages.length)) * 75), 'numbering-pages');
  }

  const labelRanges: PageLabelRangeSpec[] = [];
  if (op.skipFirstPages > 0) {
    labelRanges.push({
      startPageIndex: 0,
      style: 'none',
      prefix: hasUnicodeFont && (op.frontMatterStyle === 'arabic-abjad' || op.mainDigitStyle === 'arabic-indic') ? 'غلاف' : 'Cover',
    });
  }
  const frontStartIdx = Math.max(0, op.skipFirstPages);
  const frontEndIdx = Math.min(pages.length, Math.max(frontStartIdx, op.frontMatterEndPage));
  if (frontEndIdx > frontStartIdx) {
    if (op.frontMatterStyle === 'arabic-abjad' && hasUnicodeFont) {
      for (let p = frontStartIdx; p < frontEndIdx; p += 1) {
        const lbl = drawnLabelByPage0.get(p);
        if (lbl !== undefined) labelRanges.push({ startPageIndex: p, style: 'none', prefix: lbl });
      }
    } else {
      labelRanges.push({ startPageIndex: frontStartIdx, style: 'r', startNumber: 1 });
    }
  }
  const mainStartIdx = Math.max(frontStartIdx, op.frontMatterEndPage);
  if (mainStartIdx < pages.length) {
    if (op.mainDigitStyle === 'arabic-indic' && hasUnicodeFont) {
      for (let p = mainStartIdx; p < pages.length; p += 1) {
        const lbl = drawnLabelByPage0.get(p);
        if (lbl !== undefined) labelRanges.push({ startPageIndex: p, style: 'none', prefix: lbl });
      }
    } else {
      labelRanges.push({ startPageIndex: mainStartIdx, style: 'D', startNumber: 1 });
    }
  }
  if (labelRanges.length > 0) {
    attachPageLabels(doc, labelRanges);
  }

  const saved = await doc.save({ useObjectStreams: true });
  onProgress(100, 'done');
  return [{ fileName: op.outputFileName, mimeType: 'application/pdf', byteLength: saved.byteLength, buffer: toIndependentBuffer(saved) }];
}

export async function executeSignHandwritten(
  op: Extract<CampusToolOperation, { readonly tool: 'sign-handwritten' }>,
  sourceBuffers: Readonly<Record<DocumentId, ArrayBuffer>>,
  onProgress: ProgressCallback,
): Promise<readonly OutputArtifact[]> {
  onProgress(15, 'loading-source');
  const doc = await PDFDocument.load(getBytes(sourceBuffers, op.documentId), { updateMetadata: false });
  const pages = doc.getPages();
  const page = pages[Math.max(0, Math.min(pages.length - 1, op.pageNumber - 1))];
  if (page === undefined) throw new PdfToolboxDomainError('INVALID_PAGE_RANGE', 'Target signature page does not exist.');

  const sigImg = await doc.embedPng(new Uint8Array(op.signaturePngBytes));
  const drawW = Math.max(40, op.widthPt);
  const drawH = (sigImg.height / Math.max(1, sigImg.width)) * drawW;

  // C8 + L7: Respect /Rotate, CropBox origin, and RTL start/end alignment!
  const geom = getVisualPageGeometry(page);
  const align =
    op.placement === 'bottom-start' ? 'start' : op.placement === 'bottom-center' ? 'center' : 'end';
  const vx = resolveHorizontalVisualX(geom.visualWidth, drawW, 48, align, op.isRtl === true);
  const vy = 52;
  const sigPos = visualToPdfCoords(geom, vx, vy);
  page.drawImage(sigImg, { x: sigPos.x, y: sigPos.y, width: drawW, height: drawH, rotate: sigPos.rotate });

  if (op.includeDateStamp) {
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const datePos = visualToPdfCoords(geom, vx, vy - 14);
    page.drawText(getLocalIsoDate(), {
      x: datePos.x,
      y: datePos.y,
      rotate: datePos.rotate,
      size: 9,
      font,
      color: rgb(0.3, 0.35, 0.42),
    });
  }

  const saved = await doc.save({ useObjectStreams: true });
  onProgress(100, 'done');
  return [{ fileName: op.outputFileName, mimeType: 'application/pdf', byteLength: saved.byteLength, buffer: toIndependentBuffer(saved) }];
}
