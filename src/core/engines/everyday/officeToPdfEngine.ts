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
  sanitizeFileName,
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


export interface ZipSafetyLimits {
  readonly maxEntries: number;
  readonly maxTotalUncompressedBytes: number;
  readonly maxCompressionRatio: number;
}

export const DEFAULT_OFFICE_ZIP_LIMITS: ZipSafetyLimits = {
  maxEntries: 500,
  maxTotalUncompressedBytes: 50 * 1024 * 1024,
  maxCompressionRatio: 100,
};

/**
 * Bug 13: Pre-scans the ZIP Central Directory before decompressing to stop zip bombs,
 * excessive entry counts, and runaway memory allocation in Office (.docx/.xlsx/.pptx) imports.
 */
export function validateOfficeZipLimits(
  bytes: Uint8Array,
  limits: ZipSafetyLimits = DEFAULT_OFFICE_ZIP_LIMITS,
): { readonly entryCount: number; readonly totalUncompressedBytes: number } {
  if (bytes.byteLength < 22) {
    throw new PdfToolboxDomainError('CORRUPTED_PDF_STRUCTURE', 'Invalid ZIP archive (file too small).');
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const minPos = Math.max(0, bytes.byteLength - 65557);
  let eocdPos = -1;
  for (let i = bytes.byteLength - 22; i >= minPos; i -= 1) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocdPos = i;
      break;
    }
  }
  if (eocdPos < 0) {
    throw new PdfToolboxDomainError('CORRUPTED_PDF_STRUCTURE', 'Missing ZIP central directory signature.');
  }
  const cdEntries = view.getUint16(eocdPos + 10, true);
  const cdOffset = view.getUint32(eocdPos + 16, true);
  if (cdEntries === 0xffff || cdOffset === 0xffffffff || cdOffset >= bytes.byteLength) {
    throw new PdfToolboxDomainError(
      'ZIP_LIMIT_EXCEEDED',
      'ZIP64 or malformed central directory offsets are not supported for browser Office conversion.',
    );
  }
  if (cdEntries > limits.maxEntries) {
    throw new PdfToolboxDomainError(
      'ZIP_LIMIT_EXCEEDED',
      `Archive contains ${String(cdEntries)} entries (limit: ${String(limits.maxEntries)}).`,
    );
  }

  let cursor = cdOffset;
  let totalUncompressed = 0;
  let scanned = 0;
  while (scanned < cdEntries && cursor + 46 <= bytes.byteLength) {
    if (view.getUint32(cursor, true) !== 0x02014b50) break;
    const compSize = view.getUint32(cursor + 20, true);
    const uncompSize = view.getUint32(cursor + 24, true);
    if (compSize === 0xffffffff || uncompSize === 0xffffffff) {
      throw new PdfToolboxDomainError('ZIP_LIMIT_EXCEEDED', 'ZIP64 oversized entries are blocked for safety.');
    }
    const nameLen = view.getUint16(cursor + 28, true);
    const extraLen = view.getUint16(cursor + 30, true);
    const commentLen = view.getUint16(cursor + 32, true);
    totalUncompressed += uncompSize;
    if (totalUncompressed > limits.maxTotalUncompressedBytes) {
      throw new PdfToolboxDomainError(
        'ZIP_LIMIT_EXCEEDED',
        `Uncompressed Office archive exceeds ${(limits.maxTotalUncompressedBytes / (1024 * 1024)).toFixed(0)} MB safety limit.`,
      );
    }
    if (compSize > 0 && uncompSize / compSize > limits.maxCompressionRatio && uncompSize > 1_000_000) {
      throw new PdfToolboxDomainError(
        'ZIP_LIMIT_EXCEEDED',
        `Suspicious compression ratio (${String(Math.round(uncompSize / compSize))}x) blocked for safety.`,
      );
    }
    cursor += 46 + nameLen + extraLen + commentLen;
    scanned += 1;
  }
  return { entryCount: scanned, totalUncompressedBytes: totalUncompressed };
}

interface FontkitFontLike {
  readonly hasGlyphForCodePoint?: (cp: number) => boolean;
  readonly glyphForCodePoint?: (cp: number) => { readonly id?: number } | undefined;
}

interface PdfFontWithEmbedder {
  readonly embedder?: { readonly font?: FontkitFontLike };
}

/**
 * Checks real glyph coverage (rejecting .notdef glyph ID 0) in addition to encodeText,
 * so Arabic-only fonts like Noto Sans Arabic Regular fall back cleanly to Helvetica for Latin.
 */
