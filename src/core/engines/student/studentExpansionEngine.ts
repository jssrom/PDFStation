import fontkit from '@pdf-lib/fontkit';
import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFHexString,
  PDFName,
  PDFNumber,
  PDFString,
  PageSizes,
  StandardFonts,
  rgb,
  type PDFFont,
} from 'pdf-lib';
import { PdfToolboxDomainError } from '../../errors';
import type { DocumentId, OutputArtifact } from '../../types';
import type { Stage5ToolOperation } from '../../types.student';
import { openLocalPdfJsDocument } from '../../rendering/pdfjsLoader';
import { drawBiDiText, measureBiDiTextWidth } from '../../utils/bidiPdfDraw';
import {
  containsArabicScript,
  prepareArabicPdfText,
  sanitizeFileName,
  sanitizeForWinAnsi,
} from '../../utils/securityUtils';
import { escapeCsvCell } from '../campus/extractionEngine';
import { extractRootOutlines } from '../structural/outlineBuilder';
import type { ProgressCallback } from '../structural/structuralEngine';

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

export interface ParsedCitationEntry {
  readonly authors: readonly string[];
  readonly year: string;
  readonly title: string;
  readonly venue: string;
  readonly volume?: string;
  readonly pages?: string;
  readonly doi?: string;
}

/**
 * Student 1: Offline BibTeX (.bib) and RIS (.ris) parser supporting Zotero & Mendeley exports.
 */
export function parseBibTexAndRis(rawText: string): readonly ParsedCitationEntry[] {
  const normalized = rawText.replace(/\r\n/g, '\n').trim();
  if (normalized.length === 0) return [];

  // Detect RIS format (lines starting with two uppercase letters + "  - ")
  if (/^TY\s{1,2}-/m.test(normalized)) {
    const entries: ParsedCitationEntry[] = [];
    const records = normalized.split(/^ER\s{1,2}-.*$/m);
    for (const rec of records) {
      const authors: string[] = [];
      let year = '';
      let title = '';
      let venue = '';
      let volume = '';
      let sp = '';
      let ep = '';
      let doi = '';

      for (const line of rec.split('\n')) {
        const m = /^([A-Z0-9]{2})\s+-\s*(.+)$/.exec(line.trim());
        if (m === null) continue;
        const tag = m[1] ?? '';
        const val = (m[2] ?? '').trim();
        if (tag === 'AU' || tag === 'A1') authors.push(val);
        else if ((tag === 'PY' || tag === 'Y1') && year === '') year = val.slice(0, 4);
        else if ((tag === 'TI' || tag === 'T1') && title === '') title = val;
        else if ((tag === 'JO' || tag === 'JF' || tag === 'T2' || tag === 'PB') && venue === '') venue = val;
        else if (tag === 'VL') volume = val;
        else if (tag === 'SP') sp = val;
        else if (tag === 'EP') ep = val;
        else if (tag === 'DO') doi = val;
      }

      if (title.length > 0 || authors.length > 0) {
        const pages = sp && ep ? `${sp}-${ep}` : sp;
        entries.push({
          authors: authors.length > 0 ? authors : ['Unknown Author'],
          year: year || 'n.d.',
          title: title || 'Untitled',
          venue,
          ...(volume ? { volume } : {}),
          ...(pages ? { pages } : {}),
          ...(doi ? { doi } : {}),
        });
      }
    }
    return entries;
  }

  // Parse BibTeX (@article{key, author={...}, title={...}, year={...}, ...})
  const entries: ParsedCitationEntry[] = [];
  const entryRegex = /@[a-zA-Z]+\s*\{[^,]+,([\s\S]*?)\n\s*\}/g;
  const fallbackChunks = normalized.split(/(?=@[a-zA-Z]+\s*\{)/).filter((c) => c.trim().startsWith('@'));
  const blocks: string[] = [];

  let m = entryRegex.exec(normalized);
  while (m !== null) {
    if (m[1] !== undefined) blocks.push(m[1]);
    m = entryRegex.exec(normalized);
  }
  const sourceBlocks = blocks.length > 0 ? blocks : fallbackChunks;

  for (const body of sourceBlocks) {
    const fields = new Map<string, string>();
    const fieldRegex = /([a-zA-Z]+)\s*=\s*(?:\{([^{}]*(?:\{[^{}]*\}[^{}]*)*)\}|"([^"]*)"|(\d+))/g;
    let fm = fieldRegex.exec(body);
    while (fm !== null) {
      const key = (fm[1] ?? '').toLowerCase();
      const rawVal = fm[2] ?? fm[3] ?? fm[4] ?? '';
      fields.set(key, rawVal.replace(/[{}]/g, '').replace(/\s+/g, ' ').trim());
      fm = fieldRegex.exec(body);
    }

    const title = fields.get('title') ?? '';
    const authorRaw = fields.get('author') ?? fields.get('editor') ?? '';
    if (title.length === 0 && authorRaw.length === 0) continue;

    const authors = authorRaw
      .split(/\s+and\s+|\s+و\s+/i)
      .map((a) => a.trim())
      .filter((a) => a.length > 0);
    const venue =
      fields.get('journal') ??
      fields.get('booktitle') ??
      fields.get('publisher') ??
      '';
    const volume = fields.get('volume');
    const pages = fields.get('pages')?.replace('--', '-');
    const doi = fields.get('doi');

    entries.push({
      authors: authors.length > 0 ? authors : ['Unknown Author'],
      year: fields.get('year') ?? 'n.d.',
      title: title || 'Untitled',
      venue,
      ...(volume !== undefined && volume.length > 0 ? { volume } : {}),
      ...(pages !== undefined && pages.length > 0 ? { pages } : {}),
      ...(doi !== undefined && doi.length > 0 ? { doi } : {}),
    });
  }

  return entries;
}

