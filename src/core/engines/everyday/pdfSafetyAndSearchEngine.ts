import { PDFArray, PDFDict, PDFDocument, PDFHexString, PDFName, PDFString } from 'pdf-lib';
import { inspectPdfBuffer } from '../../inspection/pdfInspector';
import { openLocalPdfJsDocument } from '../../rendering/pdfjsLoader';
import { asDocumentId } from '../../types';
import { cleanArabicExtractedText, normalizeArabicKeyForMatch } from '../arabic/arabicTextCore';
import { DEFAULT_ARABIC_REPAIR_OPTIONS, runArabicRepairPipeline } from '../arabic/arabicRepairPipeline';
import { createRobustTextSource } from '../arabic/robustPageText';
import { reconstructLinesByCoordinates } from '../campus/arabicTextFixer';

/* ============================================================================
 * 1. Normal User #1: "Is this PDF safe to open?" Traffic-Light Inspector
 * ============================================================================ */

export interface InspectedLinkFinding {
  readonly pageNumber: number;
  readonly targetUri: string;
  readonly visibleText: string | null;
  readonly isSpoofedMismatch: boolean;
  readonly isSuspiciousScheme: boolean;
}

export interface PdfSafetyTrafficLightReport {
  readonly fileName: string;
  readonly verdict: 'green' | 'amber' | 'red';
  readonly verdictLabelEn: string;
  readonly verdictLabelAr: string;
  readonly links: readonly InspectedLinkFinding[];
  readonly spoofedLinkCount: number;
  readonly hasScriptsOrAutoActions: boolean;
  readonly scriptDetails: readonly string[];
  readonly attachmentNames: readonly string[];
  readonly reasonsEn: readonly string[];
  readonly reasonsAr: readonly string[];
}

function extractDomainHost(rawUrl: string): string | null {
  try {
    const u = new URL(rawUrl.trim());
    return u.hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return null;
  }
}

