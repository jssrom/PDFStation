import fontkit from '../../utils/arabicFontkit';
import { PDFDocument, PageSizes, StandardFonts, rgb, type PDFFont } from 'pdf-lib';
import type { OutputArtifact } from '../../types';
import type { CampusToolOperation } from '../../types.campus';
import { drawBiDiText, measureBiDiTextWidth } from '../../utils/bidiPdfDraw';
import { resolveDefaultArabicFontBytes } from '../../utils/localArabicFontLoader';
import { prepareArabicPdfText, sanitizeForWinAnsi } from '../../utils/securityUtils';
import type { ProgressCallback } from '../structural/structuralEngine';
import { savePdfClean } from '../../utils/pdfCleanSave';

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

function formatInlineMarkdown(text: string): string {
  return text
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, '$1 ($2)')
    .replace(/\*\*(.+?)\*\*/g, '$1')
    .replace(/(^|\s)\*([^*]+)\*(?=\s|$|[.,;:!?])/g, '$1$2')
    .replace(/`(.+?)`/g, '$1');
}

export async function executeMarkdownToPdf(
  op: Extract<CampusToolOperation, { readonly tool: 'markdown-to-pdf' }>,
  onProgress: ProgressCallback,
): Promise<readonly OutputArtifact[]> {
  onProgress(10, 'initializing-document');
  const doc = await PDFDocument.create();
  let regularFont: PDFFont;
  let boldFont: PDFFont;
  let italicFont: PDFFont;
  const monoFont = await doc.embedFont(StandardFonts.Courier);
  const unicodeFontBytes = await resolveDefaultArabicFontBytes(op.arabicFontBytes);
  const hasUnicodeFont = unicodeFontBytes !== null;

  if (unicodeFontBytes !== null) {
    doc.registerFontkit(fontkit);
    regularFont = await doc.embedFont(new Uint8Array(unicodeFontBytes), {
      subset: false,
      features: { liga: true, rlig: true, calt: true, mark: true, mkmk: true },
    });
    boldFont = regularFont;
    italicFont = regularFont;
  } else {
    regularFont = await doc.embedFont(StandardFonts.Helvetica);
    boldFont = await doc.embedFont(StandardFonts.HelveticaBold);
    italicFont = await doc.embedFont(StandardFonts.HelveticaOblique);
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
      const textW = measureBiDiTextWidth(rendered, font, size, op.direction);
      const x = op.direction === 'rtl' ? Math.max(margin, width - margin - indentPt - textW) : margin + indentPt;
      drawBiDiText(page, rendered, { x, y: cursorY, size, font, color, baseDir: op.direction });
      cursorY -= lineHeight;
    }
  };

  // Preserves exact leading indentation for fenced code blocks!
  const drawCodeLine = (rawLine: string): void => {
    const safe = rawLine.replace(/\t/g, '  ').replace(/[^\x20-\x7E]/g, ' ');
    const size = 9.5;
    const lineHeight = size * 1.45;
    ensureSpace(lineHeight);
    page.drawText(safe.slice(0, 92), { x: margin + 12, y: cursorY, size, font: monoFont, color: rgb(0.12, 0.24, 0.38) });
    cursorY -= lineHeight;
  };

  const drawTableRow = (cells: readonly string[], isHeader: boolean): void => {
    const colCount = Math.max(1, cells.length);
    const colW = maxWidth / colCount;
    const rowH = 20;
    ensureSpace(rowH + 4);
    if (isHeader) {
      page.drawRectangle({ x: margin, y: cursorY - 5, width: maxWidth, height: rowH, color: rgb(0.93, 0.95, 0.98) });
    }
    const f = isHeader ? boldFont : regularFont;
    cells.forEach((rawCell, idx) => {
      const clean = hasUnicodeFont ? prepareArabicPdfText(rawCell.trim()) : sanitizeForWinAnsi(rawCell.trim());
      const visualIdx = op.direction === 'rtl' ? colCount - 1 - idx : idx;
      const cellX = margin + visualIdx * colW + 4;
      drawBiDiText(page, clean.slice(0, 32), { x: cellX, y: cursorY, size: 10, font: f, color: rgb(0.1, 0.14, 0.22), baseDir: op.direction });
    });
    page.drawLine({ start: { x: margin, y: cursorY - 6 }, end: { x: width - margin, y: cursorY - 6 }, thickness: 0.4, color: rgb(0.8, 0.84, 0.9) });
    cursorY -= rowH;
  };

  const rawLines = op.markdown.replace(/\r\n/g, '\n').split('\n');
  let inCodeBlock = false;
  let tableRowIdx = 0;

  for (let i = 0; i < rawLines.length; i += 1) {
    const raw = rawLines[i] ?? '';
    const trimmed = raw.trim();

    if (trimmed.startsWith('```')) { inCodeBlock = !inCodeBlock; cursorY -= 6; tableRowIdx = 0; continue; }
    if (inCodeBlock) { drawCodeLine(raw); continue; }
    if (trimmed.length === 0) { cursorY -= 8; tableRowIdx = 0; continue; }

    // Markdown pipe table
    if (trimmed.startsWith('|') && trimmed.endsWith('|')) {
      const cells = trimmed.slice(1, -1).split('|');
      const isSeparator = cells.every((c) => /^\s*:?-{2,}:?\s*$/.test(c));
      if (!isSeparator) {
        drawTableRow(cells, tableRowIdx === 0);
        tableRowIdx += 1;
      }
      continue;
    }
    tableRowIdx = 0;

    if (trimmed === '---' || trimmed === '***') {
      ensureSpace(14);
      page.drawLine({ start: { x: margin, y: cursorY }, end: { x: width - margin, y: cursorY }, thickness: 0.75, color: rgb(0.75, 0.78, 0.84) });
      cursorY -= 14;
      continue;
    }
    if (trimmed.startsWith('### ')) { cursorY -= 4; drawWrapped(formatInlineMarkdown(trimmed.slice(4)), boldFont, 13, rgb(0.1, 0.22, 0.42)); continue; }
    if (trimmed.startsWith('## ')) { cursorY -= 6; drawWrapped(formatInlineMarkdown(trimmed.slice(3)), boldFont, 15.5, rgb(0.08, 0.2, 0.4)); continue; }
    if (trimmed.startsWith('# ')) { cursorY -= 8; drawWrapped(formatInlineMarkdown(trimmed.slice(2)), boldFont, 19, rgb(0.05, 0.14, 0.32)); continue; }
    if (trimmed.startsWith('> ')) { drawWrapped(formatInlineMarkdown(trimmed.slice(2)), italicFont, 11, rgb(0.32, 0.38, 0.48), 16); continue; }
    if (/^[-*]\s+/.test(trimmed)) {
      drawWrapped(formatInlineMarkdown(trimmed.replace(/^[-*]\s+/, hasUnicodeFont ? '• ' : '- ')), regularFont, 11.5, rgb(0.12, 0.15, 0.2), 14);
      continue;
    }
    if (/^\d+\.\s+/.test(trimmed)) {
      drawWrapped(formatInlineMarkdown(trimmed), regularFont, 11.5, rgb(0.12, 0.15, 0.2), 14);
      continue;
    }

    const isAllItalic = /^\*[^*]+\*$/.test(trimmed);
    drawWrapped(formatInlineMarkdown(trimmed), isAllItalic ? italicFont : regularFont, 11.5);
    if (i % 20 === 0) onProgress(15 + Math.round(((i + 1) / Math.max(1, rawLines.length)) * 80), 'typesetting-markdown');
  }

  const saved = await savePdfClean(doc);
  onProgress(100, 'done');
  return [{ fileName: op.outputFileName, mimeType: 'application/pdf', byteLength: saved.byteLength, buffer: toIndependentBuffer(saved) }];
}
