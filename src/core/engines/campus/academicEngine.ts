import fontkit from '@pdf-lib/fontkit';
import { PDFDocument, PageSizes, StandardFonts, rgb, type PDFFont } from 'pdf-lib';
import { PdfToolboxDomainError } from '../../errors';
import type { CompressionProfile, CompressionReport, DocumentId, OutputArtifact } from '../../types';
import type { CampusToolOperation, FrontMatterStyle } from '../../types.campus';
import { prepareArabicPdfText, sanitizeForWinAnsi } from '../../utils/securityUtils';
import { attachRootOutlines } from '../structural/outlineBuilder';
import type { ProgressCallback } from '../structural/structuralEngine';
import { buildCompressionReport } from '../wasm/compressionProfiles';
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
  if (arabicFontBytes !== undefined && arabicFontBytes.byteLength > 0) {
    doc.registerFontkit(fontkit);
    const customFont = await doc.embedFont(new Uint8Array(arabicFontBytes), {
      subset: true,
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

export async function executeTargetSizeCompress(
  op: Extract<CampusToolOperation, { readonly tool: 'compress-target-size' }>,
  sourceBuffers: Readonly<Record<DocumentId, ArrayBuffer>>,
  onProgress: ProgressCallback,
): Promise<{ readonly artifacts: readonly OutputArtifact[]; readonly compressionReport: CompressionReport }> {
  const originalBytes = getBytes(sourceBuffers, op.documentId);
  const targetBytes = Math.max(50 * 1024, op.targetMaxBytes);

  if (originalBytes.byteLength <= targetBytes) {
    onProgress(100, 'already-under-target');
    return {
      artifacts: [{ fileName: op.outputFileName, mimeType: 'application/pdf', byteLength: originalBytes.byteLength, buffer: toIndependentBuffer(originalBytes) }],
      compressionReport: buildCompressionReport(originalBytes.byteLength, originalBytes.byteLength, true),
    };
  }

  const ladder: readonly CompressionProfile[] = [
    { preset: 'print', targetDpi: 300, jpegQuality: 0.85, stripMetadata: op.stripMetadata, keepOriginalIfLarger: true },
    { preset: 'balanced', targetDpi: 150, jpegQuality: 0.78, stripMetadata: op.stripMetadata, keepOriginalIfLarger: true },
    { preset: 'balanced', targetDpi: 150, jpegQuality: 0.62, stripMetadata: true, keepOriginalIfLarger: true },
    { preset: 'web', targetDpi: 96, jpegQuality: 0.65, stripMetadata: true, keepOriginalIfLarger: true },
    { preset: 'web', targetDpi: 96, jpegQuality: 0.45, stripMetadata: true, keepOriginalIfLarger: true },
    { preset: 'web', targetDpi: 96, jpegQuality: 0.3, stripMetadata: true, keepOriginalIfLarger: true },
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
      if (candidate.byteLength <= targetBytes) { bestBytes = new Uint8Array(candidate); break; }
    } finally {
      doc.destroy();
    }
  }

  const report = buildCompressionReport(originalBytes.byteLength, bestBytes.byteLength, true);
  const finalBytes = report.keptOriginal ? originalBytes : bestBytes;
  onProgress(100, 'done');
  return {
    artifacts: [{ fileName: op.outputFileName, mimeType: 'application/pdf', byteLength: finalBytes.byteLength, buffer: toIndependentBuffer(finalBytes) }],
    compressionReport: report,
  };
}

export async function executeAcademicCover(
  op: Extract<CampusToolOperation, { readonly tool: 'academic-cover' }>,
  sourceBuffers: Readonly<Record<DocumentId, ArrayBuffer>>,
  onProgress: ProgressCallback,
): Promise<readonly OutputArtifact[]> {
  onProgress(10, 'creating-cover');
  const outDoc = await PDFDocument.create();
  const { regular: font, bold: boldFont, hasUnicodeFont } = await resolveFontPair(outDoc, op.arabicFontBytes);

  const page = outDoc.addPage(PageSizes.A4);
  const { width, height } = page.getSize();
  page.drawRectangle({ x: 32, y: 32, width: width - 64, height: height - 64, borderColor: rgb(0.12, 0.25, 0.45), borderWidth: 1.5 });
  page.drawRectangle({ x: 38, y: 38, width: width - 76, height: height - 76, borderColor: rgb(0.65, 0.72, 0.82), borderWidth: 0.6 });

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

  const drawCentered = (text: string, size: number, useBold: boolean, color = rgb(0.1, 0.14, 0.22)): void => {
    const rendered = encodeDrawText(text.trim(), hasUnicodeFont);
    if (rendered.length === 0) return;
    const f = useBold ? boldFont : font;
    const tw = f.widthOfTextAtSize(rendered, size);
    page.drawText(rendered, { x: Math.max(54, (width - tw) / 2), y: cursorY, size, font: f, color });
    cursorY -= size * 1.65;
  };

  drawCentered(op.university, 18, true, rgb(0.08, 0.22, 0.44));
  drawCentered(op.department, 13, false, rgb(0.28, 0.34, 0.44));
  cursorY -= 12;
  page.drawLine({ start: { x: 110, y: cursorY }, end: { x: width - 110, y: cursorY }, thickness: 1, color: rgb(0.2, 0.55, 0.82) });
  cursorY -= 54;
  drawCentered(op.course, 14, false, rgb(0.22, 0.3, 0.42));
  cursorY -= 10;
  drawCentered(op.title, 22, true, rgb(0.06, 0.1, 0.2));

  cursorY = 260;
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

  if (op.documentId !== undefined) {
    onProgress(55, 'appending-document');
    const srcDoc = await PDFDocument.load(getBytes(sourceBuffers, op.documentId), { updateMetadata: false });
    const indices = Array.from({ length: srcDoc.getPageCount() }, (_, i) => i);
    const copied = await outDoc.copyPages(srcDoc, indices);
    for (const p of copied) outDoc.addPage(p);
  }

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
    const { width } = page.getSize();
    const textW = font.widthOfTextAtSize(label, 11);
    page.drawText(label, { x: (width - textW) / 2, y: 22, size: 11, font, color: rgb(0.2, 0.22, 0.28) });
    onProgress(15 + Math.round(((i + 1) / Math.max(1, pages.length)) * 80), 'numbering-pages');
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
  const { width } = page.getSize();
  const margin = 48;
  const x = op.placement === 'bottom-start' ? margin : op.placement === 'bottom-center' ? (width - drawW) / 2 : Math.max(margin, width - drawW - margin);
  const y = 52;
  page.drawImage(sigImg, { x, y, width: drawW, height: drawH });

  if (op.includeDateStamp) {
    const font = await doc.embedFont(StandardFonts.Helvetica);
    page.drawText(new Date().toISOString().slice(0, 10), { x, y: y - 14, size: 9, font, color: rgb(0.3, 0.35, 0.42) });
  }

  const saved = await doc.save({ useObjectStreams: true });
  onProgress(100, 'done');
  return [{ fileName: op.outputFileName, mimeType: 'application/pdf', byteLength: saved.byteLength, buffer: toIndependentBuffer(saved) }];
}
