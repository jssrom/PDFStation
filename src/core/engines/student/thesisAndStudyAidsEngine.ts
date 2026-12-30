import { createAnyTextWriter } from '../../utils/anyTextWriter';
import fontkit from '../../utils/arabicFontkit';
import { zipSync, type Zippable } from 'fflate';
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
import { openLocalPdfJsDocument } from '../../rendering/pdfjsLoader';
import type { DocumentId, OutputArtifact } from '../../types';
import type { GlossaryTermEntry, Stage5ToolOperation } from '../../types.student';
import { drawBiDiText, measureBiDiTextWidth } from '../../utils/bidiPdfDraw';
import { resolveDefaultArabicFontBytes } from '../../utils/localArabicFontLoader';
import {
  containsArabicScript,
  getLocalIsoDate,
  prepareArabicPdfText,
  sanitizeFileName,
  sanitizeForWinAnsi,
  sanitizeZipEntryName,
} from '../../utils/securityUtils';
import { escapeCsvCell } from '../campus/extractionEngine';
import { encodeRgbaBuffer, openMuPdfRasterSession } from '../raster/mupdfRasterizer';
import { extractRootOutlines } from '../structural/outlineBuilder';
import type { ProgressCallback } from '../structural/structuralEngine';
import { executeLmsSubmissionCheck } from './studentAndBatchEngine';
import { copyPagesClean, savePdfClean } from '../../utils/pdfCleanSave';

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

/**
 * Pure WebCrypto SHA-256 hex digest helper for submission receipts & pre-upload file verification.
 */
