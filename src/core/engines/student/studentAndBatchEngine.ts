import fontkit from '../../utils/arabicFontkit';
import { zipSync, type Zippable } from 'fflate';
import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFHexString,
  PDFName,
  PDFNumber,
  PDFRawStream,
  PDFString,
  PageSizes,
  StandardFonts,
  rgb,
  type PDFFont,
} from 'pdf-lib';
import { PdfToolboxDomainError } from '../../errors';
import { asDocumentId, type DocumentId, type OutputArtifact } from '../../types';
import type { PreflightIssue, PreflightReport } from '../../types.campus';
import type { Stage5ToolOperation } from '../../types.student';
import { cleanArabicExtractedText, stripControlAndInvisibleChars } from '../arabic/arabicTextCore';
import { openLocalPdfJsDocument } from '../../rendering/pdfjsLoader';
import { drawBiDiText, measureBiDiTextWidth } from '../../utils/bidiPdfDraw';
import {
  containsArabicScript,
  getLocalIsoDate,
  prepareArabicPdfText,
  sanitizeFileName,
  sanitizeForWinAnsi,
  sanitizeZipEntryName,
} from '../../utils/securityUtils';
import { executeAcademicCover, executeMixedNumbering } from '../campus/academicEngine';
import { escapeCsvCell } from '../campus/extractionEngine';
import { executePrintPreflight } from '../campus/reviewPrivacyEngine';
import { attachRootOutlines, type OutlineEntrySpec } from '../structural/outlineBuilder';
import { executeStructuralOperation, type ProgressCallback } from '../structural/structuralEngine';
import { COMPRESSION_PRESETS } from '../wasm/compressionProfiles';
import { executeWasmOperation } from '../wasm/wasmEngine';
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

const THREE_DECIMAL_CURRENCIES = new Set(['OMR', 'KWD', 'BHD', 'JOD', 'TND', 'LYD', 'IQD']);

export function getCurrencyDecimalPlaces(currency: string): number {
  return THREE_DECIMAL_CURRENCIES.has(currency.toUpperCase()) ? 3 : 2;
}

export function formatCurrencyTotal(amount: number, currency: string, useGrouping = true): string {
  const decimals = getCurrencyDecimalPlaces(currency);
  return new Intl.NumberFormat('en-US', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
    useGrouping,
  }).format(amount);
}

/**
 * Normalizes Arabic-Indic digits (٠-٩), Extended Arabic-Indic digits (۰-۹),
 * Arabic decimal mark (٫), and Arabic thousands separator (٬), then distinguishes
 * thousands separators from decimals by position.
 */
export function parseLocalizedAmount(raw: string): number | null {
  const ascii = raw
    .replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[\u06F0-\u06F9]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/\u066B/g, '.')
    .replace(/\u066C/g, ',');

  const match = /\d[\d,.]*/.exec(ascii);
  if (match === null) return null;
  const token = match[0].replace(/[.,]+$/, '');
  if (token.length === 0) return null;

  const hasComma = token.includes(',');
  const hasDot = token.includes('.');
  let normalized: string;

  if (hasComma && hasDot) {
    // Whichever separator appears last is the decimal point
    const lastComma = token.lastIndexOf(',');
    const lastDot = token.lastIndexOf('.');
    if (lastDot > lastComma) {
      normalized = token.replace(/,/g, '');
    } else {
      normalized = token.replace(/\./g, '').replace(',', '.');
    }
  } else if (hasComma) {
    const parts = token.split(',');
    const lastPart = parts.at(-1) ?? '';
    const firstPart = parts[0] ?? '';
    // Multiple commas (1,000,000) or 1-3 leading digits + 3 trailing digits (1,250) -> thousands separator
    if (parts.length > 2 || (lastPart.length === 3 && firstPart.length >= 1 && firstPart.length <= 3)) {
      normalized = token.replace(/,/g, '');
    } else {
      normalized = token.replace(',', '.');
    }
  } else if (hasDot) {
    const parts = token.split('.');
    normalized = parts.length > 2 ? token.replace(/\./g, '') : token;
  } else {
    normalized = token;
  }

  const val = Number.parseFloat(normalized);
  return Number.isFinite(val) ? val : null;
}

/**
 * Critical 7: Parses multi-currency receipts (including Arabic-Indic numerals, 1,250.500 OMR,
 * ١٢٫٥٠ ر.ع, $24.99, 120 SAR) and preserves 3-decimal precision for OMR/KWD/BHD/JOD/TND.
 */
