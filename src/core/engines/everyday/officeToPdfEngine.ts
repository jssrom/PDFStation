import fontkit from '@pdf-lib/fontkit';
import { unzipSync } from 'fflate';
import { PDFDocument, PageSizes, StandardFonts, rgb, type PDFFont } from 'pdf-lib';
import { PdfToolboxDomainError } from '../../errors';
import type { OutputArtifact } from '../../types';
import type { EverydayToolOperation } from '../../types.everyday';
import { drawBiDiText, measureBiDiTextWidth } from '../../utils/bidiPdfDraw';
import {
  containsArabicScript,
  prepareArabicPdfText,
  sanitizeForWinAnsi,
} from '../../utils/securityUtils';
import type { ProgressCallback } from '../structural/structuralEngine';

export interface ParsedOfficeSection {
  readonly heading: string;
  readonly lines: readonly string[];
  readonly landscape?: boolean;
}

function decodeXmlEntities(raw: string): string {
  return raw
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex: string) => String.fromCodePoint(Number.parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec: string) => String.fromCodePoint(Number.parseInt(dec, 10)));
}

function extractXmlTagTexts(xml: string, tagPattern: RegExp): readonly string[] {
  const out: string[] = [];
  let m = tagPattern.exec(xml);
  while (m !== null) {
    const val = decodeXmlEntities(m[1] ?? '').trim();
    if (val.length > 0) out.push(val);
    m = tagPattern.exec(xml);
  }
  return out;
}