export function fontCanEncodeChar(font: PDFFont, ch: string): boolean {
  const cp = ch.codePointAt(0);
  if (cp === undefined) return false;
  const fkFont = (font as unknown as PdfFontWithEmbedder).embedder?.font;
  if (fkFont !== undefined) {
    if (typeof fkFont.hasGlyphForCodePoint === 'function' && !fkFont.hasGlyphForCodePoint(cp)) {
      return false;
    }
    if (typeof fkFont.glyphForCodePoint === 'function') {
      const glyph = fkFont.glyphForCodePoint(cp);
      if (glyph !== undefined && glyph.id === 0) {
        return false;
      }
    }
  }
  try {
    font.encodeText(ch);
    return true;
  } catch {
    return false;
  }
}

/**
 * Bug 03: Splits a bilingual line into runs using the primary Arabic font for supported Arabic
 * glyphs and falling back to Helvetica for Latin/ASCII characters missing in Arabic-only fonts.
 */
export function splitMixedFontRuns(
  text: string,
  primaryFont: PDFFont,
  latinFallbackFont: PDFFont,
): readonly { readonly text: string; readonly font: PDFFont; readonly isFallback: boolean }[] {
  const runs: { text: string; font: PDFFont; isFallback: boolean }[] = [];
  const latinScriptRx = /[A-Za-z0-9@._/:+-]/;

  for (const ch of Array.from(text)) {
    const primaryHasGlyph = fontCanEncodeChar(primaryFont, ch);
    const useFallback = !primaryHasGlyph || (latinScriptRx.test(ch) && !fontCanEncodeChar(primaryFont, 'A'));
    const chosenFont = useFallback ? latinFallbackFont : primaryFont;
    const prev = runs.at(-1);
    if (prev !== undefined && prev.isFallback === useFallback) {
      prev.text += ch;
    } else {
      runs.push({ text: ch, font: chosenFont, isFallback: useFallback });
    }
  }
  return runs;
}