export function computeCurrencyTotals(amountStrings: readonly string[]): Readonly<Record<string, number>> {
  const totals: Record<string, number> = {};
  for (const raw of amountStrings) {
    const trimmed = raw.trim();
    if (trimmed.length === 0) continue;

    const val = parseLocalizedAmount(trimmed);
    if (val === null) continue;

    let currency = 'UNSPECIFIED';
    if (/\$|USD/i.test(trimmed)) currency = 'USD';
    else if (/€|EUR/i.test(trimmed)) currency = 'EUR';
    else if (/£|GBP/i.test(trimmed)) currency = 'GBP';
    else if (/OMR|ر\.ع|ريال عماني/i.test(trimmed)) currency = 'OMR';
    else if (/KWD|د\.ك/i.test(trimmed)) currency = 'KWD';
    else if (/BHD|د\.ب/i.test(trimmed)) currency = 'BHD';
    else if (/SAR|ر\.س|ريال سعودي/i.test(trimmed)) currency = 'SAR';
    else if (/AED|د\.إ|درهم/i.test(trimmed)) currency = 'AED';
    else if (/ريال|ر\.ق|ر\.ي/i.test(trimmed)) currency = 'RIYAL';
    else {
      const codeMatch = /\b([A-Z]{3})\b/.exec(trimmed.toUpperCase());
      if (codeMatch?.[1] !== undefined) currency = codeMatch[1];
    }

    const decimals = getCurrencyDecimalPlaces(currency);
    const factor = 10 ** decimals;
    totals[currency] = Math.round(((totals[currency] ?? 0) + val) * factor) / factor;
  }
  return totals;
}

/**
 * Normal User 9: Multi-file Browser Batch (compress / wipe-metadata / flatten / rename pattern -> single ZIP)
 */
export async function executeBrowserBatch(
  op: Extract<Stage5ToolOperation, { readonly tool: 'browser-batch' }>,
  sourceBuffers: Readonly<Record<DocumentId, ArrayBuffer>>,
  onProgress: ProgressCallback,
): Promise<readonly OutputArtifact[]> {
  if (op.documentIds.length === 0) {
    throw new PdfToolboxDomainError('EMPTY_PAGE_SELECTION', 'Load at least one PDF for batch processing.');
  }

  const zipInput: Zippable = {};
  const usedNames = new Set<string>();
  const pattern = op.namePattern.trim() || '{name}';

  for (let i = 0; i < op.documentIds.length; i += 1) {
    const docId = op.documentIds[i];
    if (docId === undefined) continue;
    const rawName = op.fileNamesById[docId] ?? `document_${String(i + 1)}.pdf`;
    const stem = rawName.replace(/\.pdf$/i, '');

    let outName = sanitizeZipEntryName(
      pattern
        .replace(/\{name\}/gi, stem)
        .replace(/\{n\}/gi, String(i + 1).padStart(2, '0'))
        .replace(/\{date\}/gi, getLocalIsoDate()),
    );
    if (!outName.toLowerCase().endsWith('.pdf')) outName = `${outName}.pdf`;
    if (usedNames.has(outName.toLowerCase())) {
      const baseStem = outName.replace(/\.pdf$/i, '');
      let suffix = 2;
      while (usedNames.has(`${baseStem}_${String(suffix)}.pdf`.toLowerCase())) {
        suffix += 1;
      }
      outName = `${baseStem}_${String(suffix)}.pdf`;
    }
    usedNames.add(outName.toLowerCase());

    const singleMap: Record<DocumentId, ArrayBuffer> = { [docId]: toIndependentBuffer(getBytes(sourceBuffers, docId)) };
    let outBytes: Uint8Array;

    if (op.action === 'rename-only') {
      outBytes = getBytes(sourceBuffers, docId);
    } else if (op.action === 'wipe-metadata') {
      const arts = await executeStructuralOperation(
        { tool: 'metadata', documentId: docId, mode: 'wipe-all', outputFileName: outName },
        singleMap,
        () => {},
      );
      outBytes = new Uint8Array(arts[0]?.buffer ?? new ArrayBuffer(0));
    } else if (op.action === 'flatten-sanitize') {
      const res = await executeWasmOperation(
        { tool: 'flatten', documentId: docId, flattenForms: true, flattenAnnotations: true, removeScripts: true, outputFileName: outName },
        singleMap,
        () => {},
      );
      outBytes = new Uint8Array(res.artifacts[0]?.buffer ?? new ArrayBuffer(0));
    } else {
      const res = await executeWasmOperation(
        { tool: 'compress', documentId: docId, profile: COMPRESSION_PRESETS.balanced, outputFileName: outName },
        singleMap,
        () => {},
      );
      outBytes = new Uint8Array(res.artifacts[0]?.buffer ?? new ArrayBuffer(0));
    }

    zipInput[outName] = [outBytes, { level: 0 }];
    onProgress(10 + Math.round(((i + 1) / op.documentIds.length) * 80), 'batch-processing');
  }

  onProgress(95, 'archiving-zip');
  const zipBytes = zipSync(zipInput);
  onProgress(100, 'done');
  return [
    {
      fileName: sanitizeFileName(op.outputZipName, '.zip'),
      mimeType: 'application/zip',
      byteLength: zipBytes.byteLength,
      buffer: toIndependentBuffer(zipBytes),
    },
  ];
}

/**
 * Student 6: Collate One-Sided Scans (interleave Fronts PDF and Backs PDF into correct page order)
 */