export function formatCitation(
  entry: ParsedCitationEntry,
  style: 'apa' | 'ieee',
  language: 'en' | 'ar',
  index1Based: number,
): string {
  const joiner = language === 'ar' ? '، و' : style === 'apa' ? ', & ' : ', and ';
  const authorsText =
    entry.authors.length <= 1
      ? (entry.authors[0] ?? 'Unknown')
      : `${entry.authors.slice(0, -1).join(language === 'ar' ? '، ' : ', ')}${joiner}${entry.authors.at(-1) ?? ''}`;

  const volPages = [
    entry.volume !== undefined ? (language === 'ar' ? `مجلد ${entry.volume}` : `vol. ${entry.volume}`) : '',
    entry.pages !== undefined ? (language === 'ar' ? `ص ${entry.pages}` : `pp. ${entry.pages}`) : '',
  ]
    .filter((s) => s.length > 0)
    .join(', ');

  if (style === 'ieee') {
    const pieces = [
      `[${String(index1Based)}] ${authorsText},`,
      `"${entry.title},"`,
      entry.venue ? `${entry.venue},` : '',
      volPages ? `${volPages},` : '',
      `${entry.year}.`,
      entry.doi ? `doi: ${entry.doi}` : '',
    ].filter((s) => s.length > 0);
    return pieces.join(' ');
  }

  // APA 7th style
  const apaPieces = [
    `${authorsText} (${entry.year}).`,
    `${entry.title}.`,
    entry.venue ? `${entry.venue}${volPages ? `, ${volPages}` : ''}.` : '',
    entry.doi ? `https://doi.org/${entry.doi}` : '',
  ].filter((s) => s.length > 0);
  return apaPieces.join(' ');
}

function wrapBiDiParagraph(
  text: string,
  font: PDFFont,
  size: number,
  maxWidth: number,
  dir: 'rtl' | 'ltr',
): readonly string[] {
  const words = text.split(/\s+/).filter((w) => w.length > 0);
  const lines: string[] = [];
  let current = '';
  for (const w of words) {
    const cand = current.length === 0 ? w : `${current} ${w}`;
    if (measureBiDiTextWidth(cand, font, size, dir) <= maxWidth) current = cand;
    else {
      if (current.length > 0) lines.push(current);
      current = w;
    }
  }
  if (current.length > 0) lines.push(current);
  return lines;
}