export function parseOfficeOoxmlBuffer(
  fileName: string,
  buffer: ArrayBuffer,
): readonly ParsedOfficeSection[] {
  let entries: Record<string, Uint8Array>;
  try {
    entries = unzipSync(new Uint8Array(buffer));
  } catch {
    throw new PdfToolboxDomainError(
      'CORRUPTED_PDF_STRUCTURE',
      'Could not open this Office file. Make sure it is a modern .docx, .xlsx, or .pptx file.',
    );
  }

  const decoder = new TextDecoder('utf-8', { fatal: false });
  const lower = fileName.toLowerCase();

  // Word (.docx)
  const wordXmlBytes = entries['word/document.xml'];
  if (wordXmlBytes !== undefined || lower.endsWith('.docx')) {
    if (wordXmlBytes === undefined) {
      throw new PdfToolboxDomainError('CORRUPTED_PDF_STRUCTURE', 'Missing word/document.xml inside .docx file.');
    }
    const xml = decoder.decode(wordXmlBytes);
    const paragraphs: string[] = [];
    const pRegex = /<w:p\b[\s\S]*?<\/w:p>/g;
    let pm = pRegex.exec(xml);
    while (pm !== null) {
      const runs = extractXmlTagTexts(pm[0], /<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>/g);
      const joined = runs.join('').replace(/\s+/g, ' ').trim();
      if (joined.length > 0) paragraphs.push(joined);
      pm = pRegex.exec(xml);
    }
    return [{ heading: fileName.replace(/\.docx$/i, ''), lines: paragraphs.length > 0 ? paragraphs : ['(Empty document)'] }];
  }

  // Excel (.xlsx)
  const sheetNames = Object.keys(entries)
    .filter((k) => /^xl\/worksheets\/sheet\d+\.xml$/i.test(k))
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  if (sheetNames.length > 0 || lower.endsWith('.xlsx')) {
    const sharedStrings: string[] = [];
    const ssBytes = entries['xl/sharedStrings.xml'];
    if (ssBytes !== undefined) {
      const ssXml = decoder.decode(ssBytes);
      const siRegex = /<si\b[\s\S]*?<\/si>/g;
      let sm = siRegex.exec(ssXml);
      while (sm !== null) {
        const parts = extractXmlTagTexts(sm[0], /<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g);
        sharedStrings.push(parts.join(''));
        sm = siRegex.exec(ssXml);
      }
    }

    const sections: ParsedOfficeSection[] = [];
    sheetNames.forEach((key, sIdx) => {
      const sBytes = entries[key];
      if (sBytes === undefined) return;
      const xml = decoder.decode(sBytes);
      const rows: string[] = [];
      const rowRegex = /<row\b[\s\S]*?<\/row>/g;
      let rm = rowRegex.exec(xml);
      while (rm !== null) {
        const cells: string[] = [];
        const cellRegex = /<c\b([^>]*)>([\s\S]*?)<\/c>/g;
        let cm = cellRegex.exec(rm[0]);
        while (cm !== null) {
          const attrs = cm[1] ?? '';
          const body = cm[2] ?? '';
          const typeMatch = /\bt="([^"]+)"/.exec(attrs);
          const cellType = typeMatch?.[1] ?? '';
          if (cellType === 's') {
            const vMatch = /<v>(\d+)<\/v>/.exec(body);
            const idx = vMatch?.[1] !== undefined ? Number.parseInt(vMatch[1], 10) : -1;
            cells.push(sharedStrings[idx] ?? '');
          } else if (cellType === 'inlineStr') {
            cells.push(extractXmlTagTexts(body, /<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g).join(''));
          } else {
            const vMatch = /<v>([\s\S]*?)<\/v>/.exec(body);
            cells.push(decodeXmlEntities(vMatch?.[1] ?? '').trim());
          }
          cm = cellRegex.exec(rm[0]);
        }
        if (cells.some((c) => c.length > 0)) rows.push(cells.join('  |  '));
        rm = rowRegex.exec(xml);
      }
      sections.push({
        heading: `${fileName.replace(/\.xlsx$/i, '')} — Sheet ${String(sIdx + 1)}`,
        lines: rows.length > 0 ? rows : ['(Empty worksheet)'],
        landscape: true,
      });
    });
    return sections;
  }

  // PowerPoint (.pptx)
  const slideNames = Object.keys(entries)
    .filter((k) => /^ppt\/slides\/slide\d+\.xml$/i.test(k))
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  if (slideNames.length > 0 || lower.endsWith('.pptx')) {
    const sections: ParsedOfficeSection[] = [];
    slideNames.forEach((key, idx) => {
      const sBytes = entries[key];
      if (sBytes === undefined) return;
      const xml = decoder.decode(sBytes);
      const paras: string[] = [];
      const pRegex = /<a:p\b[\s\S]*?<\/a:p>/g;
      let pm = pRegex.exec(xml);
      while (pm !== null) {
        const runs = extractXmlTagTexts(pm[0], /<a:t(?:\s[^>]*)?>([\s\S]*?)<\/a:t>/g);
        const line = runs.join('').replace(/\s+/g, ' ').trim();
        if (line.length > 0) paras.push(line);
        pm = pRegex.exec(xml);
      }
      sections.push({
        heading: `Slide ${String(idx + 1)}`,
        lines: paras.length > 0 ? paras : ['(Slide with visual elements only)'],
        landscape: true,
      });
    });
    return sections;
  }

  throw new PdfToolboxDomainError(
    'CORRUPTED_PDF_STRUCTURE',
    'Unsupported Office archive. Please select a .docx, .xlsx, or .pptx file.',
  );
}

function wrapTextToWidth(text: string, font: PDFFont, size: number, maxWidth: number, dir: 'rtl' | 'ltr'): readonly string[] {
  const words = text.split(/\s+/).filter((w) => w.length > 0);
  const lines: string[] = [];
  let cur = '';
  for (const w of words) {
    const cand = cur.length === 0 ? w : `${cur} ${w}`;
    if (measureBiDiTextWidth(cand, font, size, dir) <= maxWidth) cur = cand;
    else {
      if (cur.length > 0) lines.push(cur);
      cur = w;
    }
  }
  if (cur.length > 0) lines.push(cur);
  return lines;
}