export async function executeCollateDuplex(
  op: Extract<Stage5ToolOperation, { readonly tool: 'collate-duplex' }>,
  sourceBuffers: Readonly<Record<DocumentId, ArrayBuffer>>,
  onProgress: ProgressCallback,
): Promise<readonly OutputArtifact[]> {
  onProgress(10, 'loading-scan-batches');
  const frontsDoc = await PDFDocument.load(getBytes(sourceBuffers, op.frontsDocumentId), { updateMetadata: false });
  const backsDoc = await PDFDocument.load(getBytes(sourceBuffers, op.backsDocumentId), { updateMetadata: false });

  const outDoc = await PDFDocument.create();
  const frontIndices = Array.from({ length: frontsDoc.getPageCount() }, (_, i) => i);
  const backCount = backsDoc.getPageCount();
  const backIndices = op.reverseBacks
    ? Array.from({ length: backCount }, (_, i) => backCount - 1 - i)
    : Array.from({ length: backCount }, (_, i) => i);

  const [copiedFronts, copiedBacks] = await Promise.all([
    frontIndices.length > 0 ? copyPagesClean(outDoc, frontsDoc, frontIndices) : Promise.resolve([]),
    backIndices.length > 0 ? copyPagesClean(outDoc, backsDoc, backIndices) : Promise.resolve([]),
  ]);

  const maxLen = Math.max(copiedFronts.length, copiedBacks.length);
  for (let i = 0; i < maxLen; i += 1) {
    const f = copiedFronts[i];
    if (f !== undefined) outDoc.addPage(f);
    const b = copiedBacks[i];
    if (b !== undefined) outDoc.addPage(b);
    onProgress(25 + Math.round(((i + 1) / Math.max(1, maxLen)) * 65), 'collating-pages');
  }

  const saved = await savePdfClean(outDoc);
  onProgress(100, 'done');
  return [{ fileName: op.outputFileName, mimeType: 'application/pdf', byteLength: saved.byteLength, buffer: toIndependentBuffer(saved) }];
}

/**
 * Student 7: Group Project Merge (clean divider page per member + bookmarks + continuous page numbering)
 */
