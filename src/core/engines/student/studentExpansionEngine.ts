import fontkit from '../../utils/arabicFontkit';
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
import {
  countNormalizedWords,
  detectChapterHeadingsFromPageItems,
} from '../arabic/arabicTextCore';
import { openLocalPdfJsDocument, type PdfJsTextItem } from '../../rendering/pdfjsLoader';
import { drawBiDiText, measureBiDiTextWidth } from '../../utils/bidiPdfDraw';
import {
  containsArabicScript,
  prepareArabicPdfText,
  sanitizeFileName,
  sanitizeForWinAnsi,
} from '../../utils/securityUtils';
import { escapeCsvCell } from '../campus/extractionEngine';
import { reconstructLinesByCoordinates } from '../campus/arabicTextFixer';
import { createRobustTextSource } from '../arabic/robustPageText';
import { extractRootOutlines } from '../structural/outlineBuilder';
import type { ProgressCallback } from '../structural/structuralEngine';
import { savePdfClean } from '../../utils/pdfCleanSave';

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
  readonly issue?: string;
  readonly pages?: string;
  readonly doi?: string;
  readonly url?: string;
}

/**
 * Brace-counting BibTeX entry splitter — handles single-line @misc{...} entries,
 * nested braces, and mixed RIS+BibTeX inputs without ever swallowing the next entry.
 */
function extractBibTexBodies(input: string): readonly string[] {
  const bodies: string[] = [];
  let i = 0;
  while (i < input.length) {
    const atIdx = input.indexOf('@', i);
    if (atIdx === -1) break;
    const openBrace = input.indexOf('{', atIdx);
    if (openBrace === -1) break;
    const header = input.slice(atIdx + 1, openBrace).trim();
    if (!/^[a-zA-Z]+$/.test(header) || /^(?:comment|preamble|string)$/i.test(header)) {
      i = openBrace + 1;
      continue;
    }
    let depth = 0;
    let endIdx = -1;
    for (let j = openBrace; j < input.length; j += 1) {
      const ch = input[j];
      if (ch === '{') depth += 1;
      else if (ch === '}') {
        depth -= 1;
        if (depth === 0) {
          endIdx = j;
          break;
        }
      }
    }
    if (endIdx === -1) break;
    const inner = input.slice(openBrace + 1, endIdx);
    const firstComma = inner.indexOf(',');
    if (firstComma !== -1) {
      bodies.push(inner.slice(firstComma + 1));
    }
    i = endIdx + 1;
  }
  return bodies;
}

function parseBibTexFields(body: string): ReadonlyMap<string, string> {
  const fields = new Map<string, string>();
  let i = 0;
  const len = body.length;
  while (i < len) {
    while (i < len && /[\s,]/.test(body[i] ?? '')) i += 1;
    if (i >= len) break;
    const keyStart = i;
    while (i < len && /[a-zA-Z0-9_-]/.test(body[i] ?? '')) i += 1;
    const key = body.slice(keyStart, i).toLowerCase();
    while (i < len && /\s/.test(body[i] ?? '')) i += 1;
    if (body[i] !== '=') {
      while (i < len && body[i] !== ',') i += 1;
      continue;
    }
    i += 1; // skip '='
    while (i < len && /\s/.test(body[i] ?? '')) i += 1;
    if (i >= len) break;

    let val = '';
    const ch = body[i];
    if (ch === '{') {
      let depth = 0;
      const start = i + 1;
      for (; i < len; i += 1) {
        if (body[i] === '{') depth += 1;
        else if (body[i] === '}') {
          depth -= 1;
          if (depth === 0) {
            val = body.slice(start, i);
            i += 1;
            break;
          }
        }
      }
    } else if (ch === '"') {
      i += 1;
      const start = i;
      while (i < len && body[i] !== '"') i += 1;
      val = body.slice(start, i);
      if (i < len) i += 1;
    } else {
      const start = i;
      while (i < len && body[i] !== ',' && body[i] !== '\n') i += 1;
      val = body.slice(start, i);
    }

    if (key.length > 0) {
      fields.set(key, val.replace(/[{}]/g, '').replace(/\s+/g, ' ').trim());
    }
  }
  return fields;
}

