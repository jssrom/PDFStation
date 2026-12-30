import { createAnyTextWriter } from '../../utils/anyTextWriter';
import fontkit from '../../utils/arabicFontkit';
import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFHexString,
  PDFName,
  PDFRawStream,
  PDFString,
  PageSizes,
  StandardFonts,
  rgb,
  type PDFFont,
} from 'pdf-lib';
import { PdfToolboxDomainError } from '../../errors';
import { openLocalPdfJsDocument } from '../../rendering/pdfjsLoader';
import type { DocumentId, OutputArtifact } from '../../types';
import { drawArabicCanvasFallback } from '../../utils/arabicCanvasFallback';
import { drawBiDiText, measureBiDiTextWidth } from '../../utils/bidiPdfDraw';
import { containsArabicScript, prepareArabicPdfText, sanitizeFileName, sanitizeForWinAnsi } from '../../utils/securityUtils';
import {
  auditFiguresAndTablesCrossRefs,
  type FiguresTablesAuditReport,
} from '../../utils/universityAcademicUtils';
import { attachRootOutlines, type OutlineEntrySpec } from '../structural/outlineBuilder';
import { purgeAllMetadataObjectsFromDoc, type ProgressCallback } from '../structural/structuralEngine';
import { loadMuPdfWasm } from '../wasm/wasmLoader';
import { copyPagesClean, savePdfClean } from '../../utils/pdfCleanSave';

function toIndependentBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

/* ============================================================================
 * Suggestion 13: Weekly Reading Packet (TOC & Bookmarks by Week + Source/Orig Pages/Permission)
 * ============================================================================ */

export interface WeeklyReadingExcerptSpec {
  readonly id: string;
  readonly weekNumber: number; // e.g. 1, 2, 3...
  readonly weekTitle?: string;
  readonly readingTitle: string;
  readonly documentId: DocumentId;
  readonly sourceCitation: string; // e.g. "Smith (2024), Journal of Engineering"
  readonly originalPageRange: string; // e.g. "pp. 142–158"
  readonly usagePermission: string; // e.g. "Fair Use — Course Enrolled Only" | "CC-BY 4.0"
}

export interface WeeklyReadingPacketInput {
  readonly courseTitle: string;
  readonly term: string;
  readonly lecturerName: string;
  readonly excerpts: readonly WeeklyReadingExcerptSpec[];
  readonly arabicFontBytes?: ArrayBuffer;
  readonly outputFileName: string;
}

/**
 * Suggestion 13: Builds a Weekly Reading Packet where TOC and nested PDF bookmarks are organized
 * strictly by Week (not by file upload order), and every reading excerpt carries its source citation,
 * original page numbering, and lecturer-declared usage permission.
 */