export async function executeGroupProjectMerge(
  op: Extract<Stage5ToolOperation, { readonly tool: 'group-project-merge' }>,
  sourceBuffers: Readonly<Record<DocumentId, ArrayBuffer>>,
  onProgress: ProgressCallback,
): Promise<readonly OutputArtifact[]> {
  if (op.members.length === 0) {
    throw new PdfToolboxDomainError('EMPTY_PAGE_SELECTION', 'Load at least one team member PDF.');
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

  const outlines: OutlineEntrySpec[] = [];

  for (let i = 0; i < op.members.length; i += 1) {
    const member = op.members[i];
    if (member === undefined) continue;

    // Insert clean divider page for this team member
    const dividerIdx = outDoc.getPageCount();
    const divider = outDoc.addPage(PageSizes.A4);
    const { width, height } = divider.getSize();
    divider.drawRectangle({ x: 0, y: height * 0.56, width, height: 6, color: rgb(0.08, 0.32, 0.62) });

    const isArabicDivider = unicodeBytes !== null && (containsArabicScript(op.projectTitle) || containsArabicScript(member.memberName) || containsArabicScript(member.sectionTitle));
    const baseDir: 'rtl' | 'ltr' = isArabicDivider ? 'rtl' : 'ltr';
    const projLabel = fmt(op.projectTitle || (isArabicDivider ? 'مشروع جماعي' : 'Group Project'));
    const rawSec = (member.sectionTitle || member.memberName).trim();
    const alreadyNumbered = /^(?:section|part|chapter|القسم|الفصل|الجزء)\s*[0-9٠-٩]+/i.test(rawSec);
    const secLabel = fmt(alreadyNumbered ? rawSec : isArabicDivider ? `القسم ${String(i + 1)}: ${rawSec}` : `Section ${String(i + 1)}: ${rawSec}`);
    const byLabel = fmt(isArabicDivider ? `إعداد: ${member.memberName}` : `Prepared by: ${member.memberName}`);
    const xFor = (txt: string, font: PDFFont, size: number): number => isArabicDivider ? Math.max(56, width - 56 - measureBiDiTextWidth(txt, font, size, 'rtl')) : 56;
    drawBiDiText(divider, projLabel, { x: xFor(projLabel, regularFont, 13), y: height * 0.62, size: 13, font: regularFont, color: rgb(0.35, 0.42, 0.52), baseDir });
    drawBiDiText(divider, secLabel, { x: xFor(secLabel, boldFont, 22), y: height * 0.49, size: 22, font: boldFont, color: rgb(0.06, 0.14, 0.3), baseDir });
    drawBiDiText(divider, byLabel, { x: xFor(byLabel, regularFont, 14), y: height * 0.43, size: 14, font: regularFont, color: rgb(0.2, 0.28, 0.4), baseDir });

    outlines.push({ title: `${String(i + 1)}. ${member.sectionTitle || member.memberName}`, targetPageIndex: dividerIdx });

    const srcDoc = await PDFDocument.load(getBytes(sourceBuffers, member.documentId), { updateMetadata: false });
    const indices = Array.from({ length: srcDoc.getPageCount() }, (_, idx) => idx);
    const copied = await copyPagesClean(outDoc, srcDoc, indices);
    for (const p of copied) outDoc.addPage(p);

    onProgress(10 + Math.round(((i + 1) / op.members.length) * 75), 'merging-group-sections');
  }

  attachRootOutlines(outDoc, outlines);

  if (op.addContinuousNumbers) {
    const allPages = outDoc.getPages();
    allPages.forEach((p, idx) => {
      const label = `${String(idx + 1)} / ${String(allPages.length)}`;
      const w = regularFont.widthOfTextAtSize(label, 10);
      p.drawText(label, { x: (p.getWidth() - w) / 2, y: 20, size: 10, font: regularFont, color: rgb(0.3, 0.35, 0.42) });
    });
  }

  const saved = await savePdfClean(outDoc);
  onProgress(100, 'done');
  return [{ fileName: op.outputFileName, mimeType: 'application/pdf', byteLength: saved.byteLength, buffer: toIndependentBuffer(saved) }];
}

/**
 * Student 5: Highlights to Study Notes (extracts /Highlight, /Text, /FreeText, /Underline annotations -> Markdown + Anki CSV flashcards)
 */
function extractAnnotationBounds(dict: PDFDict): readonly [number, number, number, number] | null {
  const qp = dict.lookupMaybe(PDFName.of('QuadPoints'), PDFArray);
  if (qp !== undefined && qp.size() >= 8) {
    const xs: number[] = [];
    const ys: number[] = [];
    for (let k = 0; k + 1 < qp.size(); k += 2) {
      const xObj = qp.get(k); const yObj = qp.get(k + 1);
      if (xObj instanceof PDFNumber && yObj instanceof PDFNumber) { xs.push(xObj.asNumber()); ys.push(yObj.asNumber()); }
    }
    if (xs.length > 0 && ys.length > 0) return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
  }
  const rect = dict.lookupMaybe(PDFName.of('Rect'), PDFArray);
  if (rect !== undefined && rect.size() >= 4) {
    const nums = [0, 1, 2, 3].map((idx) => { const o = rect.get(idx); return o instanceof PDFNumber ? o.asNumber() : 0; });
    const x0 = nums[0] ?? 0; const y0 = nums[1] ?? 0; const x1 = nums[2] ?? 0; const y1 = nums[3] ?? 0;
    return [Math.min(x0, x1), Math.min(y0, y1), Math.max(x0, x1), Math.max(y0, y1)];
  }
  return null;
}

export async function executeHighlightsToNotes(
  op: Extract<Stage5ToolOperation, { readonly tool: 'highlights-to-notes' }>,
  sourceBuffers: Readonly<Record<DocumentId, ArrayBuffer>>,
  onProgress: ProgressCallback,
): Promise<{ readonly artifacts: readonly OutputArtifact[]; readonly extractedText: string }> {
  onProgress(15, 'extracting-study-notes');
  const bytes = getBytes(sourceBuffers, op.documentId);
  const doc = await PDFDocument.load(bytes, { updateMetadata: false });
  const pages = doc.getPages();
  let pdfJsDoc: Awaited<ReturnType<typeof openLocalPdfJsDocument>> | null = null;
  try {
    pdfJsDoc = await openLocalPdfJsDocument(bytes);
  } catch {
    pdfJsDoc = null;
  }
  const notes: { readonly page: number; readonly kind: string; readonly content: string }[] = [];
  const studyTypes = new Set(['Highlight', 'Text', 'FreeText', 'Underline', 'Squiggly']);

  try {
    for (let i = 0; i < pages.length; i += 1) {
      const page = pages[i];
      if (page === undefined) continue;
      const annots = page.node.lookupMaybe(PDFName.of('Annots'), PDFArray);
      if (annots === undefined) continue;

      let cachedItems: readonly { readonly x: number; readonly y: number; readonly w: number; readonly h: number; readonly str: string }[] | null = null;
      const loadPageItems = async (): Promise<readonly { readonly x: number; readonly y: number; readonly w: number; readonly h: number; readonly str: string }[]> => {
        if (cachedItems !== null) return cachedItems;
        if (pdfJsDoc === null || i + 1 > pdfJsDoc.numPages) { cachedItems = []; return cachedItems; }
        const jsPage = await pdfJsDoc.getPage(i + 1);
        try {
          const tc = await jsPage.getTextContent();
          cachedItems = tc.items
            .filter((it) => typeof it.str === 'string' && it.str.trim().length > 0 && it.transform !== undefined)
            .map((it) => {
              const tr = it.transform;
              const h = Math.max(6, Math.abs(tr?.[3] ?? 10));
              const w = typeof it.width === 'number' && it.width > 0 ? it.width : (it.str?.length ?? 1) * h * 0.5;
              return { x: tr?.[4] ?? 0, y: tr?.[5] ?? 0, w, h, str: (it.str ?? '').trim() };
            });
        } finally { jsPage.cleanup(); }
        return cachedItems;
      };

      for (let j = 0; j < annots.size(); j += 1) {
        const dict = annots.lookupMaybe(j, PDFDict);
        if (dict === undefined) continue;
        const subtypeObj = dict.get(PDFName.of('Subtype'));
        const subtype = subtypeObj instanceof PDFName ? subtypeObj.decodeText() : '';
        if (!studyTypes.has(subtype)) continue;

        const contentsObj = dict.get(PDFName.of('Contents'));
        const rawComment = contentsObj instanceof PDFString || contentsObj instanceof PDFHexString ? contentsObj.decodeText().trim() : '';
        const noteComment = cleanArabicExtractedText(rawComment, { autoFixOrder: true, preserveLineBreaks: false });

        let underText = '';
        const bounds = extractAnnotationBounds(dict);
        if (bounds !== null) {
          const [bx0, by0, bx1, by1] = bounds;
          const items = await loadPageItems();
          const matched = items.filter((it) => {
            const cx = it.x + it.w / 2; const cy = it.y + it.h / 2;
            return cx >= bx0 - 4 && cx <= bx1 + 4 && cy >= by0 - 4 && cy <= by1 + 4;
          });
          if (matched.length > 0) {
            const hasAr = matched.some((m) => containsArabicScript(m.str));
            matched.sort((a, b) => (Math.abs(a.y - b.y) > 4 ? b.y - a.y : hasAr ? b.x - a.x : a.x - b.x));
            let joined = '';
            for (let k = 0; k < matched.length; k += 1) {
              const cur = matched[k];
              if (cur === undefined) continue;
              const txt = stripControlAndInvisibleChars(cur.str);
              if (txt.length === 0) continue;
              const prev = k > 0 ? matched[k - 1] : undefined;
              if (prev !== undefined) {
                const sameRow = Math.abs(prev.y - cur.y) <= 4;
                const gap = hasAr ? prev.x - (cur.x + cur.w) : cur.x - (prev.x + prev.w);
                if (!sameRow || (gap >= Math.max(1.6, cur.h * 0.16) && !joined.endsWith(' ') && !txt.startsWith(' '))) {
                  joined += ' ';
                }
              }
              joined += txt;
            }
            underText = cleanArabicExtractedText(joined, { autoFixOrder: true, preserveLineBreaks: false });
          }
        }
        const combined = underText.length > 0 && noteComment.length > 0 && noteComment !== underText
          ? `${underText} — Note: ${noteComment}`
          : underText || noteComment || `[${subtype} on Page ${String(i + 1)}]`;
        notes.push({ page: i + 1, kind: subtype, content: combined });
      }
      onProgress(15 + Math.round(((i + 1) / Math.max(1, pages.length)) * 75), 'scanning-notes');
    }
  } finally {
    if (pdfJsDoc !== null) await pdfJsDoc.destroy();
  }

  if (notes.length === 0) throw new PdfToolboxDomainError('EMPTY_PAGE_SELECTION', 'No highlights or study annotations were found in this PDF.');

  const mdLines: string[] = ['# Study Notes & Highlights', ''];
  const csvLines: string[] = ['Front,Back'];
  for (const n of notes) {
    mdLines.push(`- **Page ${String(n.page)} (${n.kind}):** ${n.content}`);
    csvLines.push(`${escapeCsvCell(`Page ${String(n.page)} — ${n.kind}`)},${escapeCsvCell(n.content)}`);
  }
  const mdText = mdLines.join('\n');
  const csvText = csvLines.join('\n');
  const mdBytes = new TextEncoder().encode(`\uFEFF${mdText}`);
  const csvBytes = new TextEncoder().encode(`\uFEFF${csvText}`);
  onProgress(100, 'done');
  return {
    extractedText: mdText,
    artifacts: [
      { fileName: sanitizeFileName(`${op.outputBaseName}-study-notes`, '.md'), mimeType: 'text/markdown', byteLength: mdBytes.byteLength, buffer: toIndependentBuffer(mdBytes) },
      { fileName: sanitizeFileName(`${op.outputBaseName}-anki-cards`, '.csv'), mimeType: 'text/csv', byteLength: csvBytes.byteLength, buffer: toIndependentBuffer(csvBytes) },
    ],
  };
}

/**
 * Student 3: Moodle / Blackboard Submission Checker (Size, A4, Fonts, Unencrypted, Filename, PDF/A indicator)
 */
export async function executeLmsSubmissionCheck(
  op: Extract<Stage5ToolOperation, { readonly tool: 'lms-submission-check' }>,
  sourceBuffers: Readonly<Record<DocumentId, ArrayBuffer>>,
  onProgress: ProgressCallback,
): Promise<PreflightReport> {
  const base = await executePrintPreflight({ tool: 'print-preflight', documentId: op.documentId }, sourceBuffers, onProgress);
  const bytes = getBytes(sourceBuffers, op.documentId);
  const maxBytes = Math.round(op.maxSizeMb * 1_000_000);
  const warnBytes = Math.round(maxBytes * 0.97);
  const sizeOk = bytes.byteLength <= maxBytes;
  const nearLimit = sizeOk && bytes.byteLength > warnBytes;
  const hasUnsafeChars = /[<>:"/\\|?*#%&{}]/.test(op.fileName) || op.fileName.length > 140;

  let hasPdfA = false;
  try {
    const doc = await PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false, throwOnInvalidObject: false });
    const metaRef = doc.catalog.get(PDFName.of('Metadata'));
    if (metaRef !== undefined) {
      const metaObj = doc.context.lookup(metaRef);
      if (metaObj instanceof PDFRawStream) {
        const xmp = new TextDecoder('utf-8', { fatal: false }).decode(metaObj.contents);
        if (xmp.includes('pdfaid:part')) hasPdfA = true;
      }
    }
  } catch { /* fallback below */ }
  if (!hasPdfA) hasPdfA = new TextDecoder('latin1').decode(bytes).includes('pdfaid:part');

  const extraIssues: PreflightIssue[] = [
    sizeOk
      ? nearLimit
        ? { severity: 'warn', code: 'FILE_SIZE_OK', message: `File size (${(bytes.byteLength / 1_000_000).toFixed(2)} MB) fits under ${String(op.maxSizeMb)} MB, but is within 3% of the portal cap.` }
        : { severity: 'pass', code: 'FILE_SIZE_OK', message: `File size (${(bytes.byteLength / 1_000_000).toFixed(2)} MB) passes the ${String(op.maxSizeMb)} MB LMS limit.` }
      : { severity: 'fail', code: 'FILE_TOO_LARGE', message: `File size (${(bytes.byteLength / 1_000_000).toFixed(2)} MB) exceeds the ${String(op.maxSizeMb)} MB LMS limit. Run Target Size Compress.` },
    !hasUnsafeChars
      ? { severity: 'pass', code: 'FILENAME_SAFE', message: `Filename "${op.fileName}" is valid for Moodle & Blackboard portals.` }
      : { severity: 'warn', code: 'FILENAME_WARN', message: `Filename "${op.fileName}" contains special characters or is overly long; rename before uploading.` },
    hasPdfA
      ? { severity: 'pass', code: 'PDFA_DETECTED', message: 'PDF/A archival metadata tag detected.' }
      : { severity: 'warn', code: 'PDFA_MISSING', message: 'Standard PDF (not PDF/A). Accepted by most Moodle/Blackboard courses unless PDF/A is explicitly required.' },
  ];
  if (op.requireA4 && !base.uniquePageSizes.every((s) => s === '210×297 mm' || s === '297×210 mm')) {
    extraIssues.push({ severity: 'fail', code: 'PAGE_NOT_A4', message: `Non-A4 pages detected (${base.uniquePageSizes.join(', ')}). Run Normalize Page Sizes -> A4.` });
  }
  const allIssues = [...extraIssues, ...base.issues];
  return { ...base, issues: allIssues, readyForPrint: allIssues.every((i) => i.severity !== 'fail') };
}

