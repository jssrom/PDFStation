import { zipSync, type Zippable } from 'fflate';
import { safeUnzlibSync } from '../../utils/safeInflate';
import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFName,
  PDFNumber,
  PDFRawStream,
  PDFRef,
  PageSizes,
  StandardFonts,
  rgb,
} from 'pdf-lib';
import { PdfToolboxDomainError } from '../../errors';
import type { DocumentId, OutputArtifact } from '../../types';
import type { DesignerToolOperation } from '../../types.designer';
import {
  clampCanvasDimensions,
  sanitizeFileName,
  sanitizeZipEntryName,
} from '../../utils/securityUtils';
import { escapeCsvCell } from '../campus/extractionEngine';
import { openMuPdfRasterSession } from '../raster/mupdfRasterizer';
import { parseRangeExpression } from '../structural/pageRangeParser';
import type { ProgressCallback } from '../structural/structuralEngine';
import { loadMuPdfWasm } from '../wasm/wasmLoader';

const MM_TO_PT = 72 / 25.4;
// SRA3 standard print press sheet: 320 mm x 450 mm
const SRA3_SIZE_PT: readonly [number, number] = [320 * MM_TO_PT, 450 * MM_TO_PT];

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

function bytesToBase64(bytes: Uint8Array): string {
  const chunks: string[] = [];
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) {
    chunks.push(String.fromCharCode(...bytes.subarray(i, i + step)));
  }
  return btoa(chunks.join(''));
}

function decodeStreamLatin1(stream: PDFRawStream): string {
  try {
    const filter = stream.dict.get(PDFName.of('Filter'));
    const raw = filter === PDFName.of('FlateDecode') ? safeUnzlibSync(stream.contents) : stream.contents;
    return new TextDecoder('latin1').decode(raw);
  } catch {
    return '';
  }
}

/**
 * Designer 1: Bleed & Crop Marks — expands every page with configurable bleed & slug margins,
 * sets standard PDF /TrimBox and /BleedBox, and draws crisp 0.5 pt crop marks + optional registration targets.
 */
export async function executeBleedCropMarks(
  op: Extract<DesignerToolOperation, { readonly tool: 'bleed-crop-marks' }>,
  sourceBuffers: Readonly<Record<DocumentId, ArrayBuffer>>,
  onProgress: ProgressCallback,
): Promise<readonly OutputArtifact[]> {
  onProgress(10, 'preparing-bleed-and-marks');
  const srcDoc = await PDFDocument.load(getBytes(sourceBuffers, op.documentId), { updateMetadata: false });
  const srcPages = srcDoc.getPages();
  if (srcPages.length === 0) throw new PdfToolboxDomainError('EMPTY_PAGE_SELECTION', 'Document has no pages.');

  for (const p of srcPages) {
    if (!p.node.has(PDFName.of('Contents'))) {
      p.drawRectangle({ x: 0, y: 0, width: 0, height: 0, opacity: 0 });
    }
  }

  const outDoc = await PDFDocument.create();
  const embedded = await outDoc.embedPages(srcPages);

  const bleedPt = Math.max(0, Math.min(15, op.bleedMm)) * MM_TO_PT;
  const markLenPt = Math.max(3, Math.min(12, op.markLengthMm)) * MM_TO_PT;
  const markOffsetPt = Math.max(bleedPt, 2 * MM_TO_PT);
  const slugPt = markOffsetPt + markLenPt + 4 * MM_TO_PT;
  const regColor = rgb(0.05, 0.05, 0.05);

  for (let i = 0; i < embedded.length; i += 1) {
    const emb = embedded[i];
    if (emb === undefined) continue;

    const trimW = emb.width;
    const trimH = emb.height;
    const mediaW = trimW + slugPt * 2;
    const mediaH = trimH + slugPt * 2;
    const page = outDoc.addPage([mediaW, mediaH]);

    if (op.bleedFillMode === 'extend-edge' && bleedPt > 0) {
      const scale = Math.max((trimW + bleedPt * 2) / Math.max(1, trimW), (trimH + bleedPt * 2) / Math.max(1, trimH));
      const drawW = trimW * scale;
      const drawH = trimH * scale;
      page.drawPage(emb, { x: slugPt - (drawW - trimW) / 2, y: slugPt - (drawH - trimH) / 2, width: drawW, height: drawH });
    } else {
      page.drawPage(emb, { x: slugPt, y: slugPt, width: trimW, height: trimH });
    }

    // Set true print-shop PDF boxes
    page.setTrimBox(slugPt, slugPt, trimW, trimH);
    page.setBleedBox(slugPt - bleedPt, slugPt - bleedPt, trimW + bleedPt * 2, trimH + bleedPt * 2);

    const xL = slugPt;
    const xR = slugPt + trimW;
    const yB = slugPt;
    const yT = slugPt + trimH;

    // 4-corner crop marks (offset outside bleed so they never touch artwork)
    const marks: readonly (readonly [number, number, number, number])[] = [
      // Bottom-left
      [xL - markOffsetPt - markLenPt, yB, xL - markOffsetPt, yB],
      [xL, yB - markOffsetPt - markLenPt, xL, yB - markOffsetPt],
      // Bottom-right
      [xR + markOffsetPt, yB, xR + markOffsetPt + markLenPt, yB],
      [xR, yB - markOffsetPt - markLenPt, xR, yB - markOffsetPt],
      // Top-left
      [xL - markOffsetPt - markLenPt, yT, xL - markOffsetPt, yT],
      [xL, yT + markOffsetPt, xL, yT + markOffsetPt + markLenPt],
      // Top-right
      [xR + markOffsetPt, yT, xR + markOffsetPt + markLenPt, yT],
      [xR, yT + markOffsetPt, xR, yT + markOffsetPt + markLenPt],
    ];
    for (const [x1, y1, x2, y2] of marks) {
      page.drawLine({ start: { x: x1, y: y1 }, end: { x: x2, y: y2 }, thickness: 0.5, color: regColor });
    }

    // Optional edge-midpoint registration targets
    if (op.includeRegistrationMarks) {
      const targets: readonly (readonly [number, number])[] = [
        [mediaW / 2, yT + markOffsetPt + markLenPt / 2],
        [mediaW / 2, yB - markOffsetPt - markLenPt / 2],
        [xL - markOffsetPt - markLenPt / 2, mediaH / 2],
        [xR + markOffsetPt + markLenPt / 2, mediaH / 2],
      ];
      for (const [cx, cy] of targets) {
        page.drawCircle({ x: cx, y: cy, size: 3.5, borderColor: regColor, borderWidth: 0.45 });
        page.drawLine({ start: { x: cx - 6, y: cy }, end: { x: cx + 6, y: cy }, thickness: 0.4, color: regColor });
        page.drawLine({ start: { x: cx, y: cy - 6 }, end: { x: cx, y: cy + 6 }, thickness: 0.4, color: regColor });
      }
    }

    onProgress(15 + Math.round(((i + 1) / embedded.length) * 80), 'drawing-crop-marks');
  }

  const saved = await outDoc.save({ useObjectStreams: true });
  onProgress(100, 'done');
  return [{ fileName: op.outputFileName, mimeType: 'application/pdf', byteLength: saved.byteLength, buffer: toIndependentBuffer(saved) }];
}