export async function executeWeeklyReadingPacket(
  input: WeeklyReadingPacketInput,
  sourceBuffers: Readonly<Record<DocumentId, ArrayBuffer>>,
  onProgress: ProgressCallback,
): Promise<{
  readonly artifacts: readonly OutputArtifact[];
  readonly weekCount: number;
  readonly totalPages: number;
  readonly outlineTree: readonly OutlineEntrySpec[];
}> {
  const valid = input.excerpts.filter((ex) => sourceBuffers[ex.documentId] !== undefined);
  if (valid.length === 0) {
    throw new PdfToolboxDomainError('EMPTY_PAGE_SELECTION', 'Assign at least one loaded PDF excerpt to a week first.');
  }

  onProgress(10, 'grouping-by-week');
  const byWeek = new Map<number, WeeklyReadingExcerptSpec[]>();
  for (const ex of valid) {
    const wk = Math.max(1, Math.round(ex.weekNumber));
    const list = byWeek.get(wk) ?? [];
    list.push(ex);
    byWeek.set(wk, list);
  }
  const sortedWeeks = Array.from(byWeek.keys()).sort((a, b) => a - b);

  const outDoc = await PDFDocument.create();
  const hasFont = input.arabicFontBytes !== undefined && input.arabicFontBytes.byteLength > 0;
  let regular: PDFFont;
  let bold: PDFFont;
  if (input.arabicFontBytes !== undefined && input.arabicFontBytes.byteLength > 0) {
    outDoc.registerFontkit(fontkit);
    regular = await outDoc.embedFont(new Uint8Array(input.arabicFontBytes), {
      subset: false,
      features: { liga: true, rlig: true, calt: true, mark: true, mkmk: true },
    });
    bold = regular;
  } else {
    regular = await outDoc.embedFont(StandardFonts.Helvetica);
    bold = await outDoc.embedFont(StandardFonts.HelveticaBold);
  }

  const footers = await createAnyTextWriter(outDoc, input.excerpts.flatMap((e) => [e.sourceCitation, e.readingTitle, e.usagePermission, e.originalPageRange]));

  const drawTextSmart = async (
    page: ReturnType<PDFDocument['addPage']>,
    text: string,
    x: number,
    y: number,
    size: number,
    isBold: boolean,
    colorHex: string,
    colorRgb: ReturnType<typeof rgb>,
    maxW: number,
  ): Promise<void> => {
    const dir: 'rtl' | 'ltr' = containsArabicScript(text) ? 'rtl' : 'ltr';
    if (containsArabicScript(text) && !hasFont) {
      const ok = await drawArabicCanvasFallback(outDoc, page, text, {
        anchorX: dir === 'rtl' ? x + maxW : x,
        baselineY: y,
        fontSizePt: size,
        colorHex,
        align: dir === 'rtl' ? 'right' : 'left',
        bold: isBold,
        maxWidthPt: maxW,
      });
      if (ok) return;
    }
    const font = isBold ? bold : regular;
    const safe = hasFont ? prepareArabicPdfText(text) : sanitizeForWinAnsi(text);
    const w = measureBiDiTextWidth(safe, font, size, dir);
    drawBiDiText(page, safe, {
      x: dir === 'rtl' ? Math.max(x, x + maxW - w) : x,
      y,
      size,
      font,
      color: colorRgb,
      baseDir: dir,
    });
  };

  // Reserve Page 0 for the Weekly Table of Contents
  const tocPage = outDoc.addPage(PageSizes.A4);
  const { width: tocW, height: tocH } = tocPage.getSize();
  const tocEntries: {
    readonly weekNumber: number;
    readonly weekTitle: string;
    readonly readingTitle: string;
    readonly sourceCitation: string;
    readonly originalPageRange: string;
    readonly usagePermission: string;
    readonly packetStartPage1: number;
  }[] = [];

  const outlineTree: OutlineEntrySpec[] = [];

  for (let wi = 0; wi < sortedWeeks.length; wi += 1) {
    const weekNum = sortedWeeks[wi] ?? 1;
    const items = byWeek.get(weekNum) ?? [];
    const weekTitle = items.find((it) => (it.weekTitle ?? '').trim().length > 0)?.weekTitle?.trim() ?? `Week ${String(weekNum)}`;

    // Add Week Divider Page
    const weekStartIdx = outDoc.getPageCount();
    const divPage = outDoc.addPage(PageSizes.A4);
    const { width: dw, height: dh } = divPage.getSize();
    divPage.drawRectangle({ x: 0, y: dh - 140, width: dw, height: 140, color: rgb(0.07, 0.13, 0.24) });
    await drawTextSmart(divPage, `Week ${String(weekNum)} — ${weekTitle}`, 48, dh - 64, 22, true, '#ffffff', rgb(1, 1, 1), dw - 96);
    await drawTextSmart(divPage, `${input.courseTitle || 'Course Readings'} · ${input.term || ''}`, 48, dh - 100, 12, false, '#69decf', rgb(0.41, 0.87, 0.81), dw - 96);

    let divY = dh - 184;
    const weekChildOutlines: OutlineEntrySpec[] = [];

    for (const ex of items) {
      const buf = sourceBuffers[ex.documentId];
      if (buf === undefined) continue;
      const srcDoc = await PDFDocument.load(new Uint8Array(buf), { updateMetadata: false, ignoreEncryption: true });
      const excerptStartIdx = outDoc.getPageCount();
      const copiedPages = await copyPagesClean(outDoc, srcDoc, srcDoc.getPageIndices());

      const footerLabel = `Week ${String(weekNum)} | Source: ${ex.sourceCitation || ex.readingTitle} | Orig: ${ex.originalPageRange || 'N/A'} | Permission: ${ex.usagePermission || 'Course Use Only'}`;
      for (const cp of copiedPages) {
        outDoc.addPage(cp);
        const { width: pw } = cp.getSize();
        cp.drawRectangle({ x: 18, y: 8, width: pw - 36, height: 16, color: rgb(0.96, 0.97, 0.99), opacity: 0.92 });
        footers.write(cp, footerLabel, {
          x: 24,
          maxWidth: pw - 48,
          y: 12,
          size: 7.5,
          font: regular,
          color: rgb(0.2, 0.27, 0.36),
        });
      }

      tocEntries.push({
        weekNumber: weekNum,
        weekTitle,
        readingTitle: ex.readingTitle,
        sourceCitation: ex.sourceCitation,
        originalPageRange: ex.originalPageRange,
        usagePermission: ex.usagePermission,
        packetStartPage1: excerptStartIdx + 1,
      });

      weekChildOutlines.push({
        title: `${ex.readingTitle} (${ex.originalPageRange || `p.${String(excerptStartIdx + 1)}`})`,
        targetPageIndex: excerptStartIdx,
      });

      if (divY > 72) {
        await drawTextSmart(
          divPage,
          `• ${ex.readingTitle} — ${ex.sourceCitation} (${ex.originalPageRange || '—'}) [${ex.usagePermission || 'Course Use'}]`,
          48,
          divY,
          10.5,
          false,
          '#0f172a',
          rgb(0.1, 0.14, 0.2),
          dw - 96,
        );
        divY -= 22;
      }
    }

    outlineTree.push({
      title: `Week ${String(weekNum)}: ${weekTitle}`,
      targetPageIndex: weekStartIdx,
      ...(weekChildOutlines.length > 0 ? { children: weekChildOutlines } : {}),
    });

    onProgress(15 + Math.round(((wi + 1) / sortedWeeks.length) * 70), 'assembling-weekly-packet');
  }

  // Render Page 0 Weekly Table of Contents
  tocPage.drawRectangle({ x: 0, y: tocH - 104, width: tocW, height: 104, color: rgb(0.07, 0.13, 0.24) });
  await drawTextSmart(tocPage, `${input.courseTitle || 'Weekly Reading Packet'} — Weekly Index`, 44, tocH - 48, 18, true, '#ffffff', rgb(1, 1, 1), tocW - 88);
  await drawTextSmart(tocPage, `${input.term || ''} · Lecturer: ${input.lecturerName || '—'}`, 44, tocH - 78, 11, false, '#69decf', rgb(0.41, 0.87, 0.81), tocW - 88);

  let ty = tocH - 134;
  let lastWeekShown = -1;
  for (const row of tocEntries) {
    if (ty < 64) break;
    if (row.weekNumber !== lastWeekShown) {
      lastWeekShown = row.weekNumber;
      await drawTextSmart(tocPage, `Week ${String(row.weekNumber)} — ${row.weekTitle}`, 44, ty, 12.5, true, '#00695f', rgb(0, 0.41, 0.37), tocW - 88);
      ty -= 20;
    }
    await drawTextSmart(
      tocPage,
      `p.${String(row.packetStartPage1)}  ${row.readingTitle} | ${row.sourceCitation} | Orig: ${row.originalPageRange || '—'} | ${row.usagePermission || 'Course Use'}`,
      54,
      ty,
      9.5,
      false,
      '#0f172a',
      rgb(0.1, 0.15, 0.22),
      tocW - 98,
    );
    ty -= 18;
  }

  attachRootOutlines(outDoc, outlineTree);
  const saved = await savePdfClean(outDoc);
  onProgress(100, 'done');

  return {
    weekCount: sortedWeeks.length,
    totalPages: outDoc.getPageCount(),
    outlineTree,
    artifacts: [
      {
        fileName: sanitizeFileName(input.outputFileName, '.pdf'),
        mimeType: 'application/pdf',
        byteLength: saved.byteLength,
        buffer: toIndependentBuffer(saved),
      },
    ],
  };
}

