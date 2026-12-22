import { zipSync, strToU8 } from 'fflate';
import { PdfToolboxDomainError } from '../../errors';
import type { DocumentId, OutputArtifact } from '../../types';
import type { CampusToolOperation } from '../../types.campus';
import { openLocalPdfJsDocument, type PdfJsTextItem } from '../../rendering/pdfjsLoader';
import { DEFAULT_ARABIC_REPAIR_OPTIONS, runArabicRepairPipeline } from '../arabic/arabicRepairPipeline';
import { stripControlAndInvisibleChars } from '../arabic/arabicTextCore';
import { createRobustTextSource } from '../arabic/robustPageText';
import type { ProgressCallback } from '../structural/structuralEngine';
import { reconstructLinesByCoordinates } from './arabicTextFixer';
import { splitIntoReadingBlocks } from './columnLayout';

/**
 * Suggestion 2 (v5.9): PDF to Word (.docx), with Arabic paragraphs that open right-to-left.
 *
 * Text comes from the same Arabic-aware reading as the Text Fixer (lines rebuilt from positions,
 * MuPDF for pages whose pdf.js text lost letters, reversed lines repaired). Lines are joined into
 * paragraphs by line spacing, large or bold short lines become headings, and every PDF page starts
 * a new Word page. Columns are read one after the other (see columnLayout.ts). Pictures, tables and exact layout are not kept: this is for getting editable
 * text out, which is what people usually need from "PDF to Word".
 */

export interface WordParagraph {
  readonly text: string;
  readonly heading: 0 | 1 | 2;
  readonly rtl: boolean;
}

export interface WordPage {
  readonly paragraphs: readonly WordParagraph[];
  /** True when the page had no text layer (a scan): the .docx says so on that page. */
  readonly noText: boolean;
}

const ARABIC_RX = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/;

interface LineInfo {
  readonly text: string;
  readonly y: number;
  readonly size: number;
  readonly bold: boolean;
  /** Width of the line on the page, in points (0 when unknown). */
  readonly width?: number;
}

/** One rebuilt line per row of items, with its baseline, size and boldness. */
function linesWithMetrics(items: readonly PdfJsTextItem[]): readonly LineInfo[] {
  const rows: { y: number; size: number; bold: boolean; items: PdfJsTextItem[] }[] = [];
  for (const it of items) {
    const s = stripControlAndInvisibleChars(it.str ?? '');
    const tr = it.transform;
    if (s.trim().length === 0 || tr === undefined) continue;
    const y = tr[5] ?? 0;
    const size = Math.hypot(tr[2] ?? 0, tr[3] ?? 0) || 12;
    const bold = /bold|black|heavy|semibold/i.test(it.fontName ?? '');
    const row = rows.find((r) => Math.abs(r.y - y) <= Math.max(3, Math.min(r.size, size) * 0.42));
    if (row !== undefined) {
      row.items.push(it);
      row.size = Math.max(row.size, size);
      row.bold = row.bold || bold;
    } else {
      rows.push({ y, size, bold, items: [it] });
    }
  }
  return rows
    .sort((a, b) => b.y - a.y)
    .map((r) => {
      const rebuilt = reconstructLinesByCoordinates(r.items).replace(/\n+/g, ' ');
      const repaired = runArabicRepairPipeline(rebuilt, { ...DEFAULT_ARABIC_REPAIR_OPTIONS, directionMode: 'auto' }).repairedText;
      const xs = r.items.map((it) => it.transform?.[4] ?? 0);
      const ends = r.items.map((it) => (it.transform?.[4] ?? 0) + (typeof it.width === 'number' ? it.width : 0));
      const width = Math.max(...ends) - Math.min(...xs);
      return { text: repaired.replace(/\s+/g, ' ').trim(), y: r.y, size: r.size, bold: r.bold, width };
    })
    .filter((l) => l.text.length > 0);
}

function bodySizeOf(lines: readonly LineInfo[]): number {
  const sizes = lines.map((l) => l.size).sort((a, b) => a - b);
  return sizes[Math.floor(sizes.length / 2)] ?? 12;
}