export interface PageColorAuditEntry {
  readonly pageNumber: number;
  readonly rgbImages: number;
  readonly cmykImages: number;
  readonly grayImages: number;
  readonly spotColors: readonly string[];
  readonly hasRgbVectors: boolean;
  readonly hasCmykVectors: boolean;
}

function classifyColorSpaceObj(
  doc: PDFDocument,
  csObj: unknown,
): { readonly kind: 'rgb' | 'cmyk' | 'gray' | 'spot' | 'other'; readonly spotName?: string } {
  if (csObj === PDFName.of('DeviceRGB')) return { kind: 'rgb' };
  if (csObj === PDFName.of('DeviceCMYK')) return { kind: 'cmyk' };
  if (csObj === PDFName.of('DeviceGray')) return { kind: 'gray' };

  const resolved = csObj instanceof PDFRef ? doc.context.lookup(csObj) : csObj;
  if (resolved instanceof PDFArray && resolved.size() >= 2) {
    const first = resolved.get(0);
    if (first === PDFName.of('Separation') || first === PDFName.of('DeviceN')) {
      const nameObj = resolved.get(1);
      const spotName = nameObj instanceof PDFName ? nameObj.decodeText() : 'SpotColor';
      return { kind: 'spot', spotName };
    }
    if (first === PDFName.of('ICCBased')) {
      const iccObj = doc.context.lookup(resolved.get(1));
      if (iccObj instanceof PDFRawStream) {
        const nObj = iccObj.dict.get(PDFName.of('N'));
        const n = nObj instanceof PDFNumber ? nObj.asNumber() : 0;
        if (n === 1) return { kind: 'gray' };
        if (n === 3) return { kind: 'rgb' };
        if (n === 4) return { kind: 'cmyk' };
      }
    }
  }
  return { kind: 'other' };
}

/**
 * Designer 2: Colour Preflight — audits RGB, CMYK, Grayscale, and Spot/Separation objects per page
 * and flags RGB images/objects before sending to a CMYK offset print shop.
 */