/**
 * Student 1 & 2: Thesis-Ready Wizard (Cover + Declaration + Auto-Generated TOC + Mixed Numbering + /PageLabels + Bookmarks)
 */
export async function executeThesisWizard(
  op: Extract<Stage5ToolOperation, { readonly tool: 'thesis-wizard' }>,
  sourceBuffers: Readonly<Record<DocumentId, ArrayBuffer>>,
  onProgress: ProgressCallback,
): Promise<readonly OutputArtifact[]> {
  onProgress(10, 'building-thesis-cover');
  const stageDocId = asDocumentId('thesis-stage');

  // Step 1: Prepend Academic Cover Page in place
  const coveredArts = await executeAcademicCover(
    {
      tool: 'academic-cover',
      documentId: op.documentId,
      direction: op.direction,
      template: op.template,
      accentColorHex: op.accentColorHex,
      university: op.university,
      department: op.department,
      course: '',
      title: op.title,
      studentName: op.studentName,
      studentId: op.studentId,
      instructor: op.supervisor,
      dateText: op.dateText,
      ...(op.arabicFontBytes !== undefined ? { arabicFontBytes: op.arabicFontBytes } : {}),
      outputFileName: op.outputFileName,
    },
    sourceBuffers,
    () => {},
  );

  const doc = await PDFDocument.load(new Uint8Array(coveredArts[0]?.buffer ?? new ArrayBuffer(0)), { updateMetadata: false });
  const unicodeBytes = op.arabicFontBytes !== undefined && op.arabicFontBytes.byteLength > 0 ? op.arabicFontBytes : null;
  let regularFont: PDFFont;
  let boldFont: PDFFont;
  if (unicodeBytes !== null) {
    doc.registerFontkit(fontkit);
    regularFont = await doc.embedFont(new Uint8Array(unicodeBytes), { subset: false, features: { liga: true, rlig: true, calt: true, mark: true, mkmk: true } });
    boldFont = regularFont;
  } else {
    regularFont = await doc.embedFont(StandardFonts.Helvetica);
    boldFont = await doc.embedFont(StandardFonts.HelveticaBold);
  }
  const fmt = (t: string): string => (unicodeBytes !== null ? prepareArabicPdfText(t) : sanitizeForWinAnsi(t));

  let frontPagesInserted = 1; // Cover = page 1 (idx 0)

  const isRtlThesis = op.direction === 'rtl' && unicodeBytes !== null;

  if (op.includeDeclarationPage) {
    onProgress(35, 'inserting-declaration');
    const decl = doc.insertPage(frontPagesInserted, PageSizes.A4);
    const { width, height } = decl.getSize();
    const heading = fmt(isRtlThesis ? 'إقرار الأمانة العلمية' : 'Declaration of Originality');
    const headW = measureBiDiTextWidth(heading, boldFont, 18, op.direction);
    drawBiDiText(decl, heading, { x: isRtlThesis ? Math.max(56, width - 56 - headW) : 56, y: height - 96, size: 18, font: boldFont, color: rgb(0.08, 0.2, 0.4), baseDir: op.direction });

    const bodyText = fmt(op.declarationText.trim() || (isRtlThesis ? 'أقر بأن هذا البحث من إعدادي الشخصي وأن جميع المصادر المرجعية قد تم توثيقها بدقة.' : 'I hereby declare that this thesis/report is my own original work and all external sources have been properly cited.'));
    const words = bodyText.split(/\s+/).filter((w) => w.length > 0);
    const bodyLines: string[] = [];
    let curLine = '';
    for (const word of words) {
      const cand = curLine.length === 0 ? word : `${curLine} ${word}`;
      if (measureBiDiTextWidth(cand, regularFont, 12, op.direction) <= width - 112) curLine = cand;
      else { if (curLine.length > 0) bodyLines.push(curLine); curLine = word; }
    }
    if (curLine.length > 0) bodyLines.push(curLine);
    let dy = height - 146;
    for (const line of bodyLines) {
      const lw = measureBiDiTextWidth(line, regularFont, 12, op.direction);
      drawBiDiText(decl, line, { x: isRtlThesis ? Math.max(56, width - 56 - lw) : 56, y: dy, size: 12, font: regularFont, color: rgb(0.15, 0.18, 0.24), baseDir: op.direction });
      dy -= 22;
    }
    const sigLine = fmt(`${op.studentName}${op.studentId ? ` (${op.studentId})` : ''} — ${op.dateText}`);
    const sigW = measureBiDiTextWidth(sigLine, boldFont, 11, op.direction);
    drawBiDiText(decl, sigLine, { x: isRtlThesis ? Math.max(56, width - 56 - sigW) : 56, y: 120, size: 11, font: boldFont, color: rgb(0.15, 0.2, 0.3), baseDir: op.direction });
    frontPagesInserted += 1;
  }

  // Student 3: Optional Side-by-Side Bilingual Abstract Page (English left | Arabic right)
  if (op.includeBilingualAbstract === true) {
    onProgress(45, 'inserting-bilingual-abstract');
    const absPage = doc.insertPage(frontPagesInserted, PageSizes.A4);
    frontPagesInserted += 1;
    const { width, height } = absPage.getSize();
    const margin = 42;
    const colGap = 24;
    const colW = (width - margin * 2 - colGap) / 2;

    // Vertical divider between English (left) and Arabic (right) columns
    absPage.drawLine({
      start: { x: width / 2, y: 64 },
      end: { x: width / 2, y: height - 70 },
      thickness: 0.6,
      color: rgb(0.75, 0.8, 0.88),
    });

    const drawCol = (headingTxt: string, bodyRaw: string, colLeftX: number, colDir: 'ltr' | 'rtl'): void => {
      const safeHead = fmt(headingTxt);
      const hw = measureBiDiTextWidth(safeHead, boldFont, 14, colDir);
      drawBiDiText(absPage, safeHead, {
        x: colDir === 'rtl' ? Math.max(colLeftX, colLeftX + colW - hw) : colLeftX,
        y: height - 86,
        size: 14,
        font: boldFont,
        color: rgb(0.06, 0.18, 0.4),
        baseDir: colDir,
      });

      const safeBody = fmt(bodyRaw.trim());
      const words = safeBody.split(/\s+/).filter((w) => w.length > 0);
      let line = '';
      let cy = height - 118;
      const emit = (txt: string): void => {
        if (cy < 68 || txt.length === 0) return;
        const lw = measureBiDiTextWidth(txt, regularFont, 10.5, colDir);
        drawBiDiText(absPage, txt, {
          x: colDir === 'rtl' ? Math.max(colLeftX, colLeftX + colW - lw) : colLeftX,
          y: cy,
          size: 10.5,
          font: regularFont,
          color: rgb(0.14, 0.18, 0.24),
          baseDir: colDir,
        });
        cy -= 17;
      };
      for (const w of words) {
        const cand = line.length === 0 ? w : `${line} ${w}`;
        if (measureBiDiTextWidth(cand, regularFont, 10.5, colDir) <= colW) line = cand;
        else { emit(line); line = w; }
      }
      emit(line);
    };

    drawCol('Abstract', op.abstractEnglish ?? 'English abstract text.', margin, 'ltr');
    drawCol(
      unicodeBytes !== null ? 'الملخص' : 'Arabic Abstract',
      op.abstractArabic ?? (unicodeBytes !== null ? 'نص الملخص العربي للرسالة.' : 'Arabic abstract (attach Arabic TTF font).'),
      margin + colW + colGap,
      unicodeBytes !== null ? 'rtl' : 'ltr',
    );
  }

  if (op.includeTocPage) {
    onProgress(55, 'generating-toc');
    const validChapters = op.chapters.filter((ch) => ch.title.trim().length > 0);
    const createTocPage = (isCont: boolean): { readonly page: ReturnType<PDFDocument['insertPage']>; readonly width: number; readonly startY: number } => {
      const p = doc.insertPage(frontPagesInserted, PageSizes.A4);
      frontPagesInserted += 1;
      const { width, height } = p.getSize();
      const baseTitle = isRtlThesis ? 'فهرس المحتويات' : 'Table of Contents';
      const tocHeading = fmt(isCont ? `${baseTitle} (${isRtlThesis ? 'تابع' : 'cont.'})` : baseTitle);
      const hw = measureBiDiTextWidth(tocHeading, boldFont, 18, op.direction);
      drawBiDiText(p, tocHeading, { x: isRtlThesis ? Math.max(56, width - 56 - hw) : 56, y: height - 90, size: 18, font: boldFont, color: rgb(0.08, 0.2, 0.4), baseDir: op.direction });
      return { page: p, width, startY: height - 135 };
    };
    let currentToc = createTocPage(false);
    let y = currentToc.startY;
    for (const ch of validChapters) {
      if (y < 70) { currentToc = createTocPage(true); y = currentToc.startY; }
      const titleLabel = fmt(ch.title.trim());
      const rawPageStr = String(ch.pageNumber);
      const pageStr =
        op.mainDigitStyle === 'arabic-indic' && unicodeBytes !== null
          ? rawPageStr.replace(/[0-9]/g, (d) => ['٠', '١', '٢', '٣', '٤', '٥', '٦', '٧', '٨', '٩'][Number(d)] ?? d)
          : rawPageStr;
      const titleW = measureBiDiTextWidth(titleLabel, regularFont, 12, op.direction);
      const numW = boldFont.widthOfTextAtSize(pageStr, 12);
      const titleX = isRtlThesis ? Math.max(96, currentToc.width - 56 - titleW) : 56;
      const numX = isRtlThesis ? 56 : currentToc.width - 56 - numW;
      drawBiDiText(currentToc.page, titleLabel, { x: titleX, y, size: 12, font: regularFont, color: rgb(0.1, 0.14, 0.22), baseDir: op.direction });
      drawBiDiText(currentToc.page, pageStr, { x: numX, y, size: 12, font: boldFont, color: rgb(0.1, 0.14, 0.22), baseDir: 'ltr' });
      currentToc.page.drawLine({ start: { x: 56, y: y - 6 }, end: { x: currentToc.width - 56, y: y - 6 }, thickness: 0.4, color: rgb(0.82, 0.85, 0.9) });
      y -= 28;
    }
  }

  // Step 4: Attach clickable PDF Outlines (offset by inserted front pages!)
  const outlineSpecs: OutlineEntrySpec[] = op.chapters
    .filter((c) => c.title.trim().length > 0)
    .map((c) => ({
      title: c.title.trim(),
      targetPageIndex: Math.max(0, Math.min(doc.getPageCount() - 1, frontPagesInserted + c.pageNumber - 1)),
    }));
  attachRootOutlines(doc, outlineSpecs);

  const intermediate = await savePdfClean(doc);
  onProgress(75, 'applying-mixed-numbering-and-labels');

  // Step 5: Mixed Academic Numbering + real PDF /PageLabels (skip cover, roman/abjad for declaration+TOC, 1,2,3 for main chapters!)
  return await executeMixedNumbering(
    {
      tool: 'mixed-numbering',
      documentId: stageDocId,
      skipFirstPages: 1,
      frontMatterEndPage: frontPagesInserted > 1 ? frontPagesInserted : 0,
      frontMatterStyle: op.frontMatterStyle,
      mainDigitStyle: op.mainDigitStyle,
      ...(op.arabicFontBytes !== undefined ? { arabicFontBytes: op.arabicFontBytes } : {}),
      outputFileName: op.outputFileName,
    },
    { [stageDocId]: toIndependentBuffer(intermediate) },
    onProgress,
  );
}