export async function computeSha256Hex(bytes: Uint8Array): Promise<string> {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const digest = await crypto.subtle.digest('SHA-256', copy.buffer);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function decodePdfString(obj: unknown): string {
  if (obj instanceof PDFString || obj instanceof PDFHexString) return obj.decodeText();
  return '';
}

function readPageLabelForIndex(doc: PDFDocument, pageIndex0: number): { readonly label: string; readonly certain: boolean } {
  const labelsTree = doc.catalog.lookupMaybe(PDFName.of('PageLabels'), PDFDict);
  const nums = labelsTree?.lookupMaybe(PDFName.of('Nums'), PDFArray);
  if (nums === undefined || nums.size() < 2) {
    return { label: String(pageIndex0 + 1), certain: false };
  }

  let bestStart = -1;
  let bestDict: PDFDict | null = null;
  for (let i = 0; i + 1 < nums.size(); i += 2) {
    const k = nums.get(i);
    const v = nums.lookupMaybe(i + 1, PDFDict);
    if (k instanceof PDFNumber && v !== undefined && k.asNumber() <= pageIndex0 && k.asNumber() >= bestStart) {
      bestStart = k.asNumber();
      bestDict = v;
    }
  }
  if (bestDict === null || bestStart < 0) return { label: String(pageIndex0 + 1), certain: false };

  const prefix = decodePdfString(bestDict.get(PDFName.of('P')));
  const stObj = bestDict.get(PDFName.of('St'));
  const startNum = stObj instanceof PDFNumber ? stObj.asNumber() : 1;
  const numVal = startNum + (pageIndex0 - bestStart);
  const styleObj = bestDict.get(PDFName.of('S'));

  const toRoman = (n: number): string => {
    const vals = [[1000, 'm'], [900, 'cm'], [500, 'd'], [400, 'cd'], [100, 'c'], [90, 'xc'], [50, 'l'], [40, 'xl'], [10, 'x'], [9, 'ix'], [5, 'v'], [4, 'iv'], [1, 'i']] as const;
    let rem = Math.max(1, n);
    let out = '';
    for (const [v, sym] of vals) {
      while (rem >= v) { out += sym; rem -= v; }
    }
    return out;
  };

  if (styleObj === PDFName.of('r')) return { label: `${prefix}${toRoman(numVal)}`, certain: true };
  if (styleObj === PDFName.of('R')) return { label: `${prefix}${toRoman(numVal).toUpperCase()}`, certain: true };
  if (styleObj === PDFName.of('D')) return { label: `${prefix}${String(numVal)}`, certain: true };
  return { label: `${prefix}${String(numVal)}`, certain: true };
}

export interface SourceLinkedCitationItem {
  readonly pdfPageIndex1: number;
  readonly printedPageLabel: string;
  readonly uncertainPageMapping: boolean;
  readonly chapterTitle: string;
  readonly highlightText: string;
  readonly surroundingQuote: string;
}

/**
 * Student 09: Source-Linked Highlight Citations — exports every highlight with its printed page label,
 * PDF page index, chapter title (from bookmarks), surrounding quotation, and flags uncertain page labels!
 */
export async function executeSourceLinkedCitations(
  op: Extract<Stage5ToolOperation, { readonly tool: 'source-linked-citations' }>,
  sourceBuffers: Readonly<Record<DocumentId, ArrayBuffer>>,
  onProgress: ProgressCallback,
): Promise<{ readonly artifacts: readonly OutputArtifact[]; readonly extractedText: string; readonly items: readonly SourceLinkedCitationItem[] }> {
  onProgress(10, 'reading-highlights-and-labels');
  const bytes = getBytes(sourceBuffers, op.documentId);
  const pdfDoc = await PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false, throwOnInvalidObject: false });
  const outlines = extractRootOutlines(pdfDoc).map((o) => ({ title: o.title, pageNumber: o.targetPageIndex + 1 })).sort((a, b) => a.pageNumber - b.pageNumber);
  const pages = pdfDoc.getPages();

  // Extract page texts via pdf.js for surrounding context quotes
  const pageTexts: string[] = [];
  try {
    const jsDoc = await openLocalPdfJsDocument(bytes);
    try {
      for (let i = 0; i < jsDoc.numPages; i += 1) {
        const p = await jsDoc.getPage(i + 1);
        try {
          const tc = await p.getTextContent();
          pageTexts.push(tc.items.map((it) => it.str ?? '').join(' ').replace(/\s+/g, ' ').trim());
        } finally {
          p.cleanup();
        }
      }
    } finally {
      await jsDoc.destroy();
    }
  } catch {
    for (let i = 0; i < pages.length; i += 1) pageTexts.push('');
  }

  const chapterForPage = (pageNum1: number): string => {
    let cur = 'Unassigned Chapter';
    for (const bm of outlines) {
      if (bm.pageNumber <= pageNum1) cur = bm.title;
    }
    return cur;
  };

  const ctxLen = Math.max(40, Math.min(260, op.contextChars));
  const items: SourceLinkedCitationItem[] = [];

  for (let i = 0; i < pages.length; i += 1) {
    const page = pages[i];
    if (page === undefined) continue;
    const annots = page.node.lookupMaybe(PDFName.of('Annots'), PDFArray);
    if (annots === undefined) continue;

    const labelInfo = readPageLabelForIndex(pdfDoc, i);
    const fullText = pageTexts[i] ?? '';
    const chapter = chapterForPage(i + 1);

    for (let a = 0; a < annots.size(); a += 1) {
      const annot = annots.lookupMaybe(a, PDFDict);
      if (annot === undefined) continue;
      const sub = annot.get(PDFName.of('Subtype'));
      if (sub !== PDFName.of('Highlight') && sub !== PDFName.of('Underline') && sub !== PDFName.of('Text') && sub !== PDFName.of('FreeText')) {
        continue;
      }
      const contents = decodePdfString(annot.get(PDFName.of('Contents'))).trim();
      const highlightText = contents.length > 0 ? contents : `Highlighted passage on PDF p.${String(i + 1)}`;

      let surroundingQuote = fullText.slice(0, ctxLen * 2);
      if (contents.length >= 4 && fullText.length > 0) {
        const idx = fullText.toLowerCase().indexOf(contents.slice(0, 24).toLowerCase());
        if (idx >= 0) {
          const s = Math.max(0, idx - ctxLen);
          const e = Math.min(fullText.length, idx + contents.length + ctxLen);
          surroundingQuote = `${s > 0 ? '…' : ''}${fullText.slice(s, e)}${e < fullText.length ? '…' : ''}`;
        }
      }

      items.push({
        pdfPageIndex1: i + 1,
        printedPageLabel: labelInfo.label,
        uncertainPageMapping: !labelInfo.certain,
        chapterTitle: chapter,
        highlightText,
        surroundingQuote: surroundingQuote || '(No extractable surrounding text)',
      });
    }
    onProgress(20 + Math.round(((i + 1) / Math.max(1, pages.length)) * 70), 'linking-citations');
  }

  const mdLines = [
    `# Source-Linked Highlight Citations (${String(items.length)} item(s))`,
    '',
    ...(items.length > 0
      ? items.map(
          (it, idx) =>
            `### ${String(idx + 1)}. ${it.chapterTitle} — Printed p. ${it.printedPageLabel}${it.uncertainPageMapping ? ' *(⚠ uncertain page label — PDF has no /PageLabels)*' : ''} (PDF Index #${String(it.pdfPageIndex1)})
- **Note / Highlight:** ${it.highlightText}
- **Surrounding Quote:** "${it.surroundingQuote}"
`,
        )
      : ['- No highlight or note annotations were found in this PDF.']),
  ];

  const csvLines = [
    'PDF Page Index,Printed Page Label,Page Mapping Certainty,Chapter,Highlight / Note,Surrounding Quote',
    ...items.map((it) =>
      [
        String(it.pdfPageIndex1),
        escapeCsvCell(it.printedPageLabel),
        it.uncertainPageMapping ? 'UNCERTAIN' : 'VERIFIED',
        escapeCsvCell(it.chapterTitle),
        escapeCsvCell(it.highlightText),
        escapeCsvCell(it.surroundingQuote),
      ].join(','),
    ),
  ];

  const mdText = mdLines.join('\n');
  const mdBytes = new TextEncoder().encode(`\uFEFF${mdText}`);
  const csvBytes = new TextEncoder().encode(`\uFEFF${csvLines.join('\n')}`);
  onProgress(100, 'done');
  return {
    items,
    extractedText: mdText,
    artifacts: [
      { fileName: sanitizeFileName(`${op.outputBaseName}-linked-citations`, '.md'), mimeType: 'text/markdown', byteLength: mdBytes.byteLength, buffer: toIndependentBuffer(mdBytes) },
      { fileName: sanitizeFileName(`${op.outputBaseName}-linked-citations`, '.csv'), mimeType: 'text/csv', byteLength: csvBytes.byteLength, buffer: toIndependentBuffer(csvBytes) },
    ],
  };
}

/**
 * Student 10: Image-Occlusion Lecture Revision Cards — hides one labeled region per card
 * and pairs each prompt with an Answer Reveal slide linked back to the original slide page!
 */