export async function executeColorPreflight(
  op: Extract<DesignerToolOperation, { readonly tool: 'color-preflight' }>,
  sourceBuffers: Readonly<Record<DocumentId, ArrayBuffer>>,
  onProgress: ProgressCallback,
): Promise<{ readonly artifacts: readonly OutputArtifact[]; readonly extractedText: string; readonly pages: readonly PageColorAuditEntry[] }> {
  onProgress(10, 'auditing-color-spaces');
  const doc = await PDFDocument.load(getBytes(sourceBuffers, op.documentId), { ignoreEncryption: true, updateMetadata: false, throwOnInvalidObject: false });
  const pages = doc.getPages();
  const auditRows: PageColorAuditEntry[] = [];

  for (let i = 0; i < pages.length; i += 1) {
    const page = pages[i];
    if (page === undefined) continue;
    let rgbImages = 0;
    let cmykImages = 0;
    let grayImages = 0;
    const spotSet = new Set<string>();

    const resources = page.node.lookupMaybe(PDFName.of('Resources'), PDFDict);
    const csDict = resources?.lookupMaybe(PDFName.of('ColorSpace'), PDFDict);
    if (csDict !== undefined) {
      for (const [, csVal] of csDict.entries()) {
        const cls = classifyColorSpaceObj(doc, csVal);
        if (cls.kind === 'spot' && cls.spotName !== undefined) spotSet.add(cls.spotName);
      }
    }

    const xObjs = resources?.lookupMaybe(PDFName.of('XObject'), PDFDict);
    if (xObjs !== undefined) {
      for (const [, xRef] of xObjs.entries()) {
        const xStream = doc.context.lookup(xRef);
        if (!(xStream instanceof PDFRawStream)) continue;
        if (xStream.dict.get(PDFName.of('Subtype')) !== PDFName.of('Image')) continue;
        const cls = classifyColorSpaceObj(doc, xStream.dict.get(PDFName.of('ColorSpace')));
        if (cls.kind === 'rgb') rgbImages += 1;
        else if (cls.kind === 'cmyk') cmykImages += 1;
        else if (cls.kind === 'gray') grayImages += 1;
        else if (cls.kind === 'spot' && cls.spotName !== undefined) spotSet.add(cls.spotName);
      }
    }

    // Inspect content stream vector operators (rg/RG = RGB, k/K = CMYK)
    let streamTxt = '';
    const contentsObj = page.node.get(PDFName.of('Contents'));
    if (contentsObj instanceof PDFRef) {
      const s = doc.context.lookup(contentsObj);
      if (s instanceof PDFRawStream) streamTxt = decodeStreamLatin1(s);
    } else if (contentsObj instanceof PDFArray) {
      const parts: string[] = [];
      for (let k = 0; k < contentsObj.size(); k += 1) {
        const s = doc.context.lookup(contentsObj.get(k));
        if (s instanceof PDFRawStream) parts.push(decodeStreamLatin1(s));
      }
      streamTxt = parts.join(' ');
    }

    const hasRgbVectors = /\b(?:rg|RG)\b/.test(streamTxt);
    const hasCmykVectors = /\b(?:k|K)\b/.test(streamTxt);
    auditRows.push({
      pageNumber: i + 1,
      rgbImages,
      cmykImages,
      grayImages,
      spotColors: Array.from(spotSet),
      hasRgbVectors,
      hasCmykVectors,
    });
    onProgress(15 + Math.round(((i + 1) / Math.max(1, pages.length)) * 75), 'auditing-color-spaces');
  }

  const totalRgbImages = auditRows.reduce((s, r) => s + r.rgbImages, 0);
  const totalRgbVectorPages = auditRows.filter((r) => r.hasRgbVectors).length;
  const totalSpots = Array.from(new Set(auditRows.flatMap((r) => r.spotColors)));

  const mdLines = [
    '# Colour Preflight Report (RGB / CMYK / Spot)',
    totalRgbImages > 0 || totalRgbVectorPages > 0
      ? `⚠ **Print Warning:** Found ${String(totalRgbImages)} RGB image(s) and ${String(totalRgbVectorPages)} page(s) with RGB vector colours — convert to CMYK before offset printing.`
      : '✓ **Print Ready:** No RGB images or RGB vector colour operators detected.',
    totalSpots.length > 0 ? `Spot / Pantone Inks Detected: ${totalSpots.join(', ')}` : 'Spot / Separation Inks: None',
    '',
  ];
  const csvLines = ['Page,RGB Images,CMYK Images,Gray Images,RGB Vectors,CMYK Vectors,Spot Colors'];
  for (const r of auditRows) {
    const spots = r.spotColors.join('; ') || 'None';
    mdLines.push(
      `- **Page ${String(r.pageNumber)}:** RGB img=${String(r.rgbImages)}, CMYK img=${String(r.cmykImages)}, Gray img=${String(r.grayImages)} | Vectors: ${r.hasRgbVectors ? 'RGB ' : ''}${r.hasCmykVectors ? 'CMYK' : ''}${!r.hasRgbVectors && !r.hasCmykVectors ? 'None' : ''} | Spot: ${spots}`,
    );
    csvLines.push(
      [String(r.pageNumber), String(r.rgbImages), String(r.cmykImages), String(r.grayImages), r.hasRgbVectors ? 'Yes' : 'No', r.hasCmykVectors ? 'Yes' : 'No', escapeCsvCell(spots)].join(','),
    );
  }

  const reportMd = mdLines.join('\n');
  const csvBytes = new TextEncoder().encode(`\uFEFF${csvLines.join('\n')}`);
  onProgress(100, 'done');
  return {
    pages: auditRows,
    extractedText: reportMd,
    artifacts: [
      { fileName: sanitizeFileName(`${op.outputBaseName}-color-preflight`, '.csv'), mimeType: 'text/csv', byteLength: csvBytes.byteLength, buffer: toIndependentBuffer(csvBytes) },
    ],
  };
}

