import fontkit from '@pdf-lib/fontkit';
import { PDFDocument, PageSizes, StandardFonts, rgb, type PDFFont } from 'pdf-lib';
import type { OutputArtifact } from '../../types';
import type { CampusToolOperation } from '../../types.campus';
import { prepareArabicPdfText, sanitizeForWinAnsi } from '../../utils/securityUtils';
import type { ProgressCallback } from '../structural/structuralEngine';

function toIndependentBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

function wrapTextLines(text: string, font: PDFFont, fontSize: number, maxWidth: number): readonly string[] {
  const words = text.split(/\s+/);
  const lines: string[] = [];
  let current = '';
  for (const word of words) {
    const candidate = current.length === 0 ? word : `${current} ${word}`;
    if (font.widthOfTextAtSize(candidate, fontSize) <= maxWidth) current = candidate;
    else { if (current.length > 0) lines.push(current); current = word; }
  }
  if (current.length > 0) lines.push(current);
  return lines.length > 0 ? lines : [''];
}

export async function executeMarkdownToPdf(
  op: Extract<CampusToolOperation, { readonly tool: 'markdown-to-pdf' }>,
  onProgress: ProgressCallback,
): Promise<readonly OutputArtifact[]> {
  onProgress(10, 'initializing-document');
  const doc = await PDFDocument.create();
  let regularFont: PDFFont;
  let boldFont: PDFFont;
  const monoFont = await doc.embedFont(StandardFonts.Courier);
  const unicodeFontBytes =
    op.arabicFontBytes !== undefined && op.arabicFontBytes.byteLength > 0
      ? op.arabicFontBytes
      : null;
  const hasUnicodeFont = unicodeFontBytes !== null;

  if (unicodeFontBytes !== null) {
    doc.registerFontkit(fontkit);
    regularFont = await doc.embedFont(new Uint8Array(unicodeFontBytes), {
      subset: true,
      features: { liga: true, rlig: true, calt: true, mark: true, mkmk: true },
    });
    boldFont = regularFont;
  } else {
    regularFont = await doc.embedFont(StandardFonts.Helvetica);
    boldFont = await doc.embedFont(StandardFonts.HelveticaBold);
  }

  const pageSize = op.paperSize === 'A4' ? PageSizes.A4 : PageSizes.Letter;
  const margin = 48;
  let page = doc.addPage(pageSize);
  const { width, height } = page.getSize();
  const maxWidth = width - margin * 2;
  let cursorY = height - margin;

  const ensureSpace = (neededPt: number): void => {
    if (cursorY - neededPt < margin) { page = doc.addPage(pageSize); cursorY = height - margin; }
  };

  const drawWrapped = (text: string, font: PDFFont, size: number, color = rgb(0.1, 0.12, 0.18), indentPt = 0): void => {
    const safeRaw = hasUnicodeFont ? text : sanitizeForWinAnsi(text);
    if (safeRaw.length === 0) return;
    const lines = wrapTextLines(safeRaw, font, size, Math.max(80, maxWidth - indentPt));
    const lineHeight = size * 1.5;
    for (const line of lines) {
      ensureSpace(lineHeight);
      const rendered = hasUnicodeFont ? prepareArabicPdfText(line) : line;
      const textW = font.widthOfTextAtSize(rendered, size);
      const x = op.direction === 'rtl' ? Math.max(margin, width - margin - indentPt - textW) : margin + indentPt;
      page.drawText(rendered, { x, y: cursorY, size, font, color });
      cursorY -= lineHeight;
    }
  };

  const rawLines = op.markdown.replace(/\r\n/g, '\n').split('\n');
  let inCodeBlock = false;
  for (let i = 0; i < rawLines.length; i += 1) {
    const raw = rawLines[i] ?? '';
    const trimmed = raw.trim();
    if (trimmed.startsWith('```')) { inCodeBlock = !inCodeBlock; cursorY -= 6; continue; }
    if (inCodeBlock) { drawWrapped(sanitizeForWinAnsi(raw), monoFont, 9.5, rgb(0.15, 0.25, 0.38), 12); continue; }
    if (trimmed.length === 0) { cursorY -= 8; continue; }
    if (trimmed === '---' || trimmed === '***') {
      ensureSpace(14);
      page.drawLine({ start: { x: margin, y: cursorY }, end: { x: width - margin, y: cursorY }, thickness: 0.75, color: rgb(0.75, 0.78, 0.84) });
      cursorY -= 14;
      continue;
    }
    if (trimmed.startsWith('### ')) { cursorY -= 4; drawWrapped(trimmed.slice(4), boldFont, 13, rgb(0.1, 0.22, 0.42)); continue; }
    if (trimmed.startsWith('## ')) { cursorY -= 6; drawWrapped(trimmed.slice(3), boldFont, 15.5, rgb(0.08, 0.2, 0.4)); continue; }
    if (trimmed.startsWith('# ')) { cursorY -= 8; drawWrapped(trimmed.slice(2), boldFont, 19, rgb(0.05, 0.14, 0.32)); continue; }
    if (trimmed.startsWith('> ')) { drawWrapped(trimmed.slice(2), regularFont, 11, rgb(0.32, 0.38, 0.48), 16); continue; }
    if (/^[-*]\s+/.test(trimmed)) {
      drawWrapped(trimmed.replace(/^[-*]\s+/, hasUnicodeFont ? '• ' : '- '), regularFont, 11.5, rgb(0.12, 0.15, 0.2), 14);
      continue;
    }
    drawWrapped(trimmed.replace(/\*\*(.+?)\*\*/g, '$1').replace(/`(.+?)`/g, '$1'), regularFont, 11.5);
    if (i % 20 === 0) onProgress(15 + Math.round(((i + 1) / Math.max(1, rawLines.length)) * 80), 'typesetting-markdown');
  }

  const saved = await doc.save({ useObjectStreams: true });
  onProgress(100, 'done');
  return [{ fileName: op.outputFileName, mimeType: 'application/pdf', byteLength: saved.byteLength, buffer: toIndependentBuffer(saved) }];
}