export async function executeImageOcclusionCards(
  op: Extract<Stage5ToolOperation, { readonly tool: 'image-occlusion-cards' }>,
  sourceBuffers: Readonly<Record<DocumentId, ArrayBuffer>>,
  onProgress: ProgressCallback,
): Promise<readonly OutputArtifact[]> {
  if (op.masks.length === 0) {
    throw new PdfToolboxDomainError('EMPTY_PAGE_SELECTION', 'Draw at least one occlusion box over a diagram label first.');
  }

  onProgress(10, 'rendering-diagram-slides');
  const session = await openMuPdfRasterSession(getBytes(sourceBuffers, op.documentId));
  const outDoc = await PDFDocument.create();
  const font = await outDoc.embedFont(StandardFonts.Helvetica);
  const bold = await outDoc.embedFont(StandardFonts.HelveticaBold);

  const typed = await createAnyTextWriter(outDoc, [op.deckTitle, ...op.masks.map((m) => m.label)]);

  const pageCache = new Map<number, { readonly width: number; readonly height: number; readonly rgba: Uint8ClampedArray }>();
  const ankiZip: Zippable = {};
  const ankiCsv = ['Card #,Question Image,Answer Label,Original Slide Page'];

  try {
    for (let idx = 0; idx < op.masks.length; idx += 1) {
      const target = op.masks[idx];
      if (target === undefined) continue;
      const pIdx = Math.max(0, Math.min(session.numPages - 1, target.pageIndex));

      let base = pageCache.get(pIdx);
      if (base === undefined) {
        const rendered = session.renderPageRgba(pIdx, 1.6);
        base = { width: rendered.width, height: rendered.height, rgba: new Uint8ClampedArray(rendered.rgba) };
        pageCache.set(pIdx, base);
      }

      // Create occluded copy: all other boxes on this slide filled neutral grey, active target box filled crimson red!
      const masked = new Uint8ClampedArray(base.rgba);
      const slideMasks = op.masks.filter((m) => m.pageIndex === target.pageIndex);
      for (const m of slideMasks) {
        const isActive = m === target;
        const x0 = Math.max(0, Math.floor(m.xRatio * base.width));
        const y0 = Math.max(0, Math.floor(m.yRatio * base.height));
        const x1 = Math.min(base.width, Math.ceil((m.xRatio + m.widthRatio) * base.width));
        const y1 = Math.min(base.height, Math.ceil((m.yRatio + m.heightRatio) * base.height));
        for (let y = y0; y < y1; y += 1) {
          for (let x = x0; x < x1; x += 1) {
            const off = (y * base.width + x) * 4;
            masked[off] = isActive ? 210 : 95;
            masked[off + 1] = isActive ? 38 : 112;
            masked[off + 2] = isActive ? 52 : 134;
            masked[off + 3] = 255;
          }
        }
      }

      const qJpg = await encodeRgbaBuffer(masked, base.width, base.height, 'image/jpeg', 0.88);
      const aJpg = await encodeRgbaBuffer(base.rgba, base.width, base.height, 'image/jpeg', 0.88);
      const qEmb = await outDoc.embedJpg(qJpg);
      const aEmb = await outDoc.embedJpg(aJpg);

      const answerLabel = target.label.trim() || `Label #${String(idx + 1)}`;

      // Card Front (Prompt) + Card Back (Answer Reveal) on landscape A4
      const drawSlideCard = (emb: typeof qEmb, heading: string, footer: string, accent: ReturnType<typeof rgb>): void => {
        const page = outDoc.addPage([PageSizes.A4[1], PageSizes.A4[0]]);
        const { width, height } = page.getSize();
        page.drawRectangle({ x: 0, y: height - 42, width, height: 42, color: accent });
        typed.write(page, heading, { x: 28, right: width - 28, y: height - 27, size: 13, font: bold, color: rgb(1, 1, 1) });
        const availW = width - 56;
        const availH = height - 92;
        const sc = Math.min(availW / Math.max(1, emb.width), availH / Math.max(1, emb.height));
        const dw = emb.width * sc;
        const dh = emb.height * sc;
        page.drawImage(emb, { x: (width - dw) / 2, y: 36 + (availH - dh) / 2, width: dw, height: dh });
        typed.write(page, footer, { x: 28, right: width - 28, y: 14, size: 9.5, font, color: rgb(0.3, 0.36, 0.46) });
      };

      drawSlideCard(
        qEmb,
        `${op.deckTitle || 'Image Occlusion'} — Card ${String(idx + 1)}/${String(op.masks.length)} (PROMPT)`,
        `Identify the RED hidden region · Source: Slide / Page ${String(pIdx + 1)}`,
        rgb(0.68, 0.12, 0.18),
      );
      drawSlideCard(
        aEmb,
        `Card ${String(idx + 1)} ANSWER: ${answerLabel}`,
        `Linked original slide: Page ${String(pIdx + 1)}`,
        rgb(0.02, 0.42, 0.28),
      );

      if (op.exportAnkiZip) {
        const imgName = `card_${String(idx + 1).padStart(2, '0')}_prompt.jpg`;
        ankiZip[imgName] = [qJpg, { level: 0 }];
        ankiCsv.push([String(idx + 1), escapeCsvCell(imgName), escapeCsvCell(answerLabel), `Page ${String(pIdx + 1)}`].join(','));
      }
      onProgress(15 + Math.round(((idx + 1) / op.masks.length) * 78), 'building-occlusion-cards');
    }
  } finally {
    session.destroy();
  }

  const deckPdf = await savePdfClean(outDoc);
  if (!op.exportAnkiZip) {
    onProgress(100, 'done');
    return [{ fileName: sanitizeFileName(`${op.outputBaseName}-occlusion-cards`, '.pdf'), mimeType: 'application/pdf', byteLength: deckPdf.byteLength, buffer: toIndependentBuffer(deckPdf) }];
  }

  ankiZip[sanitizeZipEntryName(`${op.outputBaseName}-occlusion-cards.pdf`)] = [deckPdf, { level: 0 }];
  ankiZip['anki-occlusion.csv'] = [new TextEncoder().encode(`\uFEFF${ankiCsv.join('\n')}`), { level: 0 }];
  const zipBytes = zipSync(ankiZip);
  onProgress(100, 'done');
  return [{ fileName: sanitizeFileName(`${op.outputBaseName}-occlusion-pack`, '.zip'), mimeType: 'application/zip', byteLength: zipBytes.byteLength, buffer: toIndependentBuffer(zipBytes) }];
}