export interface InspectedFontEntry {
  readonly baseFont: string;
  readonly cleanName: string;
  readonly subtype: string;
  readonly embedded: boolean;
  readonly subset: boolean;
  readonly encoding: string;
}

const STANDARD_14_FONTS = new Set([
  'Helvetica', 'Helvetica-Bold', 'Helvetica-Oblique', 'Helvetica-BoldOblique',
  'Times-Roman', 'Times-Bold', 'Times-Italic', 'Times-BoldItalic',
  'Courier', 'Courier-Bold', 'Courier-Oblique', 'Courier-BoldOblique',
  'Symbol', 'ZapfDingbats',
]);

/**
 * Designer 3: Font Inspector — enumerates every PDF font dictionary and reports subtype,
 * embedded status, subset tag (ABCDEF+ prefix), encoding, and print-shop readiness.
 */
export async function executeFontInspector(
  op: Extract<DesignerToolOperation, { readonly tool: 'font-inspector' }>,
  sourceBuffers: Readonly<Record<DocumentId, ArrayBuffer>>,
  onProgress: ProgressCallback,
): Promise<{ readonly artifacts: readonly OutputArtifact[]; readonly extractedText: string; readonly fonts: readonly InspectedFontEntry[] }> {
  onProgress(15, 'inspecting-fonts');
  const doc = await PDFDocument.load(getBytes(sourceBuffers, op.documentId), { ignoreEncryption: true, updateMetadata: false, throwOnInvalidObject: false });

  const fontMap = new Map<string, InspectedFontEntry>();

  for (const [, obj] of doc.context.enumerateIndirectObjects()) {
    if (!(obj instanceof PDFDict)) continue;
    if (obj.get(PDFName.of('Type')) !== PDFName.of('Font')) continue;

    const subObj = obj.get(PDFName.of('Subtype'));
    const subtype = subObj instanceof PDFName ? subObj.decodeText() : 'Unknown';
    if (subtype === 'CIDFontType0' || subtype === 'CIDFontType2') continue;
    const baseObj = obj.get(PDFName.of('BaseFont'));
    const baseFont = baseObj instanceof PDFName ? baseObj.decodeText() : 'UnnamedFont';
    const subset = /^[A-Z]{6}\+/.test(baseFont);
    const cleanName = subset ? baseFont.slice(7) : baseFont;

    const encObj = obj.get(PDFName.of('Encoding'));
    const encoding = encObj instanceof PDFName ? encObj.decodeText() : encObj !== undefined ? 'Custom' : 'Built-in';

    let descriptor = obj.lookupMaybe(PDFName.of('FontDescriptor'), PDFDict);
    if (descriptor === undefined) {
      // Check Type0 DescendantFonts[0] -> FontDescriptor
      const descArr = obj.lookupMaybe(PDFName.of('DescendantFonts'), PDFArray);
      if (descArr !== undefined && descArr.size() > 0) {
        const cidFont = descArr.lookupMaybe(0, PDFDict);
        descriptor = cidFont?.lookupMaybe(PDFName.of('FontDescriptor'), PDFDict);
      }
    }

    const embedded =
      descriptor !== undefined
        ? descriptor.has(PDFName.of('FontFile')) ||
          descriptor.has(PDFName.of('FontFile2')) ||
          descriptor.has(PDFName.of('FontFile3'))
        : false;

    const key = `${baseFont}|${subtype}`;
    if (!fontMap.has(key)) {
      fontMap.set(key, { baseFont, cleanName, subtype, embedded, subset, encoding });
    }
  }

  const fonts = Array.from(fontMap.values()).sort((a, b) => a.cleanName.localeCompare(b.cleanName));
  const unembeddedCount = fonts.filter((f) => !f.embedded).length;

  const mdLines = [
    `# Font Inspector Report (${String(fonts.length)} font(s) found)`,
    unembeddedCount === 0
      ? '✓ All fonts in this PDF include embedded font programs.'
      : `⚠ ${String(unembeddedCount)} font(s) are NOT embedded (standard or system fallback fonts may shift at print shops).`,
    '',
  ];
  const csvLines = ['Font Name,Raw BaseFont,Subtype,Embedded,Subset,Encoding,Sample'];

  for (const f of fonts) {
    const isStd14 = STANDARD_14_FONTS.has(f.cleanName);
    const status = f.embedded ? 'Embedded' : isStd14 ? 'Standard-14 (Not Embedded)' : 'NOT EMBEDDED';
    const subsetLabel = f.subset ? 'Subset' : 'Full';
    const sample = 'AaBbCc 0123 — أبجد هوز';
    mdLines.push(`- **${f.cleanName}** (${f.subtype}) — **${status}** · ${subsetLabel} · Encoding: ${f.encoding} · Sample: ${sample}`);
    csvLines.push(
      [escapeCsvCell(f.cleanName), escapeCsvCell(f.baseFont), escapeCsvCell(f.subtype), f.embedded ? 'Yes' : 'No', subsetLabel, escapeCsvCell(f.encoding), escapeCsvCell(sample)].join(','),
    );
  }

  const reportMd = mdLines.join('\n');
  const csvBytes = new TextEncoder().encode(`\uFEFF${csvLines.join('\n')}`);
  onProgress(100, 'done');
  return {
    fonts,
    extractedText: reportMd,
    artifacts: [
      { fileName: sanitizeFileName(`${op.outputBaseName}-fonts`, '.csv'), mimeType: 'text/csv', byteLength: csvBytes.byteLength, buffer: toIndependentBuffer(csvBytes) },
    ],
  };
}