function parseRisRecords(input: string): readonly ParsedCitationEntry[] {
  if (!/^TY\s{1,2}-/m.test(input)) return [];
  const entries: ParsedCitationEntry[] = [];
  const records = input.split(/^ER\s{1,2}-.*$/m);
  for (const rec of records) {
    if (!/^TY\s{1,2}-/m.test(rec)) continue;
    const authors: string[] = [];
    let year = '';
    let title = '';
    let venue = '';
    let volume = '';
    let issue = '';
    let sp = '';
    let ep = '';
    let doi = '';
    let url = '';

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
      else if (tag === 'IS') issue = val;
      else if (tag === 'SP') sp = val;
      else if (tag === 'EP') ep = val;
      else if (tag === 'DO') doi = val;
      else if ((tag === 'UR' || tag === 'L1') && url === '') url = val;
    }

    if (title.length > 0 || authors.length > 0) {
      const pages = sp && ep ? `${sp}–${ep}` : sp;
      entries.push({
        authors,
        year: year || 'n.d.',
        title: title || 'Untitled',
        venue,
        ...(volume ? { volume } : {}),
        ...(issue ? { issue } : {}),
        ...(pages ? { pages } : {}),
        ...(doi ? { doi } : {}),
        ...(url ? { url } : {}),
      });
    }
  }
  return entries;
}

/**
 * Critical 4: Parses BOTH BibTeX (.bib) and RIS (.ris) entries cleanly — even when mixed
 * in the same input or written on a single line.
 */
export function parseBibTexAndRis(rawText: string): readonly ParsedCitationEntry[] {
  const normalized = rawText.replace(/\r\n/g, '\n').trim();
  if (normalized.length === 0) return [];

  const entries: ParsedCitationEntry[] = [...parseRisRecords(normalized)];

  for (const body of extractBibTexBodies(normalized)) {
    const fields = parseBibTexFields(body);
    const title = fields.get('title') ?? '';
    const authorRaw = fields.get('author') ?? fields.get('editor') ?? '';
    if (title.length === 0 && authorRaw.length === 0) continue;

    const authors = authorRaw
      ? authorRaw
          .split(/\s+and\s+|\s+و\s+/i)
          .map((a) => a.trim())
          .filter((a) => a.length > 0)
      : [];
    const venue = fields.get('journal') ?? fields.get('booktitle') ?? fields.get('publisher') ?? '';
    const volume = fields.get('volume');
    const issue = fields.get('number') ?? fields.get('issue');
    const pages = fields.get('pages')?.replace(/--|-/g, '–');
    const doi = fields.get('doi');
    const rawUrl = fields.get('url') ?? fields.get('howpublished');
    const url = rawUrl !== undefined ? rawUrl.replace(/^\\url\{([^}]+)\}$/i, '$1').trim() : undefined;

    entries.push({
      authors,
      year: fields.get('year') ?? 'n.d.',
      title: title || 'Untitled',
      venue,
      ...(volume !== undefined && volume.length > 0 ? { volume } : {}),
      ...(issue !== undefined && issue.length > 0 ? { issue } : {}),
      ...(pages !== undefined && pages.length > 0 ? { pages } : {}),
      ...(doi !== undefined && doi.length > 0 ? { doi } : {}),
      ...(url !== undefined && url.length > 0 ? { url } : {}),
    });
  }

  return entries;
}