export interface ConsistencyMismatchItem {
  readonly kind: 'toc-vs-heading' | 'bookmark-vs-heading' | 'chapter-gap';
  readonly expected: string;
  readonly actual: string;
  readonly pageNumber: number;
}

export interface ThesisConsistencyReport {
  readonly headingsFound: readonly { readonly chapterNum: number | null; readonly title: string; readonly pageNumber: number }[];
  readonly tocEntriesFound: readonly { readonly title: string; readonly listedPage: number }[];
  readonly bookmarkCount: number;
  readonly comparableSources: number;
  readonly status: 'consistent' | 'inconsistent' | 'insufficient-data';
  readonly mismatches: readonly ConsistencyMismatchItem[];
  readonly consistent: boolean;
}

/**
 * Pure thesis consistency analyzer comparing visible chapter headings, TOC lines, and bookmarks.
 */
export function analyzeThesisConsistency(
  pageTexts: readonly string[],
  bookmarks: readonly { readonly title: string; readonly pageNumber: number }[],
): ThesisConsistencyReport {
  const headingsFound: { readonly chapterNum: number | null; readonly title: string; readonly pageNumber: number }[] = [];
  const tocEntriesFound: { readonly title: string; readonly listedPage: number }[] = [];
  const mismatches: ConsistencyMismatchItem[] = [];

  const headingRx = /^(?:chapter|section|الفصل|الباب)\s*([0-9٠-٩]+)?\s*[:\-–]?\s*(.{2,80})$/i;
  const tocLineRx = /^(.{3,70}?)\s*[.\u00B7·\-_]{2,}\s*([0-9٠-٩]{1,4})$/;

  pageTexts.forEach((rawText, idx0) => {
    const pageNumber = idx0 + 1;
    const lines = rawText.normalize('NFKC').replace(/\u3000/g, ' ').replace(/\r\n/g, '\n').split('\n').map((l) => l.trim()).filter((l) => l.length > 0);
    const isTocPage = lines.some((l) => /^(?:table of contents|contents|فهرس المحتويات|المحتويات)$/i.test(l));

    for (const line of lines) {
      if (isTocPage) {
        const tm = tocLineRx.exec(line);
        if (tm !== null) {
          const numRaw = (tm[2] ?? '').replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)));
          const listedPage = Number.parseInt(numRaw, 10);
          if (Number.isInteger(listedPage) && listedPage >= 1) {
            tocEntriesFound.push({ title: (tm[1] ?? '').trim(), listedPage });
          }
        }
      } else {
        const hm = headingRx.exec(line);
        if (hm !== null) {
          const numStr = (hm[1] ?? '').replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)));
          const chapterNum = numStr.length > 0 ? Number.parseInt(numStr, 10) : null;
          headingsFound.push({ chapterNum, title: line.slice(0, 80), pageNumber });
        }
      }
    }
  });

  // 1. Check chapter numbering sequence gaps (e.g. Chapter 1 -> Chapter 3 skips Chapter 2!)
  const numbered = headingsFound.filter((h) => h.chapterNum !== null);
  for (let i = 1; i < numbered.length; i += 1) {
    const prev = numbered[i - 1];
    const cur = numbered[i];
    if (prev?.chapterNum !== null && prev?.chapterNum !== undefined && cur?.chapterNum !== null && cur?.chapterNum !== undefined) {
      if (cur.chapterNum > prev.chapterNum + 1) {
        mismatches.push({
          kind: 'chapter-gap',
          expected: `Chapter ${String(prev.chapterNum + 1)}`,
          actual: `Jumped from Chapter ${String(prev.chapterNum)} (p.${String(prev.pageNumber)}) to Chapter ${String(cur.chapterNum)} (p.${String(cur.pageNumber)})`,
          pageNumber: cur.pageNumber,
        });
      }
    }
  }

  // 2. Compare TOC entries against actual heading pages
  for (const toc of tocEntriesFound) {
    const normToc = toc.title.toLowerCase();
    const matched = headingsFound.find((h) => h.title.toLowerCase().includes(normToc) || normToc.includes(h.title.toLowerCase()));
    if (matched !== undefined && matched.pageNumber !== toc.listedPage) {
      mismatches.push({
        kind: 'toc-vs-heading',
        expected: `TOC lists "${toc.title}" on p.${String(toc.listedPage)}`,
        actual: `Heading appears on PDF p.${String(matched.pageNumber)}`,
        pageNumber: matched.pageNumber,
      });
    }
  }

  // 3. Compare bookmarks against detected headings
  for (const bm of bookmarks) {
    const normBm = bm.title.toLowerCase();
    const matched = headingsFound.find((h) => h.title.toLowerCase().includes(normBm) || normBm.includes(h.title.toLowerCase()));
    if (matched !== undefined && matched.pageNumber !== bm.pageNumber) {
      mismatches.push({
        kind: 'bookmark-vs-heading',
        expected: `Bookmark "${bm.title}" points to p.${String(bm.pageNumber)}`,
        actual: `Heading appears on PDF p.${String(matched.pageNumber)}`,
        pageNumber: matched.pageNumber,
      });
    }
  }

  const comparableSources =
    (headingsFound.length > 0 ? 1 : 0) +
    (tocEntriesFound.length > 0 ? 1 : 0) +
    (bookmarks.length > 0 ? 1 : 0);
  const status: ThesisConsistencyReport['status'] =
    comparableSources < 2
      ? 'insufficient-data'
      : mismatches.length === 0
        ? 'consistent'
        : 'inconsistent';

  return {
    headingsFound,
    tocEntriesFound,
    bookmarkCount: bookmarks.length,
    comparableSources,
    status,
    mismatches,
    consistent: status === 'consistent',
  };
}

/**
 * Student 11: Thesis Consistency Checker — audits chapter headings, TOC entries, and bookmarks together.
 */