/**
 * Designer 4: Export to SVG (editable in Figma/Illustrator via MuPDF DocumentWriter)
 * or Transparent-Background PNG (alpha = true via MuPDF toPixmap).
 */
export async function executeExportSvgPng(
  op: Extract<DesignerToolOperation, { readonly tool: 'export-svg-png' }>,
  sourceBuffers: Readonly<Record<DocumentId, ArrayBuffer>>,
  onProgress: ProgressCallback,
): Promise<readonly OutputArtifact[]> {
  onProgress(10, 'loading-mupdf-exporter');
  const bytes = getBytes(sourceBuffers, op.documentId);
  const mupdf = await loadMuPdfWasm();
  const doc = mupdf.PDFDocument.openDocument(bytes, 'application/pdf');
  const numPages = doc.countPages();

  let targetIndices: number[];
  if (op.pageRangeExpr.trim().length > 0) {
    const groups = parseRangeExpression(op.pageRangeExpr, numPages);
    const flat = groups.flat();
    targetIndices = flat.length > 0 ? flat : Array.from({ length: numPages }, (_, i) => i);
  } else {
    targetIndices = Array.from({ length: numPages }, (_, i) => i);
  }

  const exportedEntries: { readonly name: string; readonly bytes: Uint8Array; readonly mime: 'image/svg+xml' | 'image/png' }[] = [];
  const scale = op.dpi / 72;

  try {
    for (let idx = 0; idx < targetIndices.length; idx += 1) {
      const p0 = targetIndices[idx];
      if (p0 === undefined) continue;
      const page = doc.loadPage(p0);
      try {
        const bounds = page.getBounds();
        const pageW = Math.max(1, bounds[2] - bounds[0]);
        const pageH = Math.max(1, bounds[3] - bounds[1]);
        const pageTag = String(p0 + 1).padStart(3, '0');

        if (op.format === 'svg') {
          let svgString = '';
          if (
            mupdf.Buffer !== undefined &&
            mupdf.DocumentWriter !== undefined &&
            typeof page.run === 'function'
          ) {
            const buf = new mupdf.Buffer();
            const writer = new mupdf.DocumentWriter(buf, 'svg', '');
            try {
              const dev = writer.beginPage(bounds);
              page.run(dev, mupdf.Matrix.identity ?? [1, 0, 0, 1, 0, 0]);
              writer.endPage();
              writer.close();
              svgString = buf.asString();
            } finally {
              writer.destroy();
              buf.destroy();
            }
          }
          if (svgString.trim().length === 0) {
            // Safe fallback wrapping crisp transparent PNG inside SVG viewport
            const clamped = clampCanvasDimensions(pageW * scale, pageH * scale);
            const effScale = clamped.scaleFactor < 1 ? scale * clamped.scaleFactor : scale;
            const pm = page.toPixmap(mupdf.Matrix.scale(effScale, effScale), mupdf.ColorSpace.DeviceRGB, true, true);
            try {
              const pngBytes = new Uint8Array(pm.asPNG());
              svgString = `<svg xmlns="http://www.w3.org/2000/svg" width="${String(Math.round(pageW))}" height="${String(Math.round(pageH))}" viewBox="0 0 ${String(Math.round(pageW))} ${String(Math.round(pageH))}"><image width="100%" height="100%" href="data:image/png;base64,${bytesToBase64(pngBytes)}" /></svg>`;
            } finally {
              pm.destroy();
            }
          }
          exportedEntries.push({
            name: sanitizeZipEntryName(`${op.outputBaseName}_page_${pageTag}.svg`),
            bytes: new TextEncoder().encode(svgString),
            mime: 'image/svg+xml',
          });
        } else {
          // True Transparent-Background PNG (alpha = true!)
          const clamped = clampCanvasDimensions(pageW * scale, pageH * scale);
          const effScale = clamped.scaleFactor < 1 ? scale * clamped.scaleFactor : scale;
          const pm = page.toPixmap(mupdf.Matrix.scale(effScale, effScale), mupdf.ColorSpace.DeviceRGB, true, true);
          try {
            const pngBytes = new Uint8Array(pm.asPNG());
            exportedEntries.push({
              name: sanitizeZipEntryName(`${op.outputBaseName}_page_${pageTag}_transparent.png`),
              bytes: pngBytes,
              mime: 'image/png',
            });
          } finally {
            pm.destroy();
          }
        }
      } finally {
        page.destroy();
      }
      onProgress(15 + Math.round(((idx + 1) / Math.max(1, targetIndices.length)) * 75), 'exporting-graphics');
    }
  } finally {
    doc.destroy();
  }

  if (exportedEntries.length === 1) {
    const only = exportedEntries[0];
    if (only === undefined) throw new PdfToolboxDomainError('EMPTY_PAGE_SELECTION', 'No pages exported.');
    onProgress(100, 'done');
    return [{ fileName: only.name, mimeType: only.mime, byteLength: only.bytes.byteLength, buffer: toIndependentBuffer(only.bytes) }];
  }

  const zipInput: Zippable = {};
  for (const item of exportedEntries) {
    zipInput[item.name] = [item.bytes, { level: item.mime === 'image/svg+xml' ? 6 : 0 }];
  }
  const zipBytes = zipSync(zipInput);
  onProgress(100, 'done');
  return [
    {
      fileName: sanitizeFileName(`${op.outputBaseName}_${op.format}`, '.zip'),
      mimeType: 'application/zip',
      byteLength: zipBytes.byteLength,
      buffer: toIndependentBuffer(zipBytes),
    },
  ];
}