/** Blocks in reading order → paragraphs, joining a sentence that runs on into the next column. */
export function paragraphsOfPage(items: readonly PdfJsTextItem[]): readonly WordParagraph[] {
  const blocks = splitIntoReadingBlocks(items).map(linesWithMetrics).filter((b) => b.length > 0);
  const body = bodySizeOf(blocks.flat());
  const out: WordParagraph[] = [];
  for (const block of blocks) {
    const [next, ...rest] = groupLinesIntoParagraphs(block, body);
    if (next === undefined) continue;
    const last = out.at(-1);
    const runsOn = last !== undefined && last.heading === 0 && next.heading === 0 && last.rtl === next.rtl && !/[.!?؟:؛)\]»"”]$/.test(last.text);
    if (runsOn) out[out.length - 1] = { ...last, text: `${last.text} ${next.text}` };
    else out.push(next);
    out.push(...rest);
  }
  return out;
}

/** Lines → paragraphs: a bigger gap than usual, a size change or a heading-looking line breaks. */
export function groupLinesIntoParagraphs(lines: readonly LineInfo[], pageBodySize?: number): readonly WordParagraph[] {
  if (lines.length === 0) return [];
  const body = pageBodySize ?? bodySizeOf(lines);
  const gaps: number[] = [];
  for (let i = 1; i < lines.length; i += 1) {
    const g = (lines[i - 1]?.y ?? 0) - (lines[i]?.y ?? 0);
    if (g > 0) gaps.push(g);
  }
  gaps.sort((a, b) => a - b);
  const normalGap = gaps[Math.floor(gaps.length / 2)] ?? body * 1.4;
  // The last line of a paragraph is usually short; a full-width line is followed by more of it.
  const fullWidth = Math.max(0, ...lines.map((l) => l.width ?? 0));
  const endsParagraph = (l: LineInfo): boolean =>
    fullWidth > 0 && (l.width ?? fullWidth) < fullWidth * 0.72 && /[.!?؟:،؛)\]»]$|[\d\u0660-\u0669]$/.test(l.text);

  const headingLevel = (l: LineInfo): 0 | 1 | 2 => {
    const short = l.text.split(/\s+/).length <= 14;
    if (!short) return 0;
    if (l.size >= body * 1.45) return 1;
    if (l.size >= body * 1.15 || (l.bold && l.size >= body * 0.98 && l.text.length <= 80)) return 2;
    return 0;
  };

  const out: WordParagraph[] = [];
  let buf: string[] = [];
  let bufHeading: 0 | 1 | 2 = 0;
  const flush = (): void => {
    if (buf.length === 0) return;
    const text = buf.join(' ').replace(/\s+/g, ' ').trim();
    out.push({ text, heading: bufHeading, rtl: ARABIC_RX.test(text) && !/^[\x20-\x7E]+$/.test(text) });
    buf = [];
    bufHeading = 0;
  };
  lines.forEach((l, i) => {
    const prev = i > 0 ? lines[i - 1] : undefined;
    const level = headingLevel(l);
    const gap = prev !== undefined ? prev.y - l.y : 0;
    const breaks =
      prev === undefined ||
      level !== 0 ||
      bufHeading !== 0 ||
      gap > normalGap * 1.45 ||
      endsParagraph(prev) ||
      Math.abs(l.size - prev.size) > body * 0.15;
    if (breaks) flush();
    buf.push(l.text);
    if (level !== 0) bufHeading = level;
  });
  flush();
  return out;
}

const xmlEscape = (s: string): string =>
  s
    // eslint-disable-next-line no-control-regex -- control characters are not allowed in XML 1.0
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

function paragraphXml(p: WordParagraph, pageBreakBefore: boolean): string {
  const style = p.heading === 1 ? '<w:pStyle w:val="Heading1"/>' : p.heading === 2 ? '<w:pStyle w:val="Heading2"/>' : '';
  // No <w:jc>: a right-to-left paragraph starts at the right by itself, and in one "right" means the
  // far end, which is the left side of the page.
  const bidi = p.rtl ? '<w:bidi/>' : '';
  const brk = pageBreakBefore ? '<w:pageBreakBefore/>' : '';
  const rPr = p.rtl ? '<w:rPr><w:rtl/></w:rPr>' : '';
  return `<w:p><w:pPr>${style}${brk}${bidi}</w:pPr><w:r>${rPr}<w:t xml:space="preserve">${xmlEscape(p.text)}</w:t></w:r></w:p>`;
}