export async function inspectPdfSafetyTrafficLight(
  pdfBuffer: ArrayBuffer,
  fileName: string,
): Promise<PdfSafetyTrafficLightReport> {
  const baseReport = await inspectPdfBuffer(asDocumentId('safety-check'), fileName, pdfBuffer);
  const links: InspectedLinkFinding[] = [];

  try {
    const doc = await PDFDocument.load(new Uint8Array(pdfBuffer), {
      ignoreEncryption: true,
      updateMetadata: false,
      throwOnInvalidObject: false,
    });
    const pages = doc.getPages();
    for (let pi = 0; pi < pages.length; pi += 1) {
      const page = pages[pi];
      if (page === undefined) continue;
      const annotsRaw = page.node.get(PDFName.of('Annots'));
      const annots = annotsRaw !== undefined ? doc.context.lookup(annotsRaw) : undefined;
      if (!(annots instanceof PDFArray)) continue;

      for (let ai = 0; ai < annots.size(); ai += 1) {
        const aRef = annots.get(ai);
        const ad = doc.context.lookup(aRef);
        if (!(ad instanceof PDFDict)) continue;

        const actionRaw = ad.get(PDFName.of('A'));
        const action = actionRaw !== undefined ? doc.context.lookup(actionRaw) : undefined;
        if (!(action instanceof PDFDict)) continue;
        const uriObj = action.get(PDFName.of('URI'));
        if (!(uriObj instanceof PDFString || uriObj instanceof PDFHexString)) continue;
        const targetUri = uriObj
          .decodeText()
          // eslint-disable-next-line no-control-regex -- strips control characters hidden in link targets
          .replace(/[\u0000-\u001F\u007F]/g, '')
          .trim();
        if (targetUri.length === 0) continue;

        const contentsObj = ad.get(PDFName.of('Contents'));
        const visibleText =
          contentsObj instanceof PDFString || contentsObj instanceof PDFHexString
            ? contentsObj.decodeText().trim()
            : null;

        const targetHost = extractDomainHost(targetUri);
        const visibleHost =
          visibleText !== null && /https?:\/\/|www\./i.test(visibleText)
            ? extractDomainHost(
                /^https?:\/\//i.test(visibleText) ? visibleText : `https://${visibleText}`,
              )
            : null;
        const isSpoofedMismatch =
          visibleHost !== null && targetHost !== null && visibleHost !== targetHost;
        const isSuspiciousScheme = /^(?:javascript|data|file|vbscript):/i.test(targetUri);

        links.push({
          pageNumber: pi + 1,
          targetUri,
          visibleText,
          isSpoofedMismatch,
          isSuspiciousScheme,
        });
      }
    }
  } catch {
    // Keep base inspection findings
  }

  const spoofedLinkCount = links.filter((l) => l.isSpoofedMismatch).length;
  const suspiciousSchemeCount = links.filter((l) => l.isSuspiciousScheme).length;
  const hasScriptsOrAutoActions = baseReport.hasEmbeddedScripts;
  const attachmentNames = baseReport.attachmentNames ?? [];

  const reasonsEn: string[] = [];
  const reasonsAr: string[] = [];

  if (hasScriptsOrAutoActions) {
    reasonsEn.push(
      `Embedded scripts or auto-run actions found (${baseReport.detectedScriptTokens.join(', ')}).`,
    );
    reasonsAr.push(
      `تم رصد أكواد مدمجة أو إجراءات تلقائية (${baseReport.detectedScriptTokens.join('، ')}).`,
    );
  }
  if (spoofedLinkCount > 0) {
    reasonsEn.push(
      `${String(spoofedLinkCount)} link(s) display a different website address than where they actually point.`,
    );
    reasonsAr.push(`${String(spoofedLinkCount)} رابط يعرض عنوان موقع مختلفاً عن الوجهة الحقيقية.`);
  }
  if (suspiciousSchemeCount > 0) {
    reasonsEn.push(
      `${String(suspiciousSchemeCount)} link(s) use a dangerous URI scheme (javascript:/file:/data:).`,
    );
    reasonsAr.push(
      `${String(suspiciousSchemeCount)} رابط يستخدم بروتوكولاً خطراً (javascript:/file:/data:).`,
    );
  }
  if (attachmentNames.length > 0) {
    reasonsEn.push(
      `${String(attachmentNames.length)} embedded file attachment(s): ${attachmentNames.slice(0, 5).join(', ')}.`,
    );
    reasonsAr.push(
      `${String(attachmentNames.length)} ملف مرفق مضمّن: ${attachmentNames.slice(0, 5).join('، ')}.`,
    );
  }
  if (links.length > 0 && spoofedLinkCount === 0 && suspiciousSchemeCount === 0) {
    reasonsEn.push(
      `Contains ${String(links.length)} external link(s) — verify addresses before clicking.`,
    );
    reasonsAr.push(`يحتوي على ${String(links.length)} رابط خارجي — راجع العناوين قبل النقر.`);
  }

  const verdict: 'green' | 'amber' | 'red' =
    hasScriptsOrAutoActions || spoofedLinkCount > 0 || suspiciousSchemeCount > 0
      ? 'red'
      : attachmentNames.length > 0 || links.length > 0
        ? 'amber'
        : 'green';

  const verdictLabelEn =
    verdict === 'red'
      ? 'High Risk — Do Not Trust Blindly (Sanitize First)'
      : verdict === 'amber'
        ? 'Caution — Review Links or Attachments Before Clicking'
        : 'Safe to Open — No Scripts, Spoofed Links, or Attachments Found';
  const verdictLabelAr =
    verdict === 'red'
      ? 'خطر مرتفع — لا تثق به مباشرة (عقّمه أولاً)'
      : verdict === 'amber'
        ? 'تنبيه — راجع الروابط أو المرفقات قبل النقر'
        : 'آمن للفتح — لا توجد أكواد مخفية أو روابط مضللة أو مرفقات';

  return {
    fileName,
    verdict,
    verdictLabelEn,
    verdictLabelAr,
    links,
    spoofedLinkCount,
    hasScriptsOrAutoActions,
    scriptDetails: baseReport.confirmedScriptObjects ?? baseReport.detectedScriptTokens,
    attachmentNames,
    reasonsEn,
    reasonsAr,
  };
}