export function computeStepRepeatGrid(
  sheetW: number,
  sheetH: number,
  cardW: number,
  cardH: number,
  marginPt: number,
  gapPt: number,
): { readonly cols: number; readonly rows: number; readonly totalPerSheet: number } {
  const availW = Math.max(1, sheetW - marginPt * 2);
  const availH = Math.max(1, sheetH - marginPt * 2);
  const cols = Math.max(1, Math.floor((availW + gapPt) / Math.max(1, cardW + gapPt)));
  const rows = Math.max(1, Math.floor((availH + gapPt) / Math.max(1, cardH + gapPt)));
  return { cols, rows, totalPerSheet: cols * rows };
}

/**
 * Designer 5: Step-and-Repeat Imposition — tiles a business card or label onto A4 or SRA3
 * as many times as fits with crisp cut crop marks around every tile.
 */
export async function executeStepAndRepeat(
  op: Extract<DesignerToolOperation, { readonly tool: 'step-and-repeat' }>,
  sourceBuffers: Readonly<Record<DocumentId, ArrayBuffer>>,
  onProgress: ProgressCallback,
): Promise<{ readonly artifacts: readonly OutputArtifact[]; readonly extractedText: string }> {
  onProgress(10, 'calculating-imposition-grid');
  const srcDoc = await PDFDocument.load(getBytes(sourceBuffers, op.documentId), { updateMetadata: false });
  const srcPages = srcDoc.getPages();
  const targetIdx = Math.max(0, Math.min(srcPages.length - 1, op.sourcePageNumber - 1));
  const srcPage = srcPages[targetIdx];
  if (srcPage === undefined) throw new PdfToolboxDomainError('INVALID_PAGE_RANGE', 'Source page does not exist.');

  if (!srcPage.node.has(PDFName.of('Contents'))) {
    srcPage.drawRectangle({ x: 0, y: 0, width: 0, height: 0, opacity: 0 });
  }

  const outDoc = await PDFDocument.create();
  const [embedded] = await outDoc.embedPages([srcPage]);
  if (embedded === undefined) throw new PdfToolboxDomainError('UNKNOWN_PROCESSING_ERROR', 'Failed to embed artwork page.');

  const baseSheet = op.sheetSize === 'SRA3' ? SRA3_SIZE_PT : PageSizes.A4;
  const marginPt = 10 * MM_TO_PT;
  const gapPt = Math.max(0, Math.min(15, op.gapMm)) * MM_TO_PT;

  // Automatically pick portrait vs landscape sheet orientation that fits the MOST cards!
  const portraitGrid = computeStepRepeatGrid(baseSheet[0], baseSheet[1], embedded.width, embedded.height, marginPt, gapPt);
  const landscapeGrid = computeStepRepeatGrid(baseSheet[1], baseSheet[0], embedded.width, embedded.height, marginPt, gapPt);
  const useLandscape = landscapeGrid.totalPerSheet > portraitGrid.totalPerSheet;
  const sheetW = useLandscape ? baseSheet[1] : baseSheet[0];
  const sheetH = useLandscape ? baseSheet[0] : baseSheet[1];
  const grid = useLandscape ? landscapeGrid : portraitGrid;

  const sheet = outDoc.addPage([sheetW, sheetH]);
  const totalGridW = grid.cols * embedded.width + (grid.cols - 1) * gapPt;
  const totalGridH = grid.rows * embedded.height + (grid.rows - 1) * gapPt;
  const startX = (sheetW - totalGridW) / 2;
  const startY = (sheetH - totalGridH) / 2;

  const markLen = 3.5 * MM_TO_PT;
  const markColor = rgb(0.1, 0.1, 0.1);

  for (let r = 0; r < grid.rows; r += 1) {
    for (let c = 0; c < grid.cols; c += 1) {
      const x = startX + c * (embedded.width + gapPt);
      const y = startY + r * (embedded.height + gapPt);
      sheet.drawPage(embedded, { x, y, width: embedded.width, height: embedded.height });

      if (op.drawCropMarks) {
        const xR = x + embedded.width;
        const yT = y + embedded.height;
        const cornerSegments: readonly (readonly [number, number, number, number])[] = [
          [x - markLen, y, x - 1.5, y], [x, y - markLen, x, y - 1.5],
          [xR + 1.5, y, xR + markLen, y], [xR, y - markLen, xR, y - 1.5],
          [x - markLen, yT, x - 1.5, yT], [x, yT + 1.5, x, yT + markLen],
          [xR + 1.5, yT, xR + markLen, yT], [xR, yT + 1.5, xR, yT + markLen],
        ];
        for (const [ax, ay, bx, by] of cornerSegments) {
          sheet.drawLine({ start: { x: ax, y: ay }, end: { x: bx, y: by }, thickness: 0.4, color: markColor });
        }
      }
    }
  }

  const saved = await outDoc.save({ useObjectStreams: true });
  onProgress(100, 'done');
  const summary = `Placed ${String(grid.totalPerSheet)} copies (${String(grid.cols)}×${String(grid.rows)}) on ${op.sheetSize} (${useLandscape ? 'Landscape' : 'Portrait'}) with ${String(op.gapMm)} mm gap.`;
  return {
    extractedText: summary,
    artifacts: [{ fileName: op.outputFileName, mimeType: 'application/pdf', byteLength: saved.byteLength, buffer: toIndependentBuffer(saved) }],
  };
}