export async function executeThesisConsistencyCheck(
  op: Extract<Stage5ToolOperation, { readonly tool: 'thesis-consistency-check' }>,
  sourceBuffers: Readonly<Record<DocumentId, ArrayBuffer>>,
  onProgress: ProgressCallback,
): Promise<{ readonly artifacts: readonly OutputArtifact[]; readonly extractedText: string; readonly report: ThesisConsistencyReport }> {
  onProgress(15, 'inspecting-headings-and-bookmarks');
  const bytes = getBytes(sourceBuffers, op.documentId);
  const pdfDoc = await PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false, throwOnInvalidObject: false });
  const bookmarks = extractRootOutlines(pdfDoc).map((o) => ({ title: o.title, pageNumber: o.targetPageIndex + 1 }));

  const pageTexts: string[] = [];
  const jsDoc = await openLocalPdfJsDocument(bytes);
  try {
    for (let i = 0; i < jsDoc.numPages; i += 1) {
      const p = await jsDoc.getPage(i + 1);
      try {
        const tc = await p.getTextContent();
        const lines: string[] = [];
        let cur = '';
        for (const it of tc.items) {
          cur += `${it.str ?? ''} `;
          if (it.hasEOL === true) { lines.push(cur.trim()); cur = ''; }
        }
        if (cur.trim().length > 0) lines.push(cur.trim());
        pageTexts.push(lines.join('\n'));
      } finally {
        p.cleanup();
      }
      onProgress(20 + Math.round(((i + 1) / Math.max(1, jsDoc.numPages)) * 70), 'auditing-consistency');
    }
  } finally {
    await jsDoc.destroy();
  }

  const report = analyzeThesisConsistency(pageTexts, bookmarks);
  const headerStatus =
    report.status === 'insufficient-data'
      ? 'ℹ INSUFFICIENT DATA (fewer than 2 measurable sources)'
      : report.consistent
        ? '✓ CONSISTENT'
        : `⚠ ${String(report.mismatches.length)} MISMATCH(ES)`;
  const mdLines = [
    `# Thesis Consistency Check — ${headerStatus}`,
    `- Visible headings detected: **${String(report.headingsFound.length)}**`,
    `- TOC entries parsed: **${String(report.tocEntriesFound.length)}**`,
    `- PDF Bookmarks checked: **${String(report.bookmarkCount)}**`,
    `- Comparable sources found: **${String(report.comparableSources)} / 3**`,
    '',
    '## Findings',
    ...(report.status === 'insufficient-data'
      ? ['- ℹ Not enough headings, TOC entries, or PDF bookmarks could be read to verify consistency. Ensure the PDF has a text layer and bookmarks/TOC before running this audit.']
      : report.mismatches.length > 0
        ? report.mismatches.map((m) => `- ⚠ **${m.kind} (p.${String(m.pageNumber)}):** ${m.expected} ↔ ${m.actual}`)
        : ['- ✓ Chapter numbers, TOC entries, and bookmarks are consistent.']),
  ];
  const txt = mdLines.join('\n');
  const outBytes = new TextEncoder().encode(`\uFEFF${txt}`);
  onProgress(100, 'done');
  return {
    report,
    extractedText: txt,
    artifacts: [{ fileName: sanitizeFileName(`${op.outputBaseName}-consistency`, '.md'), mimeType: 'text/markdown', byteLength: outBytes.byteLength, buffer: toIndependentBuffer(outBytes) }],
  };
}

/**
 * Extracts bilingual "ArabicTerm (EnglishTerm)" pairs automatically from mixed scientific/academic text.
 */
export function extractBilingualTermsFromText(text: string, pageNumber1: number): readonly GlossaryTermEntry[] {
  const out: GlossaryTermEntry[] = [];
  const rx = /([\u0621-\u064A\u066E-\u06D3\u06FA-\u06FC][\u0621-\u064A\u066E-\u06D3\u06FA-\u06FC\s]{2,36})\s*\(([A-Za-z][A-Za-z0-9\s-]{2,40})\)/g;
  const seen = new Set<string>();
  let m = rx.exec(text);
  while (m !== null) {
    const ar = (m[1] ?? '').trim();
    const en = (m[2] ?? '').trim();
    const key = `${ar}|${en.toLowerCase()}`;
    if (ar.length >= 3 && en.length >= 3 && !seen.has(key)) {
      seen.add(key);
      out.push({ id: `auto-${String(pageNumber1)}-${String(out.length)}`, arabicTerm: ar, englishTerm: en, symbol: '', pageRef: `p.${String(pageNumber1)}` });
    }
    m = rx.exec(text);
  }
  return out;
}

/**
 * Student 12: Arabic Technical Glossary Builder — builds a bilingual revision glossary PDF
 * (Arabic term, English equivalent, equation symbol, page ref) + Anki/Excel CSV!
 */