export async function executeOfficeToPdf(
  op: Extract<EverydayToolOperation, { readonly tool: 'office-to-pdf' }>,
  onProgress: ProgressCallback,
): Promise<readonly OutputArtifact[]> {
  onProgress(15, 'extracting-office-xml');
  const sections = parseOfficeOoxmlBuffer(op.fileName, op.fileBuffer);
  if (sections.length === 0) {
    throw new PdfToolboxDomainError('EMPTY_PAGE_SELECTION', 'No readable content found inside this Office file.');
  }

  const allText = sections.map((s) => `${s.heading} ${s.lines.join(' ')}`).join(' ');
  const hasArabic = containsArabicScript(allText);
  const hasFont = op.arabicFontBytes !== undefined && op.arabicFontBytes.byteLength > 0;
  if (hasArabic && !hasFont) {
    throw new PdfToolboxDomainError(
      'ARABIC_FONT_REQUIRED',
      'Arabic text was found in this Office file. Please attach an Arabic TTF/OTF font first.',
    );
  }

  onProgress(40, 'typesetting-office-pdf');
  const doc = await PDFDocument.create();
  let regular: PDFFont;
  let bold: PDFFont;
  if (op.arabicFontBytes !== undefined && op.arabicFontBytes.byteLength > 0) {
    doc.registerFontkit(fontkit);
    regular = await doc.embedFont(new Uint8Array(op.arabicFontBytes), {
      subset: false,
      features: { liga: true, rlig: true, calt: true, mark: true, mkmk: true },
    });
    bold = regular;
  } else {
    regular = await doc.embedFont(StandardFonts.Helvetica);
    bold = await doc.embedFont(StandardFonts.HelveticaBold);
  }

  const fmt = (t: string): string => (hasFont ? prepareArabicPdfText(t) : sanitizeForWinAnsi(t));
  const margin = 48;

  for (let sIdx = 0; sIdx < sections.length; sIdx += 1) {
    const sec = sections[sIdx];
    if (sec === undefined) continue;
    const dims: [number, number] = sec.landscape === true ? [PageSizes.A4[1], PageSizes.A4[0]] : [PageSizes.A4[0], PageSizes.A4[1]];
    let page = doc.addPage(dims);
    const { width, height } = page.getSize();
    const maxW = width - margin * 2;
    let y = height - 60;

    const headDir: 'rtl' | 'ltr' = hasFont && containsArabicScript(sec.heading) ? 'rtl' : 'ltr';
    const safeHead = fmt(sec.heading);
    const hw = measureBiDiTextWidth(safeHead, bold, 16, headDir);
    drawBiDiText(page, safeHead, {
      x: headDir === 'rtl' ? Math.max(margin, width - margin - hw) : margin,
      y,
      size: 16,
      font: bold,
      color: rgb(0.05, 0.22, 0.45),
      baseDir: headDir,
    });
    y -= 28;
    page.drawLine({ start: { x: margin, y: y + 10 }, end: { x: width - margin, y: y + 10 }, thickness: 0.6, color: rgb(0.76, 0.82, 0.9) });

    for (const rawLine of sec.lines) {
      const lineDir: 'rtl' | 'ltr' = hasFont && containsArabicScript(rawLine) ? 'rtl' : 'ltr';
      const safeLine = fmt(rawLine);
      const wrapped = wrapTextToWidth(safeLine, regular, 11, maxW, lineDir);
      for (const wl of wrapped) {
        if (y < 52) {
          page = doc.addPage(dims);
          y = height - 56;
        }
        const lw = measureBiDiTextWidth(wl, regular, 11, lineDir);
        drawBiDiText(page, wl, {
          x: lineDir === 'rtl' ? Math.max(margin, width - margin - lw) : margin,
          y,
          size: 11,
          font: regular,
          color: rgb(0.12, 0.16, 0.24),
          baseDir: lineDir,
        });
        y -= 17;
      }
      y -= 5;
    }
    onProgress(40 + Math.round(((sIdx + 1) / sections.length) * 52), 'rendering-office-pages');
  }

  const saved = await doc.save({ useObjectStreams: true });
  const copy = new Uint8Array(saved.byteLength);
  copy.set(saved);
  onProgress(100, 'done');
  return [{ fileName: op.outputFileName, mimeType: 'application/pdf', byteLength: copy.byteLength, buffer: copy.buffer }];
}
