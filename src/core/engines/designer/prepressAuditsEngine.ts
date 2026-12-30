import { createAnyTextWriter } from '../../utils/anyTextWriter';
import { zipSync, type Zippable } from 'fflate';
import { safeUnzlibSync } from '../../utils/safeInflate';
import {
  PDFArray,
  type PDFDict,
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
import { openLocalPdfJsDocument } from '../../rendering/pdfjsLoader';
import type { DocumentId, OutputArtifact } from '../../types';
import type { DesignerToolOperation, SeparationPlate } from '../../types.designer';
import {
  containsArabicScript,
  getLocalIsoDate,
  sanitizeFileName,
  sanitizeZipEntryName,
} from '../../utils/securityUtils';
import { escapeCsvCell } from '../campus/extractionEngine';
import { encodeRgbaBuffer, openMuPdfRasterSession } from '../raster/mupdfRasterizer';
import type { ProgressCallback } from '../structural/structuralEngine';
import { executeColorPreflight, executeFontInspector } from './designerPrintEngine';
import { savePdfClean } from '../../utils/pdfCleanSave';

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

function readRectBox(dict: PDFDict, key: string): readonly [number, number, number, number] | null {
  const arr = dict.lookupMaybe(PDFName.of(key), PDFArray);
  if (arr === undefined || arr.size() < 4) return null;
  const nums = [0, 1, 2, 3].map((i) => {
    const obj = arr.get(i);
    return obj instanceof PDFNumber ? obj.asNumber() : 0;
  });
  return [nums[0] ?? 0, nums[1] ?? 0, nums[2] ?? 0, nums[3] ?? 0];
}

function getPageStreamText(doc: PDFDocument, page: ReturnType<PDFDocument['getPage']>): string {
  const decode = (s: PDFRawStream): string => {
    try {
      const filter = s.dict.get(PDFName.of('Filter'));
      const raw = filter === PDFName.of('FlateDecode') ? safeUnzlibSync(s.contents) : s.contents;
      return new TextDecoder('latin1').decode(raw);
    } catch {
      return '';
    }
  };
  const contentsObj = page.node.get(PDFName.of('Contents'));
  if (contentsObj instanceof PDFRef) {
    const s = doc.context.lookup(contentsObj);
    return s instanceof PDFRawStream ? decode(s) : '';
  }
  if (contentsObj instanceof PDFArray) {
    const out: string[] = [];
    for (let i = 0; i < contentsObj.size(); i += 1) {
      const s = doc.context.lookup(contentsObj.get(i));
      if (s instanceof PDFRawStream) out.push(decode(s));
    }
    return out.join(' ');
  }
  return '';
}

export interface PageBoxReportRow {
  readonly pageNumber: number;
  readonly mediaMm: string;
  readonly cropMm: string;
  readonly trimMm: string;
  readonly bleedMm: string;
  readonly hasTrimBox: boolean;
  readonly hasBleedBox: boolean;
}

/**
 * Designer 21: Inspect Page Boxes Visually — overlays MediaBox (grey), CropBox (blue),
 * BleedBox (amber), and TrimBox (green) directly on every page, flags multipage box
 * inconsistencies, and exports a CSV geometry table!
 */
export async function executePageBoxInspector(
  op: Extract<DesignerToolOperation, { readonly tool: 'page-box-inspector' }>,
  sourceBuffers: Readonly<Record<DocumentId, ArrayBuffer>>,
  onProgress: ProgressCallback,
): Promise<{ readonly artifacts: readonly OutputArtifact[]; readonly extractedText: string; readonly rows: readonly PageBoxReportRow[]; readonly consistent: boolean }> {
  onProgress(15, 'inspecting-page-boxes');
  const doc = await PDFDocument.load(getBytes(sourceBuffers, op.documentId), { updateMetadata: false });
  const font = await doc.embedFont(StandardFonts.HelveticaBold);
  const pages = doc.getPages();
  const rows: PageBoxReportRow[] = [];

  const fmtDims = (box: readonly [number, number, number, number] | null): string => {
    if (box === null) return 'Not set';
    const w = Math.abs(box[2] - box[0]) * PT_TO_MM;
    const h = Math.abs(box[3] - box[1]) * PT_TO_MM;
    return `${w.toFixed(1)}×${h.toFixed(1)} mm`;
  };

  for (let i = 0; i < pages.length; i += 1) {
    const page = pages[i];
    if (page === undefined) continue;
    const media = readRectBox(page.node, 'MediaBox') ?? [0, 0, page.getWidth(), page.getHeight()];
    const crop = readRectBox(page.node, 'CropBox');
    const bleed = readRectBox(page.node, 'BleedBox');
    const trim = readRectBox(page.node, 'TrimBox');

    rows.push({
      pageNumber: i + 1,
      mediaMm: fmtDims(media),
      cropMm: fmtDims(crop),
      trimMm: fmtDims(trim),
      bleedMm: fmtDims(bleed),
      hasTrimBox: trim !== null,
      hasBleedBox: bleed !== null,
    });

    const drawBox = (box: readonly [number, number, number, number], col: ReturnType<typeof rgb>, dashed: boolean): void => {
      page.drawRectangle({
        x: box[0] + 0.5,
        y: box[1] + 0.5,
        width: Math.max(1, box[2] - box[0] - 1),
        height: Math.max(1, box[3] - box[1] - 1),
        borderColor: col,
        borderWidth: 1.2,
        ...(dashed ? { borderDashArray: [4, 2] } : {}),
      });
    };

    drawBox(media, rgb(0.45, 0.5, 0.58), false);
    if (crop !== null) drawBox(crop, rgb(0.01, 0.45, 0.78), true);
    if (bleed !== null) drawBox(bleed, rgb(0.85, 0.48, 0.04), true);
    if (trim !== null) drawBox(trim, rgb(0.04, 0.55, 0.35), false);

    page.drawRectangle({ x: 8, y: 8, width: Math.min(page.getWidth() - 16, 410), height: 16, color: rgb(0.98, 0.99, 1), borderColor: rgb(0.7, 0.76, 0.84), borderWidth: 0.5 });
    page.drawText(
      `p.${String(i + 1)} | Media:${fmtDims(media)} | Trim:${fmtDims(trim)} | Bleed:${fmtDims(bleed)}`,
      { x: 12, y: 12.5, size: 7.5, font, color: rgb(0.1, 0.16, 0.28) },
    );
    onProgress(20 + Math.round(((i + 1) / Math.max(1, pages.length)) * 75), 'annotating-boxes');
  }

  const uniqueMedia = new Set(rows.map((r) => r.mediaMm));
  const uniqueTrim = new Set(rows.map((r) => r.trimMm));
  const consistent = uniqueMedia.size <= 1 && uniqueTrim.size <= 1;

  const mdLines = [
    `# Page Box Geometry Audit (${String(rows.length)} page(s)) — ${consistent ? '✓ CONSISTENT' : '⚠ INCONSISTENT BOXES'}`,
    `- Distinct MediaBoxes: **${String(uniqueMedia.size)}** | Distinct TrimBoxes: **${String(uniqueTrim.size)}**`,
    '',
    ...rows.map((r) => `- **Page ${String(r.pageNumber)}:** Media \`${r.mediaMm}\` | Crop \`${r.cropMm}\` | Bleed \`${r.bleedMm}\` | Trim \`${r.trimMm}\``),
  ];
  const csvRows = [
    'Page,MediaBox,CropBox,BleedBox,TrimBox',
    ...rows.map((r) => [String(r.pageNumber), escapeCsvCell(r.mediaMm), escapeCsvCell(r.cropMm), escapeCsvCell(r.bleedMm), escapeCsvCell(r.trimMm)].join(',')),
  ];

  const savedPdf = await savePdfClean(doc);
  const csvBytes = new TextEncoder().encode(`\uFEFF${csvRows.join('\n')}`);
  onProgress(100, 'done');
  return {
    rows,
    consistent,
    extractedText: mdLines.join('\n'),
    artifacts: [
      { fileName: sanitizeFileName(`${op.outputBaseName}-page-boxes`, '.pdf'), mimeType: 'application/pdf', byteLength: savedPdf.byteLength, buffer: toIndependentBuffer(savedPdf) },
      { fileName: sanitizeFileName(`${op.outputBaseName}-page-boxes`, '.csv'), mimeType: 'text/csv', byteLength: csvBytes.byteLength, buffer: toIndependentBuffer(csvBytes) },
    ],
  };
}

export interface BleedEdgeCheckResult {
  readonly topHasInk: boolean;
  readonly bottomHasInk: boolean;
  readonly leftHasInk: boolean;
  readonly rightHasInk: boolean;
  readonly emptyEdges: readonly ('top' | 'bottom' | 'left' | 'right')[];
}

/**
 * Pure 4-edge pixel sampler checking whether artwork actually extends into the outer bleed band
 * (non-white pixels < 245 luma) rather than merely having empty white BleedBox space!
 */
export function sampleBleedEdgeCoverage(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  bandPx: number,
): BleedEdgeCheckResult {
  const b = Math.max(1, Math.min(Math.floor(Math.min(width, height) / 4), bandPx));
  const bandHasArtwork = (x0: number, y0: number, x1: number, y1: number): boolean => {
    let total = 0;
    let nonWhite = 0;
    for (let y = y0; y < y1; y += 1) {
      for (let x = x0; x < x1; x += 1) {
        const off = (y * width + x) * 4;
        const lum = 0.299 * (rgba[off] ?? 255) + 0.587 * (rgba[off + 1] ?? 255) + 0.114 * (rgba[off + 2] ?? 255);
        total += 1;
        if (lum < 245) nonWhite += 1;
      }
    }
    return total > 0 && nonWhite / total >= 0.03;
  };

  const topHasInk = bandHasArtwork(0, 0, width, b);
  const bottomHasInk = bandHasArtwork(0, height - b, width, height);
  const leftHasInk = bandHasArtwork(0, 0, b, height);
  const rightHasInk = bandHasArtwork(width - b, 0, width, height);
  const emptyEdges: ('top' | 'bottom' | 'left' | 'right')[] = [];
  if (!topHasInk) emptyEdges.push('top');
  if (!bottomHasInk) emptyEdges.push('bottom');
  if (!leftHasInk) emptyEdges.push('left');
  if (!rightHasInk) emptyEdges.push('right');
  return { topHasInk, bottomHasInk, leftHasInk, rightHasInk, emptyEdges };
}

/**
 * Designer 22: Check Actual Bleed Coverage — samples the outer bleed band on all 4 edges per page
 * and distinguishes genuine extended graphics from empty white bleed boxes!
 */
export async function executeBleedCoverageCheck(
  op: Extract<DesignerToolOperation, { readonly tool: 'bleed-coverage-check' }>,
  sourceBuffers: Readonly<Record<DocumentId, ArrayBuffer>>,
  onProgress: ProgressCallback,
): Promise<{ readonly artifacts: readonly OutputArtifact[]; readonly extractedText: string }> {
  onProgress(15, 'sampling-bleed-edges');
  const session = await openMuPdfRasterSession(getBytes(sourceBuffers, op.documentId));
  const bandMm = Math.max(1, Math.min(12, op.bleedBandMm));
  const scale = 1.5;
  const bandPx = Math.max(2, Math.round((bandMm / 25.4) * 72 * scale));
  const lines = [`# Actual Bleed Edge Coverage Check (${String(bandMm)} mm outer band)`, ''];
  const csv = ['Page,Top Edge,Bottom Edge,Left Edge,Right Edge,Empty Bleed Edges'];

  try {
    for (let i = 0; i < session.numPages; i += 1) {
      const r = session.renderPageRgba(i, scale);
      const res = sampleBleedEdgeCoverage(r.rgba, r.width, r.height, bandPx);
      const status = res.emptyEdges.length === 0 ? '✓ Artwork extends to all 4 edges' : `⚠ White/empty bleed on: ${res.emptyEdges.join(', ')}`;
      lines.push(`- **Page ${String(i + 1)}:** ${status}`);
      csv.push([String(i + 1), res.topHasInk ? 'Ink' : 'Empty', res.bottomHasInk ? 'Ink' : 'Empty', res.leftHasInk ? 'Ink' : 'Empty', res.rightHasInk ? 'Ink' : 'Empty', escapeCsvCell(res.emptyEdges.join('; '))].join(','));
      onProgress(20 + Math.round(((i + 1) / Math.max(1, session.numPages)) * 75), 'checking-bleed');
    }
  } finally {
    session.destroy();
  }

  const csvBytes = new TextEncoder().encode(`\uFEFF${csv.join('\n')}`);
  onProgress(100, 'done');
  return {
    extractedText: lines.join('\n'),
    artifacts: [{ fileName: sanitizeFileName(`${op.outputBaseName}-bleed-coverage`, '.csv'), mimeType: 'text/csv', byteLength: csvBytes.byteLength, buffer: toIndependentBuffer(csvBytes) }],
  };
}

/**
 * Pure CMYK plate separator converting an RGBA page buffer into a tinted single-plate preview!
 */
export function extractCmykPlateRgba(rgba: Uint8ClampedArray, plate: SeparationPlate): Uint8ClampedArray {
  const out = new Uint8ClampedArray(rgba.length);
  for (let i = 0; i < rgba.length; i += 4) {
    const r = (rgba[i] ?? 255) / 255;
    const g = (rgba[i + 1] ?? 255) / 255;
    const b = (rgba[i + 2] ?? 255) / 255;
    const k = 1 - Math.max(r, g, b);
    const inv = Math.max(1e-5, 1 - k);
    const c = (1 - r - k) / inv;
    const m = (1 - g - k) / inv;
    const y = (1 - b - k) / inv;

    if (plate === 'C') {
      out[i] = Math.round(255 * (1 - c));
      out[i + 1] = 255;
      out[i + 2] = 255;
    } else if (plate === 'M') {
      out[i] = 255;
      out[i + 1] = Math.round(255 * (1 - m));
      out[i + 2] = 255;
    } else if (plate === 'Y') {
      out[i] = 255;
      out[i + 1] = 255;
      out[i + 2] = Math.round(255 * (1 - y));
    } else {
      const kv = Math.round(255 * (1 - k));
      out[i] = kv;
      out[i + 1] = kv;
      out[i + 2] = kv;
    }
    out[i + 3] = 255;
  }
  return out;
}

/**
 * Designer 24: Preview Separations — renders individual C/M/Y/K plates onto a multi-page
 * separation proof PDF, lists any Spot/Separation inks detected in PDF dictionaries, and
 * warns honestly that browser CMYK separation is a raster approximation (not a RIP plate)!
 */
export async function executePlateSeparations(
  op: Extract<DesignerToolOperation, { readonly tool: 'plate-separations' }>,
  sourceBuffers: Readonly<Record<DocumentId, ArrayBuffer>>,
  onProgress: ProgressCallback,
): Promise<{ readonly artifacts: readonly OutputArtifact[]; readonly extractedText: string }> {
  onProgress(10, 'extracting-separation-plates');
  const bytes = getBytes(sourceBuffers, op.documentId);
  const colorAudit = await executeColorPreflight({ tool: 'color-preflight', documentId: op.documentId, outputBaseName: op.outputBaseName }, sourceBuffers, () => {});
  const spotPages = colorAudit.pages.filter((p) => p.spotColors.length > 0).map((p) => p.pageNumber);

  const session = await openMuPdfRasterSession(bytes);
  const outDoc = await PDFDocument.create();
  const bold = await outDoc.embedFont(StandardFonts.HelveticaBold);
  const plates = op.plates.length > 0 ? op.plates : (['C', 'M', 'Y', 'K'] as const);
  const targetIdx = Math.max(0, Math.min(session.numPages - 1, op.pageNumber - 1));

  try {
    const rendered = session.renderPageRgba(targetIdx, 1.5);
    for (let i = 0; i < plates.length; i += 1) {
      const plate = plates[i];
      if (plate === undefined) continue;
      const sepRgba = extractCmykPlateRgba(rendered.rgba, plate);
      const jpg = await encodeRgbaBuffer(sepRgba, rendered.width, rendered.height, 'image/jpeg', 0.88);
      const emb = await outDoc.embedJpg(jpg);
      const p = outDoc.addPage([rendered.pageWidthPt, rendered.pageHeightPt]);
      p.drawImage(emb, { x: 0, y: 0, width: rendered.pageWidthPt, height: rendered.pageHeightPt });
      p.drawRectangle({ x: 10, y: 10, width: 260, height: 18, color: rgb(0.98, 0.99, 1), borderColor: rgb(0.65, 0.72, 0.8), borderWidth: 0.6 });
      p.drawText(`Simulated Plate: ${plate} (Page ${String(targetIdx + 1)}) — Approx. Preview`, { x: 14, y: 15, size: 8.5, font: bold, color: rgb(0.1, 0.16, 0.28) });
      onProgress(20 + Math.round(((i + 1) / plates.length) * 75), 'building-plates');
    }
  } finally {
    session.destroy();
  }

  const saved = await savePdfClean(outDoc);
  const notes = [
    `# Separation Plates Preview (Page ${String(targetIdx + 1)}: ${plates.join(', ')})`,
    spotPages.length > 0
      ? `- ⚠ **Spot / Pantone Separations detected** on page(s): ${spotPages.join(', ')}. Spot plates cannot be simulated faithfully by RGB rasterization; verify on a print RIP.`
      : '- No Spot/Separation colour spaces detected.',
    '- ℹ Note: Process C/M/Y/K plate sheets are approximate browser previews, not ICC RIP separations.',
  ];
  onProgress(100, 'done');
  return {
    extractedText: notes.join('\n'),
    artifacts: [{ fileName: sanitizeFileName(`${op.outputBaseName}-plates-p${String(targetIdx + 1)}`, '.pdf'), mimeType: 'application/pdf', byteLength: saved.byteLength, buffer: toIndependentBuffer(saved) }],
  };
}

export interface HairlineStrokeHit {
  readonly pageNumber: number;
  readonly strokeWidthPt: number;
}

/**
 * Pure PDF content-stream parser finding vector line-width (`w`) operators below `minStrokePt`.
 */
export function scanContentStreamForHairlines(stream: string, minStrokePt: number): readonly number[] {
  const hits: number[] = [];
  const rx = /(?:^|\s)(\d*\.\d+|\d+)\s+w\b/g;
  let m = rx.exec(stream);
  while (m !== null) {
    const val = Number.parseFloat(m[1] ?? '1');
    if (Number.isFinite(val) && val > 0 && val < minStrokePt) {
      hits.push(Number(val.toFixed(3)));
    }
    m = rx.exec(stream);
  }
  return hits;
}

/**
 * Designer 26: Find Thin Lines (Hairline Finder) — scans content streams for strokes thinner than
 * `minStrokePt` (default 0.25 pt), stamps a callout banner on affected pages, and exports a CSV report!
 */
export async function executeHairlineFinder(
  op: Extract<DesignerToolOperation, { readonly tool: 'hairline-finder' }>,
  sourceBuffers: Readonly<Record<DocumentId, ArrayBuffer>>,
  onProgress: ProgressCallback,
): Promise<{ readonly artifacts: readonly OutputArtifact[]; readonly extractedText: string; readonly hits: readonly HairlineStrokeHit[] }> {
  onProgress(15, 'scanning-vector-strokes');
  const doc = await PDFDocument.load(getBytes(sourceBuffers, op.documentId), { updateMetadata: false });
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const pages = doc.getPages();
  const minPt = Math.max(0.05, Math.min(2.0, op.minStrokePt));
  const hits: HairlineStrokeHit[] = [];

  for (let i = 0; i < pages.length; i += 1) {
    const page = pages[i];
    if (page === undefined) continue;
    const stream = getPageStreamText(doc, page);
    const thinWidths = scanContentStreamForHairlines(stream, minPt);
    for (const w of thinWidths) hits.push({ pageNumber: i + 1, strokeWidthPt: w });

    if (thinWidths.length > 0) {
      const thinnest = Math.min(...thinWidths);
      page.drawRectangle({ x: 10, y: page.getHeight() - 28, width: Math.min(page.getWidth() - 20, 360), height: 18, color: rgb(0.99, 0.92, 0.92), borderColor: rgb(0.8, 0.1, 0.16), borderWidth: 0.9 });
      page.drawText(
        `HAIRLINE ALERT: ${String(thinWidths.length)} stroke(s) < ${String(minPt)} pt (min: ${String(thinnest)} pt)`,
        { x: 15, y: page.getHeight() - 22, size: 8.5, font: bold, color: rgb(0.7, 0.08, 0.12) },
      );
    }
    onProgress(20 + Math.round(((i + 1) / Math.max(1, pages.length)) * 75), 'auditing-strokes');
  }

  const mdLines = [
    `# Thin-Line / Hairline Audit (Minimum width: ${String(minPt)} pt)`,
    hits.length > 0
      ? `Found **${String(hits.length)}** hairline stroke operator(s) below ${String(minPt)} pt.`
      : `✓ No hairline vector strokes below ${String(minPt)} pt detected.`,
    '',
    ...hits.slice(0, 50).map((h, idx) => `- #${String(idx + 1)} **Page ${String(h.pageNumber)}:** \`${String(h.strokeWidthPt)} pt\``),
  ];
  const csvRows = ['Page,Stroke Width (pt)', ...hits.map((h) => `${String(h.pageNumber)},${String(h.strokeWidthPt)}`)];

  const proofPdf = await savePdfClean(doc);
  const csvBytes = new TextEncoder().encode(`\uFEFF${csvRows.join('\n')}`);
  onProgress(100, 'done');
  return {
    hits,
    extractedText: mdLines.join('\n'),
    artifacts: [
      { fileName: sanitizeFileName(`${op.outputBaseName}-hairlines-proof`, '.pdf'), mimeType: 'application/pdf', byteLength: proofPdf.byteLength, buffer: toIndependentBuffer(proofPdf) },
      { fileName: sanitizeFileName(`${op.outputBaseName}-hairlines`, '.csv'), mimeType: 'text/csv', byteLength: csvBytes.byteLength, buffer: toIndependentBuffer(csvBytes) },
    ],
  };
}

/**
 * Designer 27: Check Translated Layouts (Arabic vs English Editions) — compares page counts,
 * page dimensions, text overflow near trim edges, and text-box counts across Edition A & B!
 */
export async function executeTranslatedLayoutCheck(
  op: Extract<DesignerToolOperation, { readonly tool: 'translated-layout-check' }>,
  sourceBuffers: Readonly<Record<DocumentId, ArrayBuffer>>,
  onProgress: ProgressCallback,
): Promise<{ readonly artifacts: readonly OutputArtifact[]; readonly extractedText: string }> {
  onProgress(15, 'comparing-translated-editions');
  const bytesA = getBytes(sourceBuffers, op.documentAId);
  const bytesB = getBytes(sourceBuffers, op.documentBId);
  const docA = await openLocalPdfJsDocument(bytesA);
  const docB = await openLocalPdfJsDocument(bytesB);
  const findings: string[] = [];

  try {
    if (docA.numPages !== docB.numPages) {
      findings.push(`⚠ **Page Count Drift:** Edition A has ${String(docA.numPages)} page(s), Edition B has ${String(docB.numPages)} page(s).`);
    }
    const common = Math.min(docA.numPages, docB.numPages);
    for (let i = 0; i < common; i += 1) {
      const pA = await docA.getPage(i + 1);
      const pB = await docB.getPage(i + 1);
      try {
        const vpA = pA.getViewport({ scale: 1 });
        const vpB = pB.getViewport({ scale: 1 });
        if (Math.abs(vpA.width - vpB.width) > 3 || Math.abs(vpA.height - vpB.height) > 3) {
          findings.push(`⚠ **Page ${String(i + 1)} Size Mismatch:** A=${String(Math.round(vpA.width))}×${String(Math.round(vpA.height))}pt vs B=${String(Math.round(vpB.width))}×${String(Math.round(vpB.height))}pt.`);
        }
        const tcA = await pA.getTextContent();
        const tcB = await pB.getTextContent();
        const clippedB = tcB.items.filter((it) => {
          const x = it.transform?.[4] ?? 50;
          const y = it.transform?.[5] ?? 50;
          return x < 10 || x > vpB.width - 10 || y < 10 || y > vpB.height - 10;
        }).length;
        if (clippedB > 0) {
          findings.push(`⚠ **Page ${String(i + 1)} Edge Overflow (Edition B):** ${String(clippedB)} text run(s) sit within 10 pt of trim edge (possible clipped headline/caption).`);
        }
        const ratio = tcB.items.length / Math.max(1, tcA.items.length);
        if (tcA.items.length >= 10 && (ratio > 1.45 || ratio < 0.55)) {
          findings.push(`ℹ **Page ${String(i + 1)} Text Expansion/Contraction:** Edition A has ${String(tcA.items.length)} runs vs Edition B ${String(tcB.items.length)} runs — review line breaks.`);
        }
      } finally {
        pA.cleanup();
        pB.cleanup();
      }
      onProgress(20 + Math.round(((i + 1) / Math.max(1, common)) * 75), 'checking-translations');
    }
  } finally {
    await docA.destroy();
    await docB.destroy();
  }

  const md = [
    `# Translated Layout Comparison (Edition A vs Edition B)`,
    findings.length === 0 ? '✓ No page-count drift, dimension mismatches, or edge overflows detected.' : '',
    ...findings,
  ].join('\n');
  const outBytes = new TextEncoder().encode(`\uFEFF${md}`);
  onProgress(100, 'done');
  return {
    extractedText: md,
    artifacts: [{ fileName: sanitizeFileName(`${op.outputBaseName}-translation-audit`, '.md'), mimeType: 'text/markdown', byteLength: outBytes.byteLength, buffer: toIndependentBuffer(outBytes) }],
  };
}

/**
 * Designer 28: Extract Reusable Vector Artwork — exports the selected page region as an SVG
 * with an adjusted viewBox and reports embedded raster images or font dependencies explicitly!
 */
export async function executeExtractVectorRegion(
  op: Extract<DesignerToolOperation, { readonly tool: 'extract-vector-region' }>,
  sourceBuffers: Readonly<Record<DocumentId, ArrayBuffer>>,
  onProgress: ProgressCallback,
): Promise<{ readonly artifacts: readonly OutputArtifact[]; readonly extractedText: string }> {
  onProgress(15, 'extracting-vector-region');
  const bytes = getBytes(sourceBuffers, op.documentId);
  const session = await openMuPdfRasterSession(bytes);
  const pIdx = Math.max(0, Math.min(session.numPages - 1, op.regionBox.pageIndex));

  let rawSvg: string;
  let pageW: number;
  let pageH: number;
  try {
    rawSvg = session.renderPageSvg(pIdx);
    const rendered = session.renderPageRgba(pIdx, 0.25);
    pageW = rendered.pageWidthPt;
    pageH = rendered.pageHeightPt;
  } finally {
    session.destroy();
  }

  const vx = (op.regionBox.xRatio * pageW).toFixed(2);
  const vy = (op.regionBox.yRatio * pageH).toFixed(2);
  const vw = Math.max(10, op.regionBox.widthRatio * pageW).toFixed(2);
  const vh = Math.max(10, op.regionBox.heightRatio * pageH).toFixed(2);

  // Crop SVG cleanly via viewBox override while preserving all vector paths inside
  const croppedSvg = rawSvg.replace(
    /<svg([^>]*)>/i,
    (_full, attrs: string) => {
      const cleaned = attrs.replace(/\s*(?:viewBox|width|height)="[^"]*"/gi, '');
      return `<svg${cleaned} width="${vw}pt" height="${vh}pt" viewBox="${vx} ${vy} ${vw} ${vh}">`;
    },
  );

  const hasRasterImages = /<image\b/i.test(croppedSvg);
  const pathCount = (croppedSvg.match(/<path\b/gi) ?? []).length;
  const textCount = (croppedSvg.match(/<text\b/gi) ?? []).length;

  const svgBytes = new TextEncoder().encode(croppedSvg);
  const report = [
    `# Extracted Vector Region (Page ${String(pIdx + 1)}: ${vw}×${vh} pt)`,
    `- Vector \`<path>\` elements: **${String(pathCount)}**`,
    `- Live \`<text>\` nodes: **${String(textCount)}** (${textCount === 0 ? 'type is outlined or graphical' : 'check font dependencies when opening in Figma/Illustrator'})`,
    `- Embedded raster \`<image>\` content: **${hasRasterImages ? 'Yes (hybrid vector + raster)' : 'None (pure vector)'}**`,
  ].join('\n');
  onProgress(100, 'done');
  return {
    extractedText: report,
    artifacts: [{ fileName: sanitizeFileName(`${op.outputBaseName}-region-p${String(pIdx + 1)}`, '.svg'), mimeType: 'image/svg+xml', byteLength: svgBytes.byteLength, buffer: toIndependentBuffer(svgBytes) }],
  };
}

/**
 * Designer 30: Audit Typography — groups font families & sizes across the PDF, spots isolated
 * one-off styles, and checks Arabic glyph presence & font embedding status!
 */
export async function executeTypographyAudit(
  op: Extract<DesignerToolOperation, { readonly tool: 'typography-audit' }>,
  sourceBuffers: Readonly<Record<DocumentId, ArrayBuffer>>,
  onProgress: ProgressCallback,
): Promise<{ readonly artifacts: readonly OutputArtifact[]; readonly extractedText: string }> {
  onProgress(15, 'auditing-typography');
  const bytes = getBytes(sourceBuffers, op.documentId);
  const fontAudit = await executeFontInspector({ tool: 'font-inspector', documentId: op.documentId, outputBaseName: op.outputBaseName }, sourceBuffers, () => {});
  const jsDoc = await openLocalPdfJsDocument(bytes);
  const styleCounts = new Map<string, number>();
  let arabicRunCount = 0;

  try {
    const scanLimit = Math.min(jsDoc.numPages, 250);
    for (let i = 0; i < scanLimit; i += 1) {
      const p = await jsDoc.getPage(i + 1);
      try {
        const tc = await p.getTextContent();
        for (const it of tc.items) {
          const s = (it.str ?? '').trim();
          if (s.length === 0) continue;
          if (containsArabicScript(s)) arabicRunCount += 1;
          const tr = it.transform;
          const sz = tr !== undefined ? Math.round(Math.hypot(tr[2] ?? 0, tr[3] ?? 0) * 2) / 2 : 0;
          const fam = it.fontName ?? 'Unknown';
          const key = `${fam} @ ${String(sz)}pt`;
          styleCounts.set(key, (styleCounts.get(key) ?? 0) + 1);
        }
      } finally {
        p.cleanup();
      }
      onProgress(25 + Math.round(((i + 1) / Math.max(1, scanLimit)) * 70), 'grouping-styles');
    }
  } finally {
    await jsDoc.destroy();
  }

  const sortedStyles = Array.from(styleCounts.entries()).sort((a, b) => b[1] - a[1]);
  const isolated = sortedStyles.filter(([, count]) => count === 1);
  const unembedded = fontAudit.fonts.filter((f) => !f.embedded);

  const mdLines = [
    `# Typography & Arabic Glyph Audit (${String(fontAudit.fonts.length)} fonts · ${String(sortedStyles.length)} distinct style combinations)`,
    `- Unembedded fonts: **${String(unembedded.length)}** ${unembedded.length > 0 ? `(${unembedded.map((f) => f.baseFont).join(', ')})` : '✓ All embedded'}`,
    `- Arabic text runs detected: **${String(arabicRunCount)}**`,
    `- Isolated single-use styles (possible accidental formatting): **${String(isolated.length)}**`,
    '',
    '## Top Text Styles (Font @ Size)',
    ...sortedStyles.slice(0, 15).map(([k, c]) => `- \`${k}\`: ${String(c)} text run(s)`),
  ];
  const csvRows = [
    'Font Style,Run Count,Isolated Flag',
    ...sortedStyles.map(([k, c]) => [escapeCsvCell(k), String(c), c === 1 ? 'ISOLATED' : ''].join(',')),
  ];

  const csvBytes = new TextEncoder().encode(`\uFEFF${csvRows.join('\n')}`);
  onProgress(100, 'done');
  return {
    extractedText: mdLines.join('\n'),
    artifacts: [{ fileName: sanitizeFileName(`${op.outputBaseName}-typography`, '.csv'), mimeType: 'text/csv', byteLength: csvBytes.byteLength, buffer: toIndependentBuffer(csvBytes) }],
  };
}

/**
 * Designer 31: Create a Print Handoff Package — bundles the approved PDF, structured Job Ticket JSON,
 * printable Job Ticket PDF, colour/font inventory CSVs, and trim geometry report inside one clean press ZIP!
 */
export async function executePrintHandoffPackage(
  op: Extract<DesignerToolOperation, { readonly tool: 'print-handoff-package' }>,
  sourceBuffers: Readonly<Record<DocumentId, ArrayBuffer>>,
  onProgress: ProgressCallback,
): Promise<{ readonly artifacts: readonly OutputArtifact[]; readonly extractedText: string }> {
  onProgress(10, 'collecting-press-handoff-reports');
  const origBytes = getBytes(sourceBuffers, op.documentId);
  const [boxRes, colorRes, fontRes] = await Promise.all([
    executePageBoxInspector({ tool: 'page-box-inspector', documentId: op.documentId, outputBaseName: op.jobName || 'job' }, sourceBuffers, () => {}),
    executeColorPreflight({ tool: 'color-preflight', documentId: op.documentId, outputBaseName: op.jobName || 'job' }, sourceBuffers, () => {}),
    executeFontInspector({ tool: 'font-inspector', documentId: op.documentId, outputBaseName: op.jobName || 'job' }, sourceBuffers, () => {}),
  ]);

  const warnings: string[] = [];
  if (!boxRes.consistent) warnings.push('Page boxes differ across pages (check page-boxes.csv).');
  const unembedded = fontRes.fonts.filter((f) => !f.embedded);
  if (unembedded.length > 0) warnings.push(`${String(unembedded.length)} unembedded font(s) require substitution or embedding.`);
  const rgbPages = colorRes.pages.filter((p) => p.rgbImages > 0 || p.hasRgbVectors).length;
  if (rgbPages > 0) warnings.push(`${String(rgbPages)} page(s) contain RGB objects.`);

  const ticket = {
    jobName: op.jobName.trim() || op.fileName.replace(/\.pdf$/i, ''),
    clientName: op.clientName.trim() || '—',
    pressStock: op.pressStock.trim() || 'Coated 150 gsm (FOGRA39)',
    generatedDate: getLocalIsoDate(),
    approvedFile: op.fileName,
    pageCount: boxRes.rows.length,
    trimSizeFirstPage: boxRes.rows[0]?.trimMm ?? boxRes.rows[0]?.mediaMm ?? 'Unknown',
    fontsCount: fontRes.fonts.length,
    unresolvedWarnings: warnings,
  };

  // Render printable Job Ticket Cover PDF
  const ticketDoc = await PDFDocument.create();
  const font = await ticketDoc.embedFont(StandardFonts.Helvetica);
  const bold = await ticketDoc.embedFont(StandardFonts.HelveticaBold);
  const typed = await createAnyTextWriter(ticketDoc, [ticket.jobName, ticket.clientName, ticket.approvedFile, ticket.pressStock, ...warnings]);
  const p = ticketDoc.addPage(PageSizes.A4);
  const { width, height } = p.getSize();
  p.drawRectangle({ x: 0, y: height - 76, width, height: 76, color: rgb(0.05, 0.14, 0.26) });
  p.drawText('PRINT PRODUCTION HANDOFF TICKET', { x: 48, y: height - 42, size: 17, font: bold, color: rgb(1, 1, 1) });
  typed.write(p, `${ticket.jobName}  •  Client: ${ticket.clientName}  •  ${ticket.generatedDate}`, { x: 48, maxWidth: width - 96, y: height - 62, size: 10, font, color: rgb(0.84, 0.92, 1) });

  let y = height - 114;
  const rows: readonly [string, string][] = [
    ['Approved Artwork', ticket.approvedFile],
    ['Page Count', String(ticket.pageCount)],
    ['First-Page Trim / Media', ticket.trimSizeFirstPage],
    ['Stock / Profile', ticket.pressStock],
    ['Fonts Audited', `${String(ticket.fontsCount)} (${String(unembedded.length)} unembedded)`],
  ];
  for (const [k, v] of rows) {
    p.drawText(`${k}:`, { x: 48, y, size: 11, font: bold, color: rgb(0.18, 0.24, 0.34) });
    typed.write(p, v, { x: 195, maxWidth: width - 243, y, size: 11, font, color: rgb(0.08, 0.12, 0.2) });
    y -= 24;
  }
  y -= 12;
  p.drawText('Unresolved Press Warnings:', { x: 48, y, size: 12, font: bold, color: warnings.length > 0 ? rgb(0.65, 0.25, 0.04) : rgb(0.04, 0.45, 0.28) });
  y -= 20;
  for (const w of warnings.length > 0 ? warnings : ['None — ready for press RIP.']) {
    typed.write(p, `- ${w}`, { x: 48, maxWidth: width - 96, y, size: 10, font, color: rgb(0.18, 0.24, 0.34) });
    y -= 17;
  }

  const ticketPdfBytes = await savePdfClean(ticketDoc);
  const zipInput: Zippable = {};
  zipInput[sanitizeZipEntryName(`01_APPROVED_${op.fileName}`)] = [origBytes, { level: 0 }];
  zipInput['02_JOB_TICKET.pdf'] = [ticketPdfBytes, { level: 0 }];
  zipInput['03_job-ticket.json'] = [new TextEncoder().encode(JSON.stringify(ticket, null, 2)), { level: 0 }];
  if (boxRes.artifacts[1] !== undefined) zipInput['04_trim-geometry.csv'] = [new Uint8Array(boxRes.artifacts[1].buffer), { level: 0 }];
  if (colorRes.artifacts[0] !== undefined) zipInput['05_ink-spaces.csv'] = [new Uint8Array(colorRes.artifacts[0].buffer), { level: 0 }];
  if (fontRes.artifacts[0] !== undefined) zipInput['06_fonts-inventory.csv'] = [new Uint8Array(fontRes.artifacts[0].buffer), { level: 0 }];

  const zipBytes = zipSync(zipInput);
  onProgress(100, 'done');
  return {
    extractedText: `Print Handoff Package ready (${String(Object.keys(zipInput).length)} press files). Unresolved warnings: ${String(warnings.length)}.`,
    artifacts: [{ fileName: sanitizeFileName(op.outputZipName, '.zip'), mimeType: 'application/zip', byteLength: zipBytes.byteLength, buffer: toIndependentBuffer(zipBytes) }],
  };
}