export async function executeArabicTechGlossary(
  op: Extract<Stage5ToolOperation, { readonly tool: 'arabic-tech-glossary' }>,
  sourceBuffers: Readonly<Record<DocumentId, ArrayBuffer>>,
  onProgress: ProgressCallback,
): Promise<{ readonly artifacts: readonly OutputArtifact[]; readonly extractedText: string }> {
  onProgress(15, 'collecting-glossary-terms');
  const combined: GlossaryTermEntry[] = [...op.entries];

  if (op.autoExtractFromPdf && op.documentId !== undefined) {
    try {
      const jsDoc = await openLocalPdfJsDocument(getBytes(sourceBuffers, op.documentId));
      try {
        for (let i = 0; i < Math.min(jsDoc.numPages, 250); i += 1) {
          const p = await jsDoc.getPage(i + 1);
          try {
            const tc = await p.getTextContent();
            const pageTxt = tc.items.map((it) => it.str ?? '').join(' ');
            for (const found of extractBilingualTermsFromText(pageTxt, i + 1)) {
              if (!combined.some((e) => e.englishTerm.toLowerCase() === found.englishTerm.toLowerCase())) {
                combined.push(found);
              }
            }
          } finally {
            p.cleanup();
          }
        }
      } finally {
        await jsDoc.destroy();
      }
    } catch {
      // Keep manual entries
    }
  }

  if (combined.length === 0) {
    throw new PdfToolboxDomainError('EMPTY_PAGE_SELECTION', 'Add at least one glossary term (or load a PDF with bilingual terms).');
  }

  const needsAr = containsArabicScript(op.title) || combined.some((e) => containsArabicScript(e.arabicTerm));
  const resolvedFontBytes = await resolveDefaultArabicFontBytes(op.arabicFontBytes);
  const hasFont = resolvedFontBytes !== null && resolvedFontBytes.byteLength > 0;
  if (needsAr && !hasFont) {
    throw new PdfToolboxDomainError('ARABIC_FONT_REQUIRED', 'Arabic glossary terms require attaching an Arabic TTF/OTF font.');
  }

  const doc = await PDFDocument.create();
  let regular: PDFFont;
  let bold: PDFFont;
  if (resolvedFontBytes !== null && resolvedFontBytes.byteLength > 0) {
    doc.registerFontkit(fontkit);
    regular = await doc.embedFont(new Uint8Array(resolvedFontBytes), {
      subset: false,
      features: { liga: true, rlig: true, calt: true, mark: true, mkmk: true },
    });
    bold = regular;
  } else {
    regular = await doc.embedFont(StandardFonts.Helvetica);
    bold = await doc.embedFont(StandardFonts.HelveticaBold);
  }
  const fmt = (t: string): string => (hasFont ? prepareArabicPdfText(t) : sanitizeForWinAnsi(t));

  let page = doc.addPage(PageSizes.A4);
  const { width, height } = page.getSize();
  const margin = 42;
  let y = height - 58;

  const titleStr = fmt(op.title.trim() || 'Bilingual Technical Glossary');
  drawBiDiText(page, titleStr, { x: margin, y, size: 17, font: bold, color: rgb(0.05, 0.2, 0.42), baseDir: hasFont && containsArabicScript(titleStr) ? 'rtl' : 'ltr' });
  y -= 30;

  // Table header
  page.drawRectangle({ x: margin, y: y - 20, width: width - margin * 2, height: 22, color: rgb(0.92, 0.95, 0.99) });
  page.drawText('English Term', { x: margin + 6, y: y - 14, size: 9.5, font: bold, color: rgb(0.1, 0.16, 0.28) });
  page.drawText('Symbol', { x: margin + 185, y: y - 14, size: 9.5, font: bold, color: rgb(0.1, 0.16, 0.28) });
  page.drawText('Page', { x: margin + 260, y: y - 14, size: 9.5, font: bold, color: rgb(0.1, 0.16, 0.28) });
  page.drawText('Arabic Term', { x: width - margin - 72, y: y - 14, size: 9.5, font: bold, color: rgb(0.1, 0.16, 0.28) });
  y -= 34;

  const csvRows = ['Arabic Term,English Term,Equation Symbol,Page Ref'];
  for (const item of combined) {
    if (y < 52) {
      page = doc.addPage(PageSizes.A4);
      y = height - 56;
    }
    drawBiDiText(page, fmt(item.englishTerm).slice(0, 30), { x: margin + 6, y, size: 10, font: regular, color: rgb(0.12, 0.16, 0.24) });
    drawBiDiText(page, fmt(item.symbol || '—').slice(0, 14), { x: margin + 185, y, size: 10, font: bold, color: rgb(0.01, 0.41, 0.63) });
    drawBiDiText(page, fmt(item.pageRef || '—').slice(0, 10), { x: margin + 260, y, size: 10, font: regular, color: rgb(0.35, 0.4, 0.48) });
    const arSafe = fmt(item.arabicTerm);
    const arW = measureBiDiTextWidth(arSafe, regular, 10.5, 'rtl');
    drawBiDiText(page, arSafe, { x: Math.max(margin + 315, width - margin - 6 - arW), y, size: 10.5, font: regular, color: rgb(0.08, 0.14, 0.24), baseDir: 'rtl' });
    page.drawLine({ start: { x: margin, y: y - 7 }, end: { x: width - margin, y: y - 7 }, thickness: 0.4, color: rgb(0.84, 0.87, 0.92) });
    y -= 24;

    csvRows.push([escapeCsvCell(item.arabicTerm), escapeCsvCell(item.englishTerm), escapeCsvCell(item.symbol), escapeCsvCell(item.pageRef)].join(','));
  }

  const pdfBytes = await savePdfClean(doc);
  const csvBytes = new TextEncoder().encode(`\uFEFF${csvRows.join('\n')}`);
  onProgress(100, 'done');
  return {
    extractedText: `Generated bilingual technical glossary with ${String(combined.length)} term(s).`,
    artifacts: [
      { fileName: sanitizeFileName(`${op.outputBaseName}-glossary`, '.pdf'), mimeType: 'application/pdf', byteLength: pdfBytes.byteLength, buffer: toIndependentBuffer(pdfBytes) },
      { fileName: sanitizeFileName(`${op.outputBaseName}-glossary`, '.csv'), mimeType: 'text/csv', byteLength: csvBytes.byteLength, buffer: toIndependentBuffer(csvBytes) },
    ],
  };
}

export interface ReadingQueuePlan {
  readonly startPage1: number;
  readonly endPage1: number;
  readonly includedWords: number;
  readonly estimatedMinutes: number;
  readonly nextResumePage1: number | null;
  readonly excludedReferencePages: number;
}