/* ============================================================================
 * Suggestion 14: Double-Blind Peer-Review Anonymization Audit & Sanitizer
 * ============================================================================ */

export interface PeerReviewFinding {
  readonly location: 'metadata' | 'xmp' | 'annotation-author' | 'annotation-body' | 'page-text';
  readonly pageNumber1?: number;
  readonly detail: string;
  readonly autoScrubbed: boolean;
}

export interface PeerReviewUnverifiedItem {
  readonly kind: 'scanned-page' | 'embedded-image' | 'manual-check';
  readonly pageNumber1?: number;
  readonly detailEn: string;
  readonly detailAr: string;
}

export interface PeerReviewAnonymizationReport {
  readonly findings: readonly PeerReviewFinding[];
  readonly unverifiedItems: readonly PeerReviewUnverifiedItem[];
  readonly autoScrubbedCount: number;
  readonly manualReviewRequiredCount: number;
  readonly markdownReport: string;
}

function decodePdfTextObj(obj: unknown): string {
  if (obj instanceof PDFString || obj instanceof PDFHexString || obj instanceof PDFName) return obj.decodeText().trim();
  return '';
}

/**
 * Suggestion 14: Audits PDF metadata, XMP streams, annotation author tags (`/T`), comment bodies,
 * and text layers for author identifiers prior to double-blind peer review, scrubs metadata & comment
 * authors cleanly, and explicitly reports all unverified elements requiring manual inspection.
 */