export async function executeBibTexReferences(
  op: Extract<Stage5ToolOperation, { readonly tool: 'bibtex-references' }>,
  sourceBuffers: Readonly<Record<DocumentId, ArrayBuffer>>,
  onProgress: ProgressCallback,
): Promise<{ readonly artifacts: readonly OutputArtifact[]; readonly extractedText: string }> {
  onProgress(10, 'parsing-citations');
  const parsed = parseBibTexAndRis(op.bibOrRisText);
  if (parsed.length === 0) {
    throw new PdfToolboxDomainError('EMPTY_PAGE_SELECTION', 'No valid BibTeX (@article{...}) or RIS (TY  - ...) entries found.');
  }

  // Sort alphabetically for APA; preserve citation order for IEEE
  const ordered =
    op.style === 'apa'
      ? [...parsed].sort((a, b) => (a.authors[0] ?? '').localeCompare(b.authors[0] ?? ''))
      : parsed;

  const formattedLines = ordered.map((entry, idx) =>
    formatCitation(entry, op.style, op.language, idx + 1),
  );

  onProgress(35, 'typesetting-references');
  const doc =
    op.documentId !== undefined
      ? await PDFDocument.load(getBytes(sourceBuffers, op.documentId), { updateMetadata: false })
      : await PDFDocument.create();

  const unicodeBytes =
    op.arabicFontBytes !== undefined && op.arabicFontBytes.byteLength > 0 ? op.arabicFontBytes : null;
  let regularFont: PDFFont;
  let boldFont: PDFFont;
  if (unicodeBytes !== null) {
    doc.registerFontkit(fontkit);
    regularFont = await doc.embedFont(new Uint8Array(unicodeBytes), {
      subset: false,
      features: { liga: true, rlig: true, calt: true, mark: true, mkmk: true },
    });
    boldFont = regularFont;
  } else {
    regularFont = await doc.embedFont(StandardFonts.Helvetica);
    boldFont = await doc.embedFont(StandardFonts.HelveticaBold);
  }

  const isRtl = op.language === 'ar' && unicodeBytes !== null;
  const dir: 'rtl' | 'ltr' = isRtl ? 'rtl' : 'ltr';
  const fmt = (t: string): string => (unicodeBytes !== null ? prepareArabicPdfText(t) : sanitizeForWinAnsi(t));

  let page = doc.addPage(PageSizes.A4);
  const { width, height } = page.getSize();
  const margin = 52;
  const maxW = width - margin * 2;
  let y = height - 68;

  const heading = fmt(
    isRtl
      ? `قائمة المراجع (${op.style.toUpperCase()})`
      : `References (${op.style.toUpperCase()})`,
  );
  const headW = measureBiDiTextWidth(heading, boldFont, 18, dir);
  drawBiDiText(page, heading, {
    x: isRtl ? Math.max(margin, width - margin - headW) : margin,
    y,
    size: 18,
    font: boldFont,
    color: rgb(0.06, 0.18, 0.38),
    baseDir: dir,
  });
  y -= 34;

  for (let i = 0; i < formattedLines.length; i += 1) {
    const rawCit = formattedLines[i] ?? '';
    const safeCit = fmt(rawCit);
    const wrapped = wrapBiDiParagraph(safeCit, regularFont, 10.5, maxW - 18, dir);
    for (let lIdx = 0; lIdx < wrapped.length; lIdx += 1) {
      const line = wrapped[lIdx] ?? '';
      if (y < 60) {
        page = doc.addPage(PageSizes.A4);
        y = height - 64;
      }
      // Hanging indent on continuation lines
      const indent = lIdx === 0 ? 0 : 18;
      const lw = measureBiDiTextWidth(line, regularFont, 10.5, dir);
      const x = isRtl ? Math.max(margin, width - margin - indent - lw) : margin + indent;
      drawBiDiText(page, line, { x, y, size: 10.5, font: regularFont, color: rgb(0.12, 0.15, 0.22), baseDir: dir });
      y -= 16;
    }
    y -= 8;
    onProgress(40 + Math.round(((i + 1) / formattedLines.length) * 50), 'typesetting-references');
  }

  const saved = await doc.save({ useObjectStreams: true });
  onProgress(100, 'done');
  return {
    extractedText: formattedLines.join('\n\n'),
    artifacts: [
      {
        fileName: op.outputFileName,
        mimeType: 'application/pdf',
        byteLength: saved.byteLength,
        buffer: toIndependentBuffer(saved),
      },
    ],
  };
}