/**
 * Pure WPM reading-queue planner selecting consecutive pages fitting the user's available minutes.
 */
export function planReadingQueuePacket(
  pageWordCounts: readonly number[],
  wordsPerMinute: number,
  targetMinutes: number,
  startPage1: number,
  excludeLastRefPages: number,
): ReadingQueuePlan {
  const safeWpm = Math.max(60, Math.min(600, wordsPerMinute));
  const safeMins = Math.max(3, Math.min(240, targetMinutes));
  const budgetWords = safeWpm * safeMins;
  const usablePages = Math.max(1, pageWordCounts.length - Math.max(0, excludeLastRefPages));
  const startIdx = Math.max(0, Math.min(usablePages - 1, startPage1 - 1));

  let endIdx = startIdx;
  let words = 0;
  for (let i = startIdx; i < usablePages; i += 1) {
    const pw = Math.max(20, pageWordCounts[i] ?? 20);
    if (i > startIdx && words + pw > budgetWords) break;
    words += pw;
    endIdx = i;
  }

  const nextResume = endIdx + 1 < usablePages ? endIdx + 2 : null;
  return {
    startPage1: startIdx + 1,
    endPage1: endIdx + 1,
    includedWords: words,
    estimatedMinutes: Math.max(1, Math.round(words / safeWpm)),
    nextResumePage1: nextResume,
    excludedReferencePages: Math.max(0, pageWordCounts.length - usablePages),
  };
}

/**
 * Student 13: Reading Queue by Available Time — extracts word counts, excludes references,
 * and builds an N-minute focused study packet PDF with a clear next-session resume point!
 */
export async function executeReadingQueueBuilder(
  op: Extract<Stage5ToolOperation, { readonly tool: 'reading-queue-builder' }>,
  sourceBuffers: Readonly<Record<DocumentId, ArrayBuffer>>,
  onProgress: ProgressCallback,
): Promise<{ readonly artifacts: readonly OutputArtifact[]; readonly extractedText: string; readonly plan: ReadingQueuePlan }> {
  onProgress(15, 'counting-words-per-page');
  const bytes = getBytes(sourceBuffers, op.documentId);
  const wordCounts: number[] = [];

  try {
    const jsDoc = await openLocalPdfJsDocument(bytes);
    try {
      for (let i = 0; i < jsDoc.numPages; i += 1) {
        const p = await jsDoc.getPage(i + 1);
        try {
          const tc = await p.getTextContent();
          const txt = tc.items.map((it) => it.str ?? '').join(' ').trim();
          const words = txt.length === 0 ? 0 : txt.split(/\s+/).length;
          wordCounts.push(words);
        } finally {
          p.cleanup();
        }
      }
    } finally {
      await jsDoc.destroy();
    }
  } catch {
    const probe = await PDFDocument.load(bytes, { updateMetadata: false });
    for (let i = 0; i < probe.getPageCount(); i += 1) wordCounts.push(250);
  }

  const plan = planReadingQueuePacket(wordCounts, op.wordsPerMinute, op.targetMinutes, op.startPage1, op.excludeLastRefPages);
  onProgress(60, 'assembling-reading-packet');

  const srcDoc = await PDFDocument.load(bytes, { updateMetadata: false });
  const outDoc = await PDFDocument.create();
  const font = await outDoc.embedFont(StandardFonts.Helvetica);
  const bold = await outDoc.embedFont(StandardFonts.HelveticaBold);

  // Brief study-packet cover sheet with resume point
  const cover = outDoc.addPage(PageSizes.A4);
  const { width, height } = cover.getSize();
  cover.drawRectangle({ x: 0, y: height - 74, width, height: 74, color: rgb(0.01, 0.41, 0.63) });
  cover.drawText(`Focused ${String(plan.estimatedMinutes)}-Minute Reading Packet`, { x: 48, y: height - 46, size: 19, font: bold, color: rgb(1, 1, 1) });
  cover.drawText(`Speed: ${String(op.wordsPerMinute)} WPM  •  Pages ${String(plan.startPage1)}–${String(plan.endPage1)}  •  ~${String(plan.includedWords)} words`, { x: 48, y: height - 110, size: 12, font: bold, color: rgb(0.08, 0.16, 0.28) });
  cover.drawText(
    plan.nextResumePage1 !== null
      ? `Next session resume point: Page ${String(plan.nextResumePage1)} (${String(plan.excludedReferencePages)} reference page(s) excluded)`
      : `Final packet — finishes the reading (${String(plan.excludedReferencePages)} reference page(s) excluded)`,
    { x: 48, y: height - 134, size: 11, font, color: rgb(0.28, 0.35, 0.45) },
  );

  const indices: number[] = [];
  for (let p = plan.startPage1 - 1; p <= plan.endPage1 - 1; p += 1) indices.push(p);
  const copied = await copyPagesClean(outDoc, srcDoc, indices);
  for (const cp of copied) outDoc.addPage(cp);

  const saved = await savePdfClean(outDoc);
  onProgress(100, 'done');
  const summary = `Reading packet ready: pages ${String(plan.startPage1)}–${String(plan.endPage1)} (~${String(plan.estimatedMinutes)} min at ${String(op.wordsPerMinute)} WPM). ${plan.nextResumePage1 !== null ? `Next resume point: Page ${String(plan.nextResumePage1)}.` : 'End of reading reached.'}`;
  return {
    plan,
    extractedText: summary,
    artifacts: [{ fileName: sanitizeFileName(`${op.outputBaseName}-${String(plan.estimatedMinutes)}min-p${String(plan.startPage1)}-${String(plan.endPage1)}`, '.pdf'), mimeType: 'application/pdf', byteLength: saved.byteLength, buffer: toIndependentBuffer(saved) }],
  };
}

