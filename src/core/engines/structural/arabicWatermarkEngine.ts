import fontkit from '@pdf-lib/fontkit';
import { PDFDocument, rgb } from 'pdf-lib';
import { PdfToolboxDomainError } from '../../errors';
import type { DocumentId, OutputArtifact } from '../../types';
import type { PageNumberFormat, WatermarkAndNumberingOperation } from '../../types.securityAndBatch';
import { drawBiDiText, measureBiDiTextWidth } from '../../utils/bidiPdfDraw';
import { getVisualPageGeometry, visualToPdfCoords } from '../../utils/pageGeometry';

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

function toIndependentArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

export async function executeWatermarkAndNumbering(
  op: WatermarkAndNumberingOperation,
  sourceBuffers: Readonly<Record<DocumentId, ArrayBuffer>>,
): Promise<readonly OutputArtifact[]> {
  const rawBuffer = sourceBuffers[op.documentId];
  if (rawBuffer === undefined) {
    throw new PdfToolboxDomainError('UNKNOWN_PROCESSING_ERROR', `Missing source buffer for document: ${op.documentId}`);
  }
  if (op.arabicFontBytes.byteLength === 0) {
    throw new PdfToolboxDomainError('UNKNOWN_PROCESSING_ERROR', 'A local TTF/OTF Arabic font buffer is required.');
  }

  const doc = await PDFDocument.load(new Uint8Array(rawBuffer), { updateMetadata: false });
  doc.registerFontkit(fontkit);
  const embeddedFont = await doc.embedFont(new Uint8Array(op.arabicFontBytes), {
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
      const textWidth = measureBiDiTextWidth(wm.text, embeddedFont, wm.fontSize);
      const textHeight = embeddedFont.heightAtSize(wm.fontSize);
      const color = rgb(wm.colorRgb[0], wm.colorRgb[1], wm.colorRgb[2]);

      let vx = (geom.visualWidth - textWidth) / 2;
      let vy = (geom.visualHeight - textHeight) / 2;
      let extraDeg = 0;

      if (wm.position === 'diagonal') {
        extraDeg = 45;
        // Center the rotated watermark accurately around the page midpoint
        const rad = (45 * Math.PI) / 180;
        vx = geom.visualWidth / 2 - (textWidth / 2) * Math.cos(rad) + (textHeight / 2) * Math.sin(rad);
        vy = geom.visualHeight / 2 - (textWidth / 2) * Math.sin(rad) - (textHeight / 2) * Math.cos(rad);
      } else if (wm.position === 'top-start') {
        vx = 36;
        vy = geom.visualHeight - textHeight - 36;
      } else if (wm.position === 'bottom-end') {
        vx = Math.max(36, geom.visualWidth - textWidth - 36);
        vy = 36;
      }

      const pos = visualToPdfCoords(geom, vx, vy, extraDeg);
      drawBiDiText(page, wm.text, {
        x: pos.x,
        y: pos.y,
        size: wm.fontSize,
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
  }

  const outBytes = await doc.save({ useObjectStreams: true });
  return [
    {
      fileName: op.outputFileName,
      mimeType: 'application/pdf',
      byteLength: outBytes.byteLength,
      buffer: toIndependentArrayBuffer(outBytes),
    },
  ];
}