export async function auditAndAnonymizeForPeerReview(
  buffer: ArrayBuffer,
  authorIdentifiers: readonly string[],
  outputFileName: string,
): Promise<{
  readonly artifacts: readonly OutputArtifact[];
  readonly report: PeerReviewAnonymizationReport;
}> {
  const rawBytes = new Uint8Array(buffer);
  const doc = await PDFDocument.load(rawBytes, { updateMetadata: false, throwOnInvalidObject: false });
  const terms = authorIdentifiers.map((t) => t.trim()).filter((t) => t.length >= 2);
  const findings: PeerReviewFinding[] = [];
  const unverifiedItems: PeerReviewUnverifiedItem[] = [];

  // 1. Inspect & flag /Info metadata fields
  const metaChecks: readonly [string, string | undefined][] = [
    ['Author', doc.getAuthor()],
    ['Creator', doc.getCreator()],
    ['Producer', doc.getProducer()],
    ['Title', doc.getTitle()],
    ['Subject', doc.getSubject()],
  ];
  for (const [field, val] of metaChecks) {
    if (val !== undefined && val.trim().length > 0) {
      findings.push({
        location: 'metadata',
        detail: `/Info ${field}: "${val.trim()}"`,
        autoScrubbed: true,
      });
    }
  }
  if (doc.catalog.has(PDFName.of('Metadata'))) {
    findings.push({
      location: 'xmp',
      detail: 'Embedded XMP /Metadata XML stream detected in catalog.',
      autoScrubbed: true,
    });
  }

  // 2. Inspect & scrub annotation author (/T) and scan annotation bodies (/Contents)
  const pages = doc.getPages();
  for (let pIdx = 0; pIdx < pages.length; pIdx += 1) {
    const pg = pages[pIdx];
    if (pg === undefined) continue;
    const annots = pg.node.lookupMaybe(PDFName.of('Annots'), PDFArray);
    if (annots === undefined) continue;
    for (let ai = 0; ai < annots.size(); ai += 1) {
      const aDict = annots.lookupMaybe(ai, PDFDict);
      if (aDict === undefined) continue;
      const authorTag = decodePdfTextObj(aDict.get(PDFName.of('T')));
      if (authorTag.length > 0) {
        findings.push({
          location: 'annotation-author',
          pageNumber1: pIdx + 1,
          detail: `Comment author (/T) on p.${String(pIdx + 1)}: "${authorTag}"`,
          autoScrubbed: true,
        });
        aDict.set(PDFName.of('T'), PDFHexString.fromText('Anonymous'));
      }
      const commentBody = decodePdfTextObj(aDict.get(PDFName.of('Contents')));
      if (commentBody.length > 0) {
        for (const term of terms) {
          if (commentBody.toLowerCase().includes(term.toLowerCase())) {
            findings.push({
              location: 'annotation-body',
              pageNumber1: pIdx + 1,
              detail: `Author identifier "${term}" found inside comment text on p.${String(pIdx + 1)} (requires manual edit or flattening).`,
              autoScrubbed: false,
            });
          }
        }
      }
    }
  }

  // 3. Count embedded images (cannot be verified automatically for author logos/screenshots)
  let embeddedImageCount = 0;
  for (const [, obj] of doc.context.enumerateIndirectObjects()) {
    if (obj instanceof PDFRawStream && obj.dict.get(PDFName.of('Subtype')) === PDFName.of('Image')) {
      embeddedImageCount += 1;
    }
  }
  if (embeddedImageCount > 0) {
    unverifiedItems.push({
      kind: 'embedded-image',
      detailEn: `${String(embeddedImageCount)} embedded image(s)/figure(s) were not text-scanned — inspect figures visually for author names, institutional logos, or screenshots.`,
      detailAr: `${String(embeddedImageCount)} صورة/شكل مضمّن لم يُفحص نصياً — راجع الأشكال بصرياً للتأكد من خلوها من أسماء المؤلفين أو شعارات الجامعة.`,
    });
  }

  // 4. Scan page text layer via pdf.js for author identifiers and flag scanned pages with no text layer
  try {
    const jsDoc = await openLocalPdfJsDocument(rawBytes);
    try {
      for (let i = 0; i < jsDoc.numPages; i += 1) {
        const p = await jsDoc.getPage(i + 1);
        try {
          const tc = await p.getTextContent();
          const full = tc.items.map((it) => it.str ?? '').join(' ').trim();
          if (full.length === 0) {
            unverifiedItems.push({
              kind: 'scanned-page',
              pageNumber1: i + 1,
              detailEn: `Page ${String(i + 1)} has no selectable text layer (scanned image) — inspect manually for author names.`,
              detailAr: `صفحة ${String(i + 1)} بلا طبقة نص (مصوّرة) — تتطلب مراجعة يدوية للتأكد من خلوها من أسماء المؤلفين.`,
            });
          } else {
            for (const term of terms) {
              if (full.toLowerCase().includes(term.toLowerCase())) {
                findings.push({
                  location: 'page-text',
                  pageNumber1: i + 1,
                  detail: `Author identifier "${term}" found in body text on p.${String(i + 1)} (use Redact by Search to burn it out).`,
                  autoScrubbed: false,
                });
              }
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
    unverifiedItems.push({
      kind: 'manual-check',
      detailEn: 'Body text scan was skipped due to PDF text extraction limits — review pages manually.',
      detailAr: 'تعذر فحص نص المتن تلقائياً — يرجى مراجعة الصفحات يدوياً قبل التحكيم.',
    });
  }

  unverifiedItems.push({
    kind: 'manual-check',
    detailEn: 'Verify acknowledgments, grant numbers, GitHub/institutional URLs, and self-citations manually.',
    detailAr: 'تحقق يدوياً من فقرة الشكر، أرقام المنح البحثية، روابط GitHub المؤسسية، والاستشهادات الذاتية.',
  });

  // 5. Hard-purge /Info & XMP + MuPDF garbage=4,clean
  purgeAllMetadataObjectsFromDoc(doc);
  let cleanedBytes = await savePdfClean(doc);
  const mupdf = await loadMuPdfWasm();
  const muDoc = mupdf.PDFDocument.openDocument(cleanedBytes, 'application/pdf');
  try {
    muDoc.getTrailer().delete('Info');
    const root = muDoc.getTrailer().get('Root');
    if (root !== null && root.isDictionary()) root.delete('Metadata');
    cleanedBytes = new Uint8Array(muDoc.saveToBuffer('garbage=4,clean,compress').asUint8Array());
  } finally {
    muDoc.destroy();
  }

  const autoScrubbedCount = findings.filter((f) => f.autoScrubbed).length;
  const manualReviewRequiredCount = findings.filter((f) => !f.autoScrubbed).length + unverifiedItems.length;
  const mdLines = [
    `# Double-Blind Peer-Review Anonymization Audit`,
    `- Auto-scrubbed metadata/comment authors: **${String(autoScrubbedCount)}**`,
    `- Items requiring manual researcher verification: **${String(manualReviewRequiredCount)}**`,
    '',
    '## Detected Author / Identity Items',
    ...(findings.length > 0
      ? findings.map((f) => `- ${f.autoScrubbed ? '✓ [Scrubbed]' : '⚠ [Manual action needed]'} ${f.detail}`)
      : ['- ✓ No metadata or comment author identifiers detected.']),
    '',
    '## Unverified Elements (Manual Checklist)',
    ...unverifiedItems.map((u) => `- [ ] ${u.detailEn}`),
  ];
  const mdText = mdLines.join('\n');
  const reportBytes = new TextEncoder().encode(`\uFEFF${mdText}`);

  return {
    report: {
      findings,
      unverifiedItems,
      autoScrubbedCount,
      manualReviewRequiredCount,
      markdownReport: mdText,
    },
    artifacts: [
      {
        fileName: sanitizeFileName(outputFileName, '.pdf'),
        mimeType: 'application/pdf',
        byteLength: cleanedBytes.byteLength,
        buffer: toIndependentBuffer(cleanedBytes),
      },
      {
        fileName: sanitizeFileName(`${outputFileName.replace(/\.pdf$/i, '')}-peer-review-audit`, '.md'),
        mimeType: 'text/markdown',
        byteLength: reportBytes.byteLength,
        buffer: toIndependentBuffer(reportBytes),
      },
    ],
  };
}

/**
 * Suggestion 16: Runs the Figures & Tables Cross-Reference Audit directly on an uploaded PDF buffer.
 */
export async function runFiguresTablesAuditOnPdf(buffer: ArrayBuffer): Promise<FiguresTablesAuditReport> {
  const jsDoc = await openLocalPdfJsDocument(new Uint8Array(buffer));
  const pageTexts: string[] = [];
  try {
    for (let i = 0; i < jsDoc.numPages; i += 1) {
      const p = await jsDoc.getPage(i + 1);
      try {
        const tc = await p.getTextContent();
        const lines: string[] = [];
        let cur = '';
        for (const it of tc.items) {
          cur += `${it.str ?? ''} `;
          if (it.hasEOL === true) {
            lines.push(cur.trim());
            cur = '';
          }
        }
        if (cur.trim().length > 0) lines.push(cur.trim());
        pageTexts.push(lines.join('\n'));
      } finally {
        p.cleanup();
      }
    }
  } finally {
    await jsDoc.destroy();
  }
  return auditFiguresAndTablesCrossRefs(pageTexts);
}