export interface ChapterWordCountEntry {
  readonly chapterTitle: string;
  readonly startPage: number;
  readonly endPage: number;
  readonly wordCount: number;
  readonly overLimit: boolean;
}

export function countWordsInString(text: string): number {
  const cleaned = text.trim();
  if (cleaned.length === 0) return 0;
  return cleaned.split(/[\s\u200B]+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length;
}

/**
 * Student 2: Chapter Word Count against a limit, excluding cover & references pages.
 */
export async function executeChapterWordCount(
  op: Extract<Stage5ToolOperation, { readonly tool: 'chapter-word-count' }>,
  sourceBuffers: Readonly<Record<DocumentId, ArrayBuffer>>,
  onProgress: ProgressCallback,
): Promise<{ readonly artifacts: readonly OutputArtifact[]; readonly extractedText: string; readonly chapters: readonly ChapterWordCountEntry[] }> {
  onProgress(10, 'reading-document');
  const bytes = getBytes(sourceBuffers, op.documentId);
  const libDoc = await PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false });
  const outlines = extractRootOutlines(libDoc);
  const pdfJsDoc = await openLocalPdfJsDocument(bytes);

  const pageWords: number[] = [];
  try {
    for (let i = 0; i < pdfJsDoc.numPages; i += 1) {
      const page = await pdfJsDoc.getPage(i + 1);
      try {
        const tc = await page.getTextContent();
        const str = tc.items.map((it) => it.str ?? '').join(' ');
        pageWords.push(countWordsInString(str));
      } finally {
        page.cleanup();
      }
      onProgress(15 + Math.round(((i + 1) / Math.max(1, pdfJsDoc.numPages)) * 75), 'counting-words');
    }
  } finally {
    await pdfJsDoc.destroy();
  }

  const totalPages = pageWords.length;
  const bodyStart0 = Math.max(0, Math.min(totalPages, Math.floor(op.excludeCoverPages)));
  const bodyEnd0 = Math.max(bodyStart0, totalPages - Math.max(0, Math.floor(op.excludeLastPages)));

  const chapters: ChapterWordCountEntry[] = [];
  const validBookmarks = outlines
    .filter((b) => b.targetPageIndex >= bodyStart0 && b.targetPageIndex < bodyEnd0)
    .sort((a, b) => a.targetPageIndex - b.targetPageIndex);

  if (validBookmarks.length > 0) {
    for (let i = 0; i < validBookmarks.length; i += 1) {
      const cur = validBookmarks[i];
      if (cur === undefined) continue;
      const start0 = cur.targetPageIndex;
      const nextBm = validBookmarks[i + 1];
      const end0 = nextBm !== undefined ? Math.max(start0, nextBm.targetPageIndex - 1) : bodyEnd0 - 1;
      let sum = 0;
      for (let p = start0; p <= end0; p += 1) sum += pageWords[p] ?? 0;
      chapters.push({
        chapterTitle: cur.title,
        startPage: start0 + 1,
        endPage: end0 + 1,
        wordCount: sum,
        overLimit: op.wordLimitPerChapter > 0 && sum > op.wordLimitPerChapter,
      });
    }
  } else {
    let bodySum = 0;
    for (let p = bodyStart0; p < bodyEnd0; p += 1) bodySum += pageWords[p] ?? 0;
    chapters.push({
      chapterTitle: 'Main Body (No Bookmarks Found)',
      startPage: bodyStart0 + 1,
      endPage: Math.max(bodyStart0 + 1, bodyEnd0),
      wordCount: bodySum,
      overLimit: op.wordLimitPerChapter > 0 && bodySum > op.wordLimitPerChapter,
    });
  }

  const totalBodyWords = chapters.reduce((acc, c) => acc + c.wordCount, 0);
  const flaggedCount = chapters.filter((c) => c.overLimit).length;
  const mdLines = [
    `# Chapter Word Count Report (Limit: ${String(op.wordLimitPerChapter)} words/chapter)`,
    `Excluded: first ${String(op.excludeCoverPages)} cover page(s), last ${String(op.excludeLastPages)} reference page(s).`,
    `Total Body Words: **${String(totalBodyWords)}** | Over-Limit Chapters: **${String(flaggedCount)}**`,
    '',
  ];
  const csvLines = ['Chapter,Pages,Word Count,Limit,Status'];
  for (const ch of chapters) {
    const status = ch.overLimit ? 'OVER LIMIT' : 'OK';
    const rangeStr = `${String(ch.startPage)}-${String(ch.endPage)}`;
    mdLines.push(`- **${ch.chapterTitle}** (p. ${rangeStr}): **${String(ch.wordCount)}** words — ${ch.overLimit ? '⚠ OVER LIMIT' : '✓ OK'}`);
    csvLines.push([escapeCsvCell(ch.chapterTitle), rangeStr, String(ch.wordCount), String(op.wordLimitPerChapter), status].join(','));
  }

  const reportText = mdLines.join('\n');
  const csvBytes = new TextEncoder().encode(`\uFEFF${csvLines.join('\n')}`);
  onProgress(100, 'done');
  return {
    chapters,
    extractedText: reportText,
    artifacts: [
      {
        fileName: sanitizeFileName(`${op.outputBaseName}-word-count`, '.csv'),
        mimeType: 'text/csv',
        byteLength: csvBytes.byteLength,
        buffer: toIndependentBuffer(csvBytes),
      },
    ],
  };
}