export interface SubmissionReceiptPayload {
  readonly fileName: string;
  readonly courseName: string;
  readonly byteLength: number;
  readonly pageCount: number;
  readonly timestampIso: string;
  readonly sha256: string;
  readonly passedAllRules: boolean;
}

/**
 * Student 14: Submission Receipt — verifies course rules, computes SHA-256 checksum of the exact file,
 * and exports a printable local Receipt PDF + JSON manifest so the student can recheck the file before upload!
 */
export async function executeSubmissionReceipt(
  op: Extract<Stage5ToolOperation, { readonly tool: 'submission-receipt' }>,
  sourceBuffers: Readonly<Record<DocumentId, ArrayBuffer>>,
  onProgress: ProgressCallback,
): Promise<{ readonly artifacts: readonly OutputArtifact[]; readonly extractedText: string; readonly receipt: SubmissionReceiptPayload }> {
  onProgress(15, 'verifying-course-rules');
  const bytes = getBytes(sourceBuffers, op.documentId);
  const lms = await executeLmsSubmissionCheck(
    { tool: 'lms-submission-check', documentId: op.documentId, fileName: op.fileName, maxSizeMb: op.maxSizeMb, requireA4: op.requireA4 },
    sourceBuffers,
    () => {},
  );

  onProgress(55, 'computing-sha256');
  const sha256 = await computeSha256Hex(bytes);
  const timestampIso = new Date().toISOString();
  const receipt: SubmissionReceiptPayload = {
    fileName: op.fileName,
    courseName: op.courseName.trim() || 'Course Submission',
    byteLength: bytes.byteLength,
    pageCount: lms.pageCount,
    timestampIso,
    sha256,
    passedAllRules: lms.readyForPrint,
  };

  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const mono = await doc.embedFont(StandardFonts.Courier);
  const typed = await createAnyTextWriter(doc, [receipt.courseName, receipt.fileName, ...lms.issues.map((i) => i.message)]);
  const page = doc.addPage(PageSizes.A4);
  const { width, height } = page.getSize();
  const margin = 48;

  page.drawRectangle({ x: 0, y: height - 80, width, height: 80, color: receipt.passedAllRules ? rgb(0.02, 0.37, 0.27) : rgb(0.57, 0.25, 0.05) });
  page.drawText('LOCAL SUBMISSION VERIFICATION RECEIPT', { x: margin, y: height - 42, size: 17, font: bold, color: rgb(1, 1, 1) });
  typed.write(page, `${receipt.courseName}  •  ${receipt.passedAllRules ? 'PASSED ALL RULES' : 'HAS WARNINGS / FAILURES'}`, { x: margin, maxWidth: width - margin * 2, y: height - 64, size: 10.5, font, color: rgb(0.9, 0.96, 0.94) });

  let y = height - 118;
  const fields: readonly [string, string][] = [
    ['File Name', receipt.fileName],
    ['Exact Size', `${String(receipt.byteLength)} bytes (${(receipt.byteLength / 1_000_000).toFixed(2)} MB)`],
    ['Page Count', `${String(receipt.pageCount)} page(s)`],
    ['Verified At (UTC)', receipt.timestampIso],
    ['Generated Date', getLocalIsoDate()],
  ];
  for (const [k, v] of fields) {
    page.drawText(`${k}:`, { x: margin, y, size: 11, font: bold, color: rgb(0.18, 0.24, 0.34) });
    typed.write(page, v, { x: margin + 135, maxWidth: width - margin * 2 - 135, y, size: 11, font, color: rgb(0.08, 0.12, 0.2) });
    y -= 24;
  }

  y -= 10;
  page.drawRectangle({ x: margin, y: y - 46, width: width - margin * 2, height: 52, color: rgb(0.95, 0.97, 0.99), borderColor: rgb(0.68, 0.76, 0.86), borderWidth: 0.8 });
  page.drawText('SHA-256 Checksum (recheck exact file before uploading):', { x: margin + 10, y: y - 14, size: 9.5, font: bold, color: rgb(0.12, 0.2, 0.34) });
  page.drawText(sha256, { x: margin + 10, y: y - 34, size: 9.5, font: mono, color: rgb(0.01, 0.36, 0.56) });

  y -= 76;
  page.drawText('Rule Audit Summary:', { x: margin, y, size: 12, font: bold, color: rgb(0.08, 0.16, 0.3) });
  y -= 20;
  for (const iss of lms.issues) {
    if (y < 60) break;
    const tag = iss.severity === 'pass' ? '[PASS]' : iss.severity === 'warn' ? '[WARN]' : '[FAIL]';
    typed.write(page, `${tag} ${iss.message}`, { x: margin, maxWidth: width - margin * 2, y, size: 9.5, font, color: rgb(0.16, 0.22, 0.3) });
    y -= 16;
  }

  const pdfBytes = await savePdfClean(doc);
  const jsonBytes = new TextEncoder().encode(JSON.stringify(receipt, null, 2));
  onProgress(100, 'done');
  return {
    receipt,
    extractedText: `SHA-256: ${sha256}\nFile: ${receipt.fileName} (${String(receipt.byteLength)} bytes, ${String(receipt.pageCount)} pages)\nStatus: ${receipt.passedAllRules ? 'PASSED' : 'CHECK WARNINGS'}`,
    artifacts: [
      { fileName: sanitizeFileName(`${op.outputBaseName}-submission-receipt`, '.pdf'), mimeType: 'application/pdf', byteLength: pdfBytes.byteLength, buffer: toIndependentBuffer(pdfBytes) },
      { fileName: sanitizeFileName(`${op.outputBaseName}-submission-receipt`, '.json'), mimeType: 'application/json', byteLength: jsonBytes.byteLength, buffer: toIndependentBuffer(jsonBytes) },
    ],
  };
}