export interface PaletteSwatch {
  readonly hex: string;
  readonly r: number;
  readonly g: number;
  readonly b: number;
  readonly percent: number;
}

/**
 * Quantizes an RGBA pixel buffer into the top distinct non-paper Hex colour swatches.
 */
export function extractDominantPaletteFromRgba(
  rgba: Uint8ClampedArray,
  maxColors = 8,
): readonly PaletteSwatch[] {
  const counts = new Map<number, { count: number; sumR: number; sumG: number; sumB: number }>();
  let coloredPixels = 0;

  for (let i = 0; i < rgba.length; i += 4) {
    const r = rgba[i] ?? 255;
    const g = rgba[i + 1] ?? 255;
    const b = rgba[i + 2] ?? 255;
    // Skip near-pure white paper background (> 244 on all channels)
    if (r > 244 && g > 244 && b > 244) continue;
    coloredPixels += 1;

    // 4-bit per channel quantization (4096 buckets)
    const key = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
    const prev = counts.get(key);
    if (prev === undefined) {
      counts.set(key, { count: 1, sumR: r, sumG: g, sumB: b });
    } else {
      prev.count += 1;
      prev.sumR += r;
      prev.sumG += g;
      prev.sumB += b;
    }
  }

  if (coloredPixels === 0) return [];

  const sorted = Array.from(counts.values()).sort((a, b) => b.count - a.count);
  const selected: { readonly r: number; readonly g: number; readonly b: number; readonly count: number }[] = [];

  for (const bucket of sorted) {
    if (selected.length >= maxColors) break;
    const r = Math.round(bucket.sumR / bucket.count);
    const g = Math.round(bucket.sumG / bucket.count);
    const b = Math.round(bucket.sumB / bucket.count);
    // Keep colours visually distinct (Euclidean RGB distance >= 32)
    const tooClose = selected.some((s) => Math.hypot(s.r - r, s.g - g, s.b - b) < 32);
    if (!tooClose) {
      selected.push({ r, g, b, count: bucket.count });
    }
  }

  const toHex = (n: number): string => n.toString(16).padStart(2, '0');
  return selected.map((s) => ({
    hex: `#${toHex(s.r)}${toHex(s.g)}${toHex(s.b)}`,
    r: s.r,
    g: s.g,
    b: s.b,
    percent: Number(((s.count / coloredPixels) * 100).toFixed(1)),
  }));
}

