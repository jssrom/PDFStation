import fontkit from '@pdf-lib/fontkit';
import { degrees, PDFDocument, rgb } from 'pdf-lib';
import { PdfToolboxDomainError } from '../../errors';
import type { DocumentId, OutputArtifact } from '../../types';
import type { PageNumberFormat, WatermarkAndNumberingOperation } from '../../types.v2';
import { prepareArabicPdfText } from '../../utils/securityUtils';

const ARABIC_INDIC_DIGITS = ['٠', '١', '٢', '٣', '٤', '٥', '٦', '٧', '٨', '٩'] as const;

function formatNumber(num: number, format: PageNumberFormat): string {
  const str = String(num);
  if (format === 'western') return str;
  let out = '';
  for (const ch of str) {
    const code = ch.charCodeAt(0) - 48;
    out += code >= 0 && code <= 9 ? (ARABIC_INDIC_DIGITS[code] ?? ch) : ch;
  }
  return out;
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
    throw new PdfToolboxDomainError(
      'UNKNOWN_PROCESSING_ERROR',
      `Missing source buffer for document: ${op.documentId}`,
    );
  }

  const doc = await PDFDocument.load(new Uint8Array(rawBuffer), { updateMetadata: false });
  doc.registerFontkit(fontkit);

  const embeddedFont = await doc.embedFont(new Uint8Array(op.arabicFontBytes), {
    subset: true,
    features: {
      liga: true,
      rlig: true,
      calt: true,
      mark: true,
      mkmk: true,
    },
  });

  const pages = doc.getPages();
  const totalPages = pages.length;

  for (let i = 0; i < totalPages; i += 1) {
    const page = pages[i];
    if (page === undefined) continue;
    const { width, height } = page.getSize();

    if (op.watermark !== undefined && op.watermark.text.trim().length > 0) {
      const wm = op.watermark;
      const shapedWmText = prepareArabicPdfText(wm.text);
      const textWidth = embeddedFont.widthOfTextAtSize(shapedWmText, wm.fontSize);
      const textHeight = embeddedFont.heightAtSize(wm.fontSize);
      const color = rgb(wm.colorRgb[0], wm.colorRgb[1], wm.colorRgb[2]);

      let x = (width - textWidth) / 2;
      let y = (height - textHeight) / 2;
      let rotate = degrees(0);

      if (wm.position === 'diagonal') {
        rotate = degrees(45);
        x = width * 0.22;
        y = height * 0.35;
      } else if (wm.position === 'top-start') {
        x = 36;
        y = height - textHeight - 36;
      } else if (wm.position === 'bottom-end') {
        x = Math.max(36, width - textWidth - 36);
        y = 36;
      }

      page.drawText(shapedWmText, {
        x,
        y,
        size: wm.fontSize,
        font: embeddedFont,
        color,
        opacity: wm.opacity,
        rotate,
      });
    }

    if (op.pageNumbers !== undefined) {
      const pn = op.pageNumbers;
      const currentNum = formatNumber(pn.startAt + i, pn.format);
      const totalNum = formatNumber(pn.startAt + totalPages - 1, pn.format);
      const label = prepareArabicPdfText(pn.template.replace('{n}', currentNum).replace('{total}', totalNum));

      const labelWidth = embeddedFont.widthOfTextAtSize(label, pn.fontSize);
      page.drawText(label, {
        x: (width - labelWidth) / 2,
        y: pn.marginBottomPt,
        size: pn.fontSize,
        font: embeddedFont,
        color: rgb(0.2, 0.2, 0.2),
      });
    }
  }

  const savedBytes = await doc.save({ useObjectStreams: true });
  return [
    {
      fileName: op.outputFileName,
      mimeType: 'application/pdf',
      byteLength: savedBytes.byteLength,
      buffer: toIndependentArrayBuffer(savedBytes),
    },
  ];
}