export function buildDocx(pages: readonly WordPage[], title: string): Uint8Array {
  const anyRtl = pages.some((pg) => pg.paragraphs.some((p) => p.rtl));
  const body = pages
    .map((pg, i) => {
      const paras =
        pg.noText || pg.paragraphs.length === 0
          ? [{ text: anyRtl ? `[الصفحة ${String(i + 1)}: صورة بلا نص — شغّل «استخراج النص (OCR)» أولاً]` : `[Page ${String(i + 1)}: an image with no text — run OCR first]`, heading: 0 as const, rtl: anyRtl }]
          : pg.paragraphs;
      return paras.map((p, j) => paragraphXml(p, i > 0 && j === 0)).join('');
    })
    .join('');
  const lang = anyRtl ? 'ar-OM' : 'en-US';
  const document = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1134" w:header="567" w:footer="567" w:gutter="0"/>${anyRtl ? '<w:bidi/>' : ''}</w:sectPr></w:body></w:document>`;
  const font = 'Arial';
  const styles = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
<w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="${font}" w:hAnsi="${font}" w:cs="${font}" w:eastAsia="${font}"/><w:sz w:val="24"/><w:szCs w:val="24"/><w:lang w:val="${lang}" w:bidi="ar-OM"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="160" w:line="300" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>
<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style>
<w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:keepNext/><w:spacing w:before="240" w:after="120"/><w:outlineLvl w:val="0"/></w:pPr><w:rPr><w:b/><w:bCs/><w:sz w:val="36"/><w:szCs w:val="36"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:keepNext/><w:spacing w:before="200" w:after="80"/><w:outlineLvl w:val="1"/></w:pPr><w:rPr><w:b/><w:bCs/><w:sz w:val="28"/><w:szCs w:val="28"/></w:rPr></w:style>
</w:styles>`;
  const files = {
    '[Content_Types].xml': strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>`),
    '_rels/.rels': strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>`),
    'word/_rels/document.xml.rels': strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`),
    'word/document.xml': strToU8(document),
    'word/styles.xml': strToU8(styles),
    'docProps/core.xml': strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>${xmlEscape(title)}</dc:title><dc:language>${lang}</dc:language></cp:coreProperties>`),
  };
  return zipSync(files, { level: 6 });
}

export async function executePdfToWord(
  op: Extract<CampusToolOperation, { readonly tool: 'pdf-to-word' }>,
  sourceBuffers: Readonly<Record<DocumentId, ArrayBuffer>>,
  onProgress: ProgressCallback,
): Promise<{ readonly artifacts: readonly OutputArtifact[]; readonly extractedText: string }> {
  const buf = sourceBuffers[op.documentId];
  if (buf === undefined) throw new PdfToolboxDomainError('UNKNOWN_PROCESSING_ERROR', `Missing document: ${op.documentId}`);
  onProgress(10, 'reading-text');
  const doc = await openLocalPdfJsDocument(new Uint8Array(buf));
  const source = createRobustTextSource(buf);
  const pages: WordPage[] = [];
  try {
    for (let i = 0; i < doc.numPages; i += 1) {
      const page = await doc.getPage(i + 1);
      try {
        const tc = await page.getTextContent();
        const { items } = await source.pageItems(i, tc.items);
        const paragraphs = paragraphsOfPage(items);
        pages.push({ paragraphs, noText: paragraphs.length === 0 });
      } finally {
        page.cleanup();
      }
      onProgress(10 + Math.round(((i + 1) / Math.max(1, doc.numPages)) * 80), 'building-word-file');
    }
  } finally {
    source.close();
    await doc.destroy();
  }
  if (pages.every((p) => p.noText)) {
    throw new PdfToolboxDomainError(
      'NO_TEXT_LAYER',
      'This PDF has no text, only page images (a scan). Run Extract Text (OCR) first, then convert the result to Word.',
    );
  }
  const title = op.outputFileName.replace(/\.docx$/i, '');
  const bytes = buildDocx(pages, title);
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const preview = pages
    .map((p, i) => `--- ${String(i + 1)} ---\n${p.paragraphs.map((x) => (x.heading > 0 ? `# ${x.text}` : x.text)).join('\n')}`)
    .join('\n\n');
  onProgress(100, 'done');
  return {
    extractedText: preview.slice(0, 20000),
    artifacts: [
      {
        fileName: op.outputFileName,
        mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        byteLength: copy.byteLength,
        buffer: copy.buffer,
      },
    ],
  };
}