/**
 * Turns a study sentence into a fill-in-the-blank prompt by masking the longest meaningful word.
 */
export function buildFillInTheBlankQuestion(sentence: string): { readonly prompt: string; readonly answer: string } {
  const words = sentence.trim().split(/\s+/);
  let bestIdx = -1;
  let bestLen = 0;
  words.forEach((w, idx) => {
    const clean = w.replace(/[^\p{L}\p{N}]/gu, '');
    if (clean.length > bestLen && clean.length >= 4) {
      bestLen = clean.length;
      bestIdx = idx;
    }
  });
  if (bestIdx === -1) {
    return { prompt: `${sentence.trim()} ________`, answer: sentence.trim() };
  }
  const chosen = words[bestIdx] ?? '';
  const cleanAnswer = chosen.replace(/[^\p{L}\p{N}]/gu, '');
  const maskedWords = words.map((w, idx) => (idx === bestIdx ? '____________' : w));
  return { prompt: maskedWords.join(' '), answer: cleanAnswer || chosen };
}

/**
 * Student 4: Quiz Yourself from Highlights — builds a printable fill-in-the-blank worksheet PDF
 * from highlighted sentences, with a dedicated Answer Key on the last page!
 */
export async function executeHighlightsToQuiz(
  op: Extract<Stage5ToolOperation, { readonly tool: 'highlights-to-quiz' }>,
  sourceBuffers: Readonly<Record<DocumentId, ArrayBuffer>>,
  onProgress: ProgressCallback,
): Promise<readonly OutputArtifact[]> {
  onProgress(10, 'extracting-highlights-for-quiz');
  const bytes = getBytes(sourceBuffers, op.documentId);
  const srcDoc = await PDFDocument.load(bytes, { updateMetadata: false });
  const pdfJsDoc = await openLocalPdfJsDocument(bytes);
  const sentences: { readonly page: number; readonly text: string }[] = [];

  try {
    const pages = srcDoc.getPages();
    for (let i = 0; i < pages.length; i += 1) {
      const page = pages[i];
      if (page === undefined) continue;
      const annots = page.node.lookupMaybe(PDFName.of('Annots'), PDFArray);
      if (annots === undefined) continue;

      let pageItems: readonly { readonly x: number; readonly y: number; readonly w: number; readonly h: number; readonly str: string }[] | null = null;
      const loadItems = async (): Promise<readonly { readonly x: number; readonly y: number; readonly w: number; readonly h: number; readonly str: string }[]> => {
        if (pageItems !== null) return pageItems;
        if (i + 1 > pdfJsDoc.numPages) { pageItems = []; return pageItems; }
        const jp = await pdfJsDoc.getPage(i + 1);
        try {
          const tc = await jp.getTextContent();
          pageItems = tc.items
            .filter((it) => typeof it.str === 'string' && it.str.trim().length > 0 && it.transform !== undefined)
            .map((it) => {
              const tr = it.transform;
              const h = Math.max(6, Math.abs(tr?.[3] ?? 10));
              const w = typeof it.width === 'number' && it.width > 0 ? it.width : (it.str?.length ?? 1) * h * 0.5;
              return { x: tr?.[4] ?? 0, y: tr?.[5] ?? 0, w, h, str: (it.str ?? '').trim() };
            });
        } finally { jp.cleanup(); }
        return pageItems;
      };

      for (let j = 0; j < annots.size(); j += 1) {
        const dict = annots.lookupMaybe(j, PDFDict);
        if (dict === undefined) continue;
        const stObj = dict.get(PDFName.of('Subtype'));
        const st = stObj instanceof PDFName ? stObj.decodeText() : '';
        if (st !== 'Highlight' && st !== 'Underline' && st !== 'Text' && st !== 'FreeText') continue;

        const cObj = dict.get(PDFName.of('Contents'));
        const contentTxt = cObj instanceof PDFString || cObj instanceof PDFHexString ? cObj.decodeText().trim() : '';

        let extracted = contentTxt;
        const rect = dict.lookupMaybe(PDFName.of('Rect'), PDFArray);
        if (extracted.length === 0 && rect !== undefined && rect.size() >= 4) {
          const nums = [0, 1, 2, 3].map((k) => { const o = rect.get(k); return o instanceof PDFNumber ? o.asNumber() : 0; });
          const x0 = Math.min(nums[0] ?? 0, nums[2] ?? 0);
          const x1 = Math.max(nums[0] ?? 0, nums[2] ?? 0);
          const y0 = Math.min(nums[1] ?? 0, nums[3] ?? 0);
          const y1 = Math.max(nums[1] ?? 0, nums[3] ?? 0);
          const items = await loadItems();
          const hit = items.filter((it) => it.x + it.w / 2 >= x0 - 4 && it.x + it.w / 2 <= x1 + 4 && it.y + it.h / 2 >= y0 - 4 && it.y + it.h / 2 <= y1 + 4);
          extracted = hit.map((h) => h.str).join(' ').trim();
        }
        if (extracted.length > 0) sentences.push({ page: i + 1, text: extracted });
      }
      onProgress(15 + Math.round(((i + 1) / Math.max(1, pages.length)) * 45), 'reading-highlights');
    }
  } finally {
    await pdfJsDoc.destroy();
  }

  if (sentences.length === 0) {
    throw new PdfToolboxDomainError('EMPTY_PAGE_SELECTION', 'No highlights or notes with text were found to generate quiz questions.');
  }

  const outDoc = await PDFDocument.create();
  const unicodeBytes = op.arabicFontBytes !== undefined && op.arabicFontBytes.byteLength > 0 ? op.arabicFontBytes : null;
  let regularFont: PDFFont;
  let boldFont: PDFFont;
  if (unicodeBytes !== null) {
    outDoc.registerFontkit(fontkit);
    regularFont = await outDoc.embedFont(new Uint8Array(unicodeBytes), { subset: false, features: { liga: true, rlig: true, calt: true, mark: true, mkmk: true } });
    boldFont = regularFont;
  } else {
    regularFont = await outDoc.embedFont(StandardFonts.Helvetica);
    boldFont = await outDoc.embedFont(StandardFonts.HelveticaBold);
  }
  const fmt = (t: string): string => (unicodeBytes !== null ? prepareArabicPdfText(t) : sanitizeForWinAnsi(t));
  const isArabicQuiz = unicodeBytes !== null && sentences.some((s) => containsArabicScript(s.text));
  const dir: 'rtl' | 'ltr' = isArabicQuiz ? 'rtl' : 'ltr';

  let qPage = outDoc.addPage(PageSizes.A4);
  const { width, height } = qPage.getSize();
  const margin = 48;
  let y = height - 64;

  const heading = fmt(op.title.trim() || (isArabicQuiz ? 'اختبار المراجعة الذاتي (أكمل الفراغ)' : 'Self-Study Fill-in-the-Blank Quiz'));
  const hw = measureBiDiTextWidth(heading, boldFont, 17, dir);
  drawBiDiText(qPage, heading, { x: isArabicQuiz ? Math.max(margin, width - margin - hw) : margin, y, size: 17, font: boldFont, color: rgb(0.06, 0.18, 0.4), baseDir: dir });
  y -= 34;

  const qaList = sentences.map((s) => ({ page: s.page, ...buildFillInTheBlankQuestion(s.text) }));
  qaList.forEach((qa, idx) => {
    const qLine = fmt(`${String(idx + 1)}. ${qa.prompt} (p. ${String(qa.page)})`);
    const wrapped = wrapBiDiParagraph(qLine, regularFont, 11.5, width - margin * 2, dir);
    for (const line of wrapped) {
      if (y < 68) { qPage = outDoc.addPage(PageSizes.A4); y = height - 60; }
      const lw = measureBiDiTextWidth(line, regularFont, 11.5, dir);
      drawBiDiText(qPage, line, { x: isArabicQuiz ? Math.max(margin, width - margin - lw) : margin, y, size: 11.5, font: regularFont, color: rgb(0.1, 0.14, 0.22), baseDir: dir });
      y -= 18;
    }
    y -= 10;
  });

  // Dedicated Answer Key on the last page!
  const keyPage = outDoc.addPage(PageSizes.A4);
  let ky = height - 64;
  const keyTitle = fmt(isArabicQuiz ? 'نموذج الإجابات' : 'Answer Key');
  const kw = measureBiDiTextWidth(keyTitle, boldFont, 17, dir);
  drawBiDiText(keyPage, keyTitle, { x: isArabicQuiz ? Math.max(margin, width - margin - kw) : margin, y: ky, size: 17, font: boldFont, color: rgb(0.04, 0.42, 0.26), baseDir: dir });
  ky -= 32;

  qaList.forEach((qa, idx) => {
    if (ky < 56) return;
    const ans = fmt(`${String(idx + 1)}. ${qa.answer}   (Page ${String(qa.page)})`);
    const aw = measureBiDiTextWidth(ans, regularFont, 11, dir);
    drawBiDiText(keyPage, ans, { x: isArabicQuiz ? Math.max(margin, width - margin - aw) : margin, y: ky, size: 11, font: regularFont, color: rgb(0.12, 0.16, 0.24), baseDir: dir });
    ky -= 20;
  });

  const saved = await outDoc.save({ useObjectStreams: true });
  onProgress(100, 'done');
  return [{ fileName: op.outputFileName, mimeType: 'application/pdf', byteLength: saved.byteLength, buffer: toIndependentBuffer(saved) }];
}