export function parseOfficeOoxmlBuffer(
  fileName: string,
  buffer: ArrayBuffer,
): readonly ParsedOfficeSection[] {
  const rawZipBytes = new Uint8Array(buffer);
  validateOfficeZipLimits(rawZipBytes);
  let entries: Record<string, Uint8Array>;
  let extractedCount = 0;
  let extractedBytes = 0;
  try {
    entries = unzipSync(rawZipBytes, {
      filter: (file) => {
        if (file.name.includes('..') || file.name.startsWith('/') || file.name.startsWith('\\')) {
          return false;
        }
        extractedCount += 1;
        extractedBytes += file.originalSize;
        if (
          extractedCount > DEFAULT_OFFICE_ZIP_LIMITS.maxEntries ||
          extractedBytes > DEFAULT_OFFICE_ZIP_LIMITS.maxTotalUncompressedBytes
        ) {
          throw new PdfToolboxDomainError(
            'ZIP_LIMIT_EXCEEDED',
            'Office archive exceeded safe extraction limits during decompression.',
          );
        }
        return file.name.endsWith('.xml') || file.name.endsWith('.rels');
      },
    });
  } catch (err) {
    if (err instanceof PdfToolboxDomainError) throw err;
    throw new PdfToolboxDomainError(
      'CORRUPTED_PDF_STRUCTURE',
      'Could not open this Office file. Make sure it is a modern .docx, .xlsx, or .pptx file.',
    );
  }
  const actualUnpackedTotal = Object.values(entries).reduce((sum, arr) => sum + arr.byteLength, 0);
  if (actualUnpackedTotal > DEFAULT_OFFICE_ZIP_LIMITS.maxTotalUncompressedBytes) {
    throw new PdfToolboxDomainError(
      'ZIP_LIMIT_EXCEEDED',
      'Decompressed Office XML exceeded the 50 MB safety limit.',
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

function toIndependentBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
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
  const latinRegular = await doc.embedFont(StandardFonts.Helvetica);
  const latinBold = await doc.embedFont(StandardFonts.HelveticaBold);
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
    regular = latinRegular;
    bold = latinBold;
  }

  const fmt = (t: string): string => (hasFont ? prepareArabicPdfText(t) : sanitizeForWinAnsi(t));
  const margin = 48;

  const drawMixedLine = (
    page: ReturnType<PDFDocument['addPage']>,
    text: string,
    opts: {
      readonly y: number;
      readonly size: number;
      readonly primaryFont: PDFFont;
      readonly fallbackFont: PDFFont;
      readonly color: ReturnType<typeof rgb>;
      readonly baseDir: 'rtl' | 'ltr';
      readonly pageWidth: number;
    },
  ): void => {
    const runs = hasFont
      ? splitMixedFontRuns(text, opts.primaryFont, opts.fallbackFont)
      : [{ text: sanitizeForWinAnsi(text), font: opts.primaryFont, isFallback: false }];

    if (runs.length <= 1) {
      const only = runs[0];
      if (only === undefined) return;
      const safe = only.isFallback ? sanitizeForWinAnsi(only.text) : only.text;
      const w = measureBiDiTextWidth(safe, only.font, opts.size, opts.baseDir);
      drawBiDiText(page, safe, {
        x: opts.baseDir === 'rtl' ? Math.max(margin, opts.pageWidth - margin - w) : margin,
        y: opts.y,
        size: opts.size,
        font: only.font,
        color: opts.color,
        baseDir: opts.baseDir,
      });
      return;
    }

    const ordered = opts.baseDir === 'rtl' ? [...runs].reverse() : runs;
    const widths = ordered.map((r) => {
      const s = r.isFallback ? sanitizeForWinAnsi(r.text) : r.text;
      return measureBiDiTextWidth(s, r.font, opts.size, r.isFallback ? 'ltr' : opts.baseDir);
    });
    const totalW = widths.reduce((a, b) => a + b, 0);
    let cursorX = opts.baseDir === 'rtl' ? Math.max(margin, opts.pageWidth - margin - totalW) : margin;
    for (let ri = 0; ri < ordered.length; ri += 1) {
      const r = ordered[ri];
      const rw = widths[ri] ?? 0;
      if (r === undefined) continue;
      const safe = r.isFallback ? sanitizeForWinAnsi(r.text) : r.text;
      if (safe.length > 0) {
        drawBiDiText(page, safe, {
          x: cursorX,
          y: opts.y,
          size: opts.size,
          font: r.font,
          color: opts.color,
          baseDir: r.isFallback ? 'ltr' : opts.baseDir,
        });
      }
      cursorX += rw;
    }
  };

  for (let sIdx = 0; sIdx < sections.length; sIdx += 1) {
    const sec = sections[sIdx];
    if (sec === undefined) continue;
    const dims: [number, number] = sec.landscape === true ? [PageSizes.A4[1], PageSizes.A4[0]] : [PageSizes.A4[0], PageSizes.A4[1]];
    let page = doc.addPage(dims);
    const { width, height } = page.getSize();
    const maxW = width - margin * 2;
    let y = height - 60;

    const headDir: 'rtl' | 'ltr' = hasFont && containsArabicScript(sec.heading) ? 'rtl' : 'ltr';
    drawMixedLine(page, fmt(sec.heading), {
      y,
      size: 16,
      primaryFont: bold,
      fallbackFont: latinBold,
      color: rgb(0.05, 0.22, 0.45),
      baseDir: headDir,
      pageWidth: width,
    });
    y -= 26;

    for (const rawLine of sec.lines) {
      const safeLine = fmt(rawLine);
      const lineDir: 'rtl' | 'ltr' = hasFont && containsArabicScript(safeLine) ? 'rtl' : 'ltr';
      const words = safeLine.split(/\s+/);
      let current = '';

      const flush = (lineText: string): void => {
        if (y < 54) {
          page = doc.addPage(dims);
          y = height - 54;
        }
        drawMixedLine(page, lineText, {
          y,
          size: 11,
          primaryFont: regular,
          fallbackFont: latinRegular,
          color: rgb(0.1, 0.14, 0.2),
          baseDir: lineDir,
          pageWidth: width,
        });
        y -= 17;
      };

      const measureSafe = (txt: string): number => {
        if (!hasFont) return measureBiDiTextWidth(sanitizeForWinAnsi(txt), regular, 11, 'ltr');
        return splitMixedFontRuns(txt, regular, latinRegular).reduce(
          (sum, r) => sum + measureBiDiTextWidth(r.isFallback ? sanitizeForWinAnsi(r.text) : r.text, r.font, 11, r.isFallback ? 'ltr' : lineDir),
          0,
        );
      };

      for (const word of words) {
        const candidate = current.length === 0 ? word : `${current} ${word}`;
        if (measureSafe(candidate) > maxW && current.length > 0) {
          flush(current);
          current = word;
        } else {
          current = candidate;
        }
      }
      if (current.length > 0) flush(current);
    }

    onProgress(40 + Math.round(((sIdx + 1) / Math.max(1, sections.length)) * 55), 'typesetting-office-pdf');
  }

  const saved = await doc.save({ useObjectStreams: true });
  onProgress(100, 'done');
  return [
    {
      fileName: sanitizeFileName(op.outputFileName, '.pdf'),
      mimeType: 'application/pdf',
      byteLength: saved.byteLength,
      buffer: toIndependentBuffer(saved),
    },
  ];
}
