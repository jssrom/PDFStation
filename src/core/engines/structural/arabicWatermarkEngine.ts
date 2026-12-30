import fontkit from '../../utils/arabicFontkit';
import { PDFDocument, rgb } from 'pdf-lib';
import { PdfToolboxDomainError } from '../../errors';
import type { DocumentId, OutputArtifact } from '../../types';
import type { PageNumberFormat, WatermarkAndNumberingOperation } from '../../types.securityAndBatch';
import { drawBiDiText, measureBiDiTextWidth } from '../../utils/bidiPdfDraw';
import { resolveDefaultArabicFontBytes } from '../../utils/localArabicFontLoader';
import { getVisualPageGeometry, visualToPdfCoords } from '../../utils/pageGeometry';
import type { ProgressCallback } from './structuralEngine';
import { savePdfClean } from '../../utils/pdfCleanSave';

const ARABIC_INDIC_DIGITS = ['٠', '١', '٢', '٣', '٤', '٥', '٦', '٧', '٨', '٩'] as const;

function toArabicIndicDigits(value: number): string {
  const digits = String(value);
  let out = '';
  for (const ch of digits) {
    const code = ch.charCodeAt(0) - 48;
    out += code >= 0 && code <= 9 ? (ARABIC_INDIC_DIGITS[code] ?? ch) : ch;
  }
  return out;
}

function formatNumber(value: number, format: PageNumberFormat): string {
  return format === 'arabic-indic' ? toArabicIndicDigits(value) : String(value);
}

export function computeCenteredDiagonalOrigin(
  visualWidth: number,
  visualHeight: number,
  textWidth: number,
  capHeight: number,
  angleDeg = 45,
): { readonly vx: number; readonly vy: number } {
  const rad = (angleDeg * Math.PI) / 180;
  return {
    vx: visualWidth / 2 - (textWidth / 2) * Math.cos(rad) + (capHeight / 2) * Math.sin(rad),
    vy: visualHeight / 2 - (textWidth / 2) * Math.sin(rad) - (capHeight / 2) * Math.cos(rad),
  };
}

function toIndependentArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

export async function executeWatermarkAndNumbering(
  op: WatermarkAndNumberingOperation,
  sourceBuffers: Readonly<Record<DocumentId, ArrayBuffer>>,
  onProgress?: ProgressCallback,
): Promise<readonly OutputArtifact[]> {
  const rawBuffer = sourceBuffers[op.documentId];
  if (rawBuffer === undefined) {
    throw new PdfToolboxDomainError('UNKNOWN_PROCESSING_ERROR', `Missing source buffer for document: ${op.documentId}`);
  }
  const resolvedFontBytes = await resolveDefaultArabicFontBytes(op.arabicFontBytes);
  if (resolvedFontBytes === null || resolvedFontBytes.byteLength === 0) {
    throw new PdfToolboxDomainError('UNKNOWN_PROCESSING_ERROR', 'A local TTF/OTF Arabic font buffer is required.');
  }

  const doc = await PDFDocument.load(new Uint8Array(rawBuffer), { updateMetadata: false });
  doc.registerFontkit(fontkit);
  const embeddedFont = await doc.embedFont(new Uint8Array(resolvedFontBytes), {
    subset: false,
    features: { liga: true, rlig: true, calt: true, mark: true, mkmk: true },
  });

  const pages = doc.getPages();
  const totalPages = pages.length;

  for (let i = 0; i < totalPages; i += 1) {
    const page = pages[i];
    if (page === undefined) continue;
    const geom = getVisualPageGeometry(page);

    if (op.watermark !== undefined && op.watermark.text.trim().length > 0) {
      const wm = op.watermark;
      const rawWidth = measureBiDiTextWidth(wm.text, embeddedFont, wm.fontSize);
      const maxSpan =
        wm.position === 'diagonal'
          ? Math.hypot(geom.visualWidth, geom.visualHeight) * 0.72
          : geom.visualWidth - 72;
      const effFontSize =
        rawWidth > maxSpan && rawWidth > 0 ? Math.max(10, wm.fontSize * (maxSpan / rawWidth)) : wm.fontSize;
      const textWidth = measureBiDiTextWidth(wm.text, embeddedFont, effFontSize);
      const capHeight = embeddedFont.heightAtSize(effFontSize, { descender: false });
      const color = rgb(wm.colorRgb[0], wm.colorRgb[1], wm.colorRgb[2]);

      let vx = (geom.visualWidth - textWidth) / 2;
      let vy = (geom.visualHeight - capHeight) / 2;
      let extraDeg = 0;

      if (wm.position === 'diagonal') {
        extraDeg = 45;
        const origin = computeCenteredDiagonalOrigin(geom.visualWidth, geom.visualHeight, textWidth, capHeight, 45);
        vx = origin.vx;
        vy = origin.vy;
      } else if (wm.position === 'top-start') {
        vx = 36;
        vy = geom.visualHeight - capHeight - 36;
      } else if (wm.position === 'bottom-end') {
        vx = Math.max(36, geom.visualWidth - textWidth - 36);
        vy = 36;
      }

      const pos = visualToPdfCoords(geom, vx, vy, extraDeg);
      drawBiDiText(page, wm.text, {
        x: pos.x,
        y: pos.y,
        size: effFontSize,
        font: embeddedFont,
        color,
        opacity: wm.opacity,
        rotate: pos.rotate,
      });
    }

    if (op.pageNumbers !== undefined) {
      const pn = op.pageNumbers;
      const currentNum = formatNumber(pn.startAt + i, pn.format);
      const totalNum = formatNumber(pn.startAt + totalPages - 1, pn.format);
      const label = pn.template.replace('{n}', currentNum).replace('{total}', totalNum);

      const labelWidth = measureBiDiTextWidth(label, embeddedFont, pn.fontSize);
      const numPos = visualToPdfCoords(geom, (geom.visualWidth - labelWidth) / 2, pn.marginBottomPt);
      drawBiDiText(page, label, {
        x: numPos.x,
        y: numPos.y,
        rotate: numPos.rotate,
        size: pn.fontSize,
        font: embeddedFont,
        color: rgb(0.2, 0.2, 0.2),
      });
    }
    if (onProgress !== undefined && (i % 5 === 0 || i === totalPages - 1)) {
      onProgress(10 + Math.round(((i + 1) / Math.max(1, totalPages)) * 82), 'watermarking-pages');
    }
  }

  const outBytes = await savePdfClean(doc);
  onProgress?.(100, 'done');
  return [
    {
      fileName: op.outputFileName,
      mimeType: 'application/pdf',
      byteLength: outBytes.byteLength,
      buffer: toIndependentArrayBuffer(outBytes),
    },
  ];
}