/**
 * Designer 6: Pull the Colour Palette from a Page — extracts dominant Hex colours,
 * exports a copyable CSS custom-properties file AND a visual Swatch Card PDF!
 */
export async function executeExtractPalette(
  op: Extract<DesignerToolOperation, { readonly tool: 'extract-palette' }>,
  sourceBuffers: Readonly<Record<DocumentId, ArrayBuffer>>,
  onProgress: ProgressCallback,
): Promise<{ readonly artifacts: readonly OutputArtifact[]; readonly extractedText: string; readonly swatches: readonly PaletteSwatch[] }> {
  onProgress(15, 'rasterizing-page-for-palette');
  const session = await openMuPdfRasterSession(getBytes(sourceBuffers, op.documentId));
  let swatches: readonly PaletteSwatch[] = [];
  const safeIdx = Math.max(0, Math.min(session.numPages - 1, op.pageNumber - 1));

  try {
    const rendered = session.renderPageRgba(safeIdx, 1);
    swatches = extractDominantPaletteFromRgba(rendered.rgba, Math.max(4, Math.min(12, op.maxColors)));
  } finally {
    session.destroy();
  }

  if (swatches.length === 0) {
    throw new PdfToolboxDomainError('EMPTY_PAGE_SELECTION', 'No non-white colour pixels were found on the selected page.');
  }

  onProgress(65, 'building-swatch-card');
  const cardDoc = await PDFDocument.create();
  const font = await cardDoc.embedFont(StandardFonts.Helvetica);
  const bold = await cardDoc.embedFont(StandardFonts.HelveticaBold);
  const page = cardDoc.addPage(PageSizes.A4);
  const { width, height } = page.getSize();

  page.drawText(`Extracted Colour Palette — Page ${String(safeIdx + 1)}`, {
    x: 48,
    y: height - 64,
    size: 18,
    font: bold,
    color: rgb(0.08, 0.14, 0.24),
  });

  let y = height - 116;
  const cssLines = [':root {'];
  const summaryLines = [`# Page ${String(safeIdx + 1)} Colour Palette`, ''];

  swatches.forEach((sw, idx) => {
    cssLines.push(`  --pdf-color-${String(idx + 1)}: ${sw.hex}; /* rgb(${String(sw.r)}, ${String(sw.g)}, ${String(sw.b)}) — ${String(sw.percent)}% */`);
    summaryLines.push(`- **${sw.hex.toUpperCase()}** · rgb(${String(sw.r)}, ${String(sw.g)}, ${String(sw.b)}) · ${String(sw.percent)}%`);

    if (y >= 72) {
      page.drawRectangle({
        x: 48,
        y: y - 16,
        width: 58,
        height: 36,
        color: rgb(sw.r / 255, sw.g / 255, sw.b / 255),
        borderColor: rgb(0.7, 0.75, 0.82),
        borderWidth: 0.7,
      });
      page.drawText(sw.hex.toUpperCase(), { x: 122, y: y + 4, size: 13, font: bold, color: rgb(0.1, 0.14, 0.22) });
      page.drawText(`RGB(${String(sw.r)}, ${String(sw.g)}, ${String(sw.b)})   •   ${String(sw.percent)}% of ink area`, {
        x: 122,
        y: y - 11,
        size: 10,
        font,
        color: rgb(0.32, 0.38, 0.48),
      });
      page.drawLine({ start: { x: 48, y: y - 24 }, end: { x: width - 48, y: y - 24 }, thickness: 0.4, color: rgb(0.86, 0.88, 0.92) });
      y -= 52;
    }
  });
  cssLines.push('}');

  const cardBytes = await cardDoc.save({ useObjectStreams: true });
  const cssBytes = new TextEncoder().encode(cssLines.join('\n'));
  onProgress(100, 'done');

  return {
    swatches,
    extractedText: summaryLines.join('\n'),
    artifacts: [
      { fileName: sanitizeFileName(`${op.outputBaseName}-palette-card`, '.pdf'), mimeType: 'application/pdf', byteLength: cardBytes.byteLength, buffer: toIndependentBuffer(cardBytes) },
      { fileName: sanitizeFileName(`${op.outputBaseName}-palette`, '.css'), mimeType: 'text/css', byteLength: cssBytes.byteLength, buffer: toIndependentBuffer(cssBytes) },
    ],
  };
}