/* ============================================================================
 * 2. Normal User #2: Multi-PDF Arabic-Aware Search
 * ============================================================================ */

export interface MultiPdfSearchHit {
  readonly fileName: string;
  readonly pageNumber: number;
  readonly matchCount: number;
  readonly snippet: string;
}

export function normalizeArabicQueryMultiSearch(raw: string): string {
  return normalizeArabicKeyForMatch(raw)
    .replace(/ة/g, 'ه')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

export function searchNormalizedPagesInMemory(
  docs: readonly { readonly fileName: string; readonly pageTexts: readonly string[] }[],
  query: string,
): readonly MultiPdfSearchHit[] {
  const normQ = normalizeArabicQueryMultiSearch(query);
  if (normQ.length === 0) return [];
  const compactQ = normQ.replace(/\s+/g, '');
  const queryWords = normQ.split(' ').filter((w) => w.length > 0);
  const hits: MultiPdfSearchHit[] = [];

  for (const doc of docs) {
    for (let pi = 0; pi < doc.pageTexts.length; pi += 1) {
      const cleaned = cleanArabicExtractedText(doc.pageTexts[pi] ?? '', {
        autoFixOrder: true,
        preserveLineBreaks: false,
      });
      const normText = normalizeArabicQueryMultiSearch(cleaned);
      if (normText.length === 0) continue;

      let count = 0;
      let idx = normText.indexOf(normQ);
      let firstIdx = idx;
      while (idx !== -1) {
        count += 1;
        idx = normText.indexOf(normQ, idx + Math.max(1, normQ.length));
      }

      if (count === 0 && compactQ.length >= 2) {
        const compactText = normText.replace(/\s+/g, '');
        if (compactText.includes(compactQ)) {
          count = 1;
          firstIdx = 0;
        }
      }

      // Several words that are not next to each other: match the page when every word is on it.
      if (count === 0 && queryWords.length > 1) {
        const positions = queryWords.map((w) => normText.indexOf(w));
        if (positions.every((pos) => pos !== -1)) {
          count = 1;
          firstIdx = Math.min(...positions);
        }
      }

      if (count > 0) {
        const ratio = normText.length > 0 && firstIdx >= 0 ? firstIdx / normText.length : 0;
        const mappedPos = Math.round(ratio * cleaned.length);
        const start = Math.max(0, mappedPos - 36);
        const snippet = cleaned.slice(start, start + 128).trim();
        hits.push({
          fileName: doc.fileName,
          pageNumber: pi + 1,
          matchCount: count,
          snippet,
        });
      }
    }
  }
  return hits;
}

export async function searchAcrossMultiplePdfsArabicAware(
  files: readonly { readonly fileName: string; readonly buffer: ArrayBuffer }[],
  query: string,
): Promise<readonly MultiPdfSearchHit[]> {
  const loadedDocs: { readonly fileName: string; readonly pageTexts: readonly string[] }[] = [];
  for (const f of files) {
    const bytes = new Uint8Array(f.buffer);
    const doc = await openLocalPdfJsDocument(bytes);
    // Pages are read as rebuilt lines, with the same Arabic repair and MuPDF fallback as the
    // Fix Arabic Text tool; joining raw pdf.js pieces split Arabic words into single letters.
    const textSource = createRobustTextSource(bytes);
    const pageTexts: string[] = [];
    try {
      for (let i = 1; i <= doc.numPages; i += 1) {
        const p = await doc.getPage(i);
        try {
          const tc = await p.getTextContent();
          const { items } = await textSource.pageItems(i - 1, tc.items);
          const lines = reconstructLinesByCoordinates(items);
          pageTexts.push(runArabicRepairPipeline(lines, { ...DEFAULT_ARABIC_REPAIR_OPTIONS, directionMode: 'auto' }).repairedText);
        } finally {
          p.cleanup();
        }
      }
    } finally {
      textSource.close();
      await doc.destroy();
    }
    loadedDocs.push({ fileName: f.fileName, pageTexts });
  }
  return searchNormalizedPagesInMemory(loadedDocs, query);
}