function formatAuthorName(raw: string, style: 'apa' | 'ieee'): string {
  const clean = raw.trim();
  // Arabic names stay whole; Latin names get initials even inside an Arabic reference list.
  if (containsArabicScript(clean)) return clean;

  let last: string;
  let given: string;
  if (clean.includes(',')) {
    const [l, ...rest] = clean.split(',');
    last = (l ?? '').trim();
    given = rest.join(' ').trim();
  } else {
    const parts = clean.split(/\s+/).filter((p) => p.length > 0);
    if (parts.length <= 1) return clean;
    last = parts.at(-1) ?? '';
    given = parts.slice(0, -1).join(' ');
  }

  const initials = given
    .split(/[\s-]+/)
    .filter((p) => p.length > 0)
    .map((p) => `${(p[0] ?? '').toUpperCase()}.`)
    .join(' ');

  if (style === 'apa') {
    return initials.length > 0 ? `${last}, ${initials}` : last;
  }
  // IEEE: "F. Al-Harthi"
  return initials.length > 0 ? `${initials} ${last}` : last;
}

export function formatCitation(
  entry: ParsedCitationEntry,
  style: 'apa' | 'ieee',
  language: 'en' | 'ar',
  index1Based: number,
): string {
  const formattedAuthors = entry.authors.map((a) => formatAuthorName(a, style));

  if (style === 'ieee') {
    let authorsText = '';
    if (formattedAuthors.length > 6) {
      authorsText = `${formattedAuthors[0] ?? ''} et al.`;
    } else if (formattedAuthors.length === 1) {
      authorsText = formattedAuthors[0] ?? '';
    } else if (formattedAuthors.length === 2) {
      authorsText = `${formattedAuthors[0] ?? ''} and ${formattedAuthors[1] ?? ''}`;
    } else if (formattedAuthors.length > 2) {
      authorsText = `${formattedAuthors.slice(0, -1).join(', ')}, and ${formattedAuthors.at(-1) ?? ''}`;
    }

    const normalizedPages = entry.pages !== undefined ? entry.pages.replace(/--|-/g, '–') : undefined;
    const volIssuePages = [
      entry.volume !== undefined ? `vol. ${entry.volume}` : '',
      entry.issue !== undefined ? `no. ${entry.issue}` : '',
      normalizedPages !== undefined ? `pp. ${normalizedPages}` : '',
    ]
      .filter((s) => s.length > 0)
      .join(', ');

    const pieces = [
      `[${String(index1Based)}]`,
      authorsText ? `${authorsText},` : '',
      `"${entry.title},"`,
      entry.venue ? `${entry.venue},` : '',
      volIssuePages ? `${volIssuePages},` : '',
      `${entry.year}.`,
      entry.doi ? `doi: ${entry.doi}.` : entry.url ? `[Online]. Available: ${entry.url}` : '',
    ].filter((s) => s.length > 0);
    return pieces.join(' ');
  }

  // Bug #7: APA 7th compliance in both EN & AR:
  // - En dash (–) for page ranges
  // - Retain URL on web entries (especially authorless web pages)
  // - Proper joiners (Latin authors use ', & ' even inside Arabic bibliographies; Arabic authors use '، و')
  // - Full stop after author names that do not end with an initial period (e.g. Arabic names)
  const allAuthorsLatin = formattedAuthors.length > 0 && formattedAuthors.every((a) => !containsArabicScript(a));
  const useArabicPunct = language === 'ar' && !allAuthorsLatin;
  const joiner = useArabicPunct ? '، و' : ', & ';
  const sep = useArabicPunct ? '، ' : ', ';
  const authorsText =
    formattedAuthors.length === 0
      ? ''
      : formattedAuthors.length === 1
        ? (formattedAuthors[0] ?? '')
        : `${formattedAuthors.slice(0, -1).join(sep)}${joiner}${formattedAuthors.at(-1) ?? ''}`;

  const authorsWithStop =
    authorsText.length === 0
      ? ''
      : authorsText.endsWith('.')
        ? authorsText
        : `${authorsText}.`;

  const volIssue =
    entry.volume !== undefined
      ? entry.issue !== undefined
        ? `${entry.volume}(${entry.issue})`
        : entry.volume
      : '';
  const normalizedPages = entry.pages !== undefined ? entry.pages.replace(/--|-/g, '–') : '';
  const venueSep = language === 'ar' && containsArabicScript(entry.venue) ? '، ' : ', ';
  const venuePart = [entry.venue, volIssue, normalizedPages].filter((s) => s.length > 0).join(venueSep);
  const cleanTitle = entry.title.endsWith('.') ? entry.title : `${entry.title}.`;
  const linkLocator = entry.doi ? `https://doi.org/${entry.doi}` : (entry.url ?? '');

  const apaPieces =
    authorsWithStop.length > 0
      ? [
          `${authorsWithStop} (${entry.year}).`,
          cleanTitle,
          venuePart ? `${venuePart}.` : '',
          linkLocator,
        ]
      : [
          `${cleanTitle} (${entry.year}).`,
          venuePart ? `${venuePart}.` : '',
          linkLocator,
        ];
  return apaPieces.filter((s) => s.length > 0).join(' ');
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

  const saved = await savePdfClean(doc);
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

  const totalPages = pdfJsDoc.numPages;
  const bodyStart0 = Math.max(0, Math.min(totalPages, Math.floor(op.excludeCoverPages)));
  const bodyEnd0 = Math.max(bodyStart0, totalPages - Math.max(0, Math.floor(op.excludeLastPages)));

  const outlineBookmarks = outlines
    .filter((b) => b.targetPageIndex >= bodyStart0 && b.targetPageIndex < bodyEnd0)
    .sort((a, b) => a.targetPageIndex - b.targetPageIndex);
  const needVisualHeadingFallback = outlineBookmarks.length < 2;

  const pageWords: number[] = [];
  const headingItems: (readonly PdfJsTextItem[])[] = [];
  const textSource = createRobustTextSource(bytes);
  try {
    for (let i = 0; i < totalPages; i += 1) {
      const page = await pdfJsDoc.getPage(i + 1);
      try {
        const tc = await page.getTextContent();
        // Words are counted on rebuilt lines, not on pdf.js pieces: LibreOffice and Chrome split
        // Arabic words into one piece per letter, which counted every letter as a word.
        const { items } = await textSource.pageItems(i, tc.items);
        if (needVisualHeadingFallback) headingItems.push(items);
        pageWords.push(countNormalizedWords(reconstructLinesByCoordinates(items)));
      } finally {
        page.cleanup();
      }
      onProgress(15 + Math.round(((i + 1) / Math.max(1, totalPages)) * 75), 'counting-words');
    }
  } finally {
    textSource.close();
    await pdfJsDoc.destroy();
  }

  const chapters: ChapterWordCountEntry[] = [];
  const validBookmarks =
    !needVisualHeadingFallback
      ? outlineBookmarks
      : (() => {
          const detected = detectChapterHeadingsFromPageItems(headingItems, bodyStart0, bodyEnd0).map((h) => ({
            title: h.title,
            targetPageIndex: h.pageIndex0,
          }));
          return detected.length >= outlineBookmarks.length ? detected : outlineBookmarks;
        })();

  if (validBookmarks.length > 0) {
    // Pages between the cover and the first chapter (introduction, abstract) are counted too.
    const firstChapter0 = validBookmarks[0]?.targetPageIndex ?? bodyStart0;
    if (firstChapter0 > bodyStart0) {
      let introSum = 0;
      for (let p = bodyStart0; p < firstChapter0; p += 1) introSum += pageWords[p] ?? 0;
      if (introSum > 0) {
        chapters.push({
          chapterTitle: 'Before the first chapter',
          startPage: bodyStart0 + 1,
          endPage: firstChapter0,
          wordCount: introSum,
          overLimit: op.wordLimitPerChapter > 0 && introSum > op.wordLimitPerChapter,
        });
      }
    }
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

  const saved = await savePdfClean(outDoc);
  onProgress(100, 'done');
  return [{ fileName: op.outputFileName, mimeType: 'application/pdf', byteLength: saved.byteLength, buffer: toIndependentBuffer(saved) }];
}
