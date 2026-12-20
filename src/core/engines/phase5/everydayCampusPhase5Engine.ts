import fontkit from '@pdf-lib/fontkit';
import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFHexString,
  PDFName,
  PDFString,
  PageSizes,
  StandardFonts,
  rgb,
  type PDFFont,
} from 'pdf-lib';
import { inspectPdfBuffer } from '../../inspection/pdfInspector';
import { openLocalPdfJsDocument } from '../../rendering/pdfjsLoader';
import { asDocumentId, type OutputArtifact } from '../../types';
import { drawBiDiText, measureBiDiTextWidth } from '../../utils/bidiPdfDraw';
import { resolveDefaultArabicFontBytes } from '../../utils/localArabicFontLoader';
import {
  containsArabicScript,
  getLocalIsoDate,
  neutralizeCsvFormula,
  prepareArabicPdfText,
  sanitizeFileName,
  sanitizeForWinAnsi,
} from '../../utils/securityUtils';
import { cleanArabicExtractedText, normalizeArabicKeyForMatch } from '../arabic/arabicTextCore';
import { purgeAllMetadataObjectsFromDoc } from '../structural/structuralEngine';

function toIndependentBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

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
        // eslint-disable-next-line no-control-regex -- strips control characters hidden in link targets
        const targetUri = uriObj.decodeText().replace(/[\u0000-\u001F\u007F]/g, '').trim();
        if (targetUri.length === 0) continue;

        const contentsObj = ad.get(PDFName.of('Contents'));
        const visibleText =
          contentsObj instanceof PDFString || contentsObj instanceof PDFHexString
            ? contentsObj.decodeText().trim()
            : null;

        const targetHost = extractDomainHost(targetUri);
        const visibleHost =
          visibleText !== null && /https?:\/\/|www\./i.test(visibleText)
            ? extractDomainHost(/^https?:\/\//i.test(visibleText) ? visibleText : `https://${visibleText}`)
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
    reasonsEn.push(`Embedded scripts or auto-run actions found (${baseReport.detectedScriptTokens.join(', ')}).`);
    reasonsAr.push(`تم رصد أكواد مدمجة أو إجراءات تلقائية (${baseReport.detectedScriptTokens.join('، ')}).`);
  }
  if (spoofedLinkCount > 0) {
    reasonsEn.push(`${String(spoofedLinkCount)} link(s) display a different website address than where they actually point.`);
    reasonsAr.push(`${String(spoofedLinkCount)} رابط يعرض عنوان موقع مختلفاً عن الوجهة الحقيقية.`);
  }
  if (suspiciousSchemeCount > 0) {
    reasonsEn.push(`${String(suspiciousSchemeCount)} link(s) use a dangerous URI scheme (javascript:/file:/data:).`);
    reasonsAr.push(`${String(suspiciousSchemeCount)} رابط يستخدم بروتوكولاً خطراً (javascript:/file:/data:).`);
  }
  if (attachmentNames.length > 0) {
    reasonsEn.push(`${String(attachmentNames.length)} embedded file attachment(s): ${attachmentNames.slice(0, 5).join(', ')}.`);
    reasonsAr.push(`${String(attachmentNames.length)} ملف مرفق مضمّن: ${attachmentNames.slice(0, 5).join('، ')}.`);
  }
  if (links.length > 0 && spoofedLinkCount === 0 && suspiciousSchemeCount === 0) {
    reasonsEn.push(`Contains ${String(links.length)} external link(s) — verify addresses before clicking.`);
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
      const cleaned = cleanArabicExtractedText(doc.pageTexts[pi] ?? '', { autoFixOrder: true, preserveLineBreaks: false });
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
    const doc = await openLocalPdfJsDocument(new Uint8Array(f.buffer));
    const pageTexts: string[] = [];
    try {
      for (let i = 1; i <= doc.numPages; i += 1) {
        const p = await doc.getPage(i);
        try {
          const tc = await p.getTextContent();
          pageTexts.push(tc.items.map((it) => it.str ?? '').join(' '));
        } finally {
          p.cleanup();
        }
      }
    } finally {
      await doc.destroy();
    }
    loadedDocs.push({ fileName: f.fileName, pageTexts });
  }
  return searchNormalizedPagesInMemory(loadedDocs, query);
}

/* ============================================================================
 * 3. Student #1: Exam Timetable -> .ics Calendar Exporter (24h Reminder)
 * ============================================================================ */

export interface ExamScheduleEvent {
  readonly course: string;
  readonly dateIso: string;
  readonly startTime24: string;
  readonly durationMinutes: number;
  readonly location: string;
}

function normalizeArabicDigits(s: string): string {
  return s.replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660));
}

export function parseExamTimetableRows(rawText: string): readonly ExamScheduleEvent[] {
  const cleaned = normalizeArabicDigits(cleanArabicExtractedText(rawText, { autoFixOrder: true, preserveLineBreaks: true }));
  const events: ExamScheduleEvent[] = [];

  for (const rawLine of cleaned.split('\n')) {
    const line = rawLine.trim();
    if (line.length < 8) continue;

    const isoMatch = /(\d{4})[/-](\d{1,2})[/-](\d{1,2})/.exec(line);
    const dmyMatch = /(\d{1,2})[/-](\d{1,2})[/-](\d{4})/.exec(line);
    let yearNum = 0;
    let monthNum = 0;
    let dayNum = 0;
    if (isoMatch !== null) {
      yearNum = Number(isoMatch[1]);
      monthNum = Number(isoMatch[2]);
      dayNum = Number(isoMatch[3]);
    } else if (dmyMatch !== null) {
      yearNum = Number(dmyMatch[3]);
      monthNum = Number(dmyMatch[2]);
      dayNum = Number(dmyMatch[1]);
    } else {
      continue;
    }
    if (yearNum < 2000 || yearNum > 2100 || monthNum < 1 || monthNum > 12 || dayNum < 1 || dayNum > 31) {
      continue;
    }
    const dateIso = `${String(yearNum)}-${String(monthNum).padStart(2, '0')}-${String(dayNum).padStart(2, '0')}`;

    const timeMatch = /(\d{1,2}):(\d{2})/.exec(line);
    const rawH = timeMatch !== null ? Math.min(23, Math.max(0, Number(timeMatch[1]))) : 9;
    const rawM = timeMatch !== null ? Math.min(59, Math.max(0, Number(timeMatch[2]))) : 0;
    const startTime24 = `${String(rawH).padStart(2, '0')}:${String(rawM).padStart(2, '0')}`;

    const courseMatch = /[A-Z]{2,5}\s?\d{3,4}/.exec(line);
    const hallMatch = /(?:Hall|Room|قاعة|مبنى)\s*[:#-]?\s*([A-Za-z0-9\u0621-\u064A-]+)/i.exec(line);
    const strippedCourse = line
      .replace(/\d{4}[/-]\d{1,2}[/-]\d{1,2}/g, '')
      .replace(/\d{1,2}[/-]\d{1,2}[/-]\d{4}/g, '')
      .replace(/\d{1,2}:\d{2}/g, '')
      .replace(/[|,]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();

    events.push({
      course: courseMatch !== null ? `${courseMatch[0]} — ${strippedCourse.slice(0, 48)}` : strippedCourse.slice(0, 60) || 'Exam',
      dateIso,
      startTime24,
      durationMinutes: 120,
      location: hallMatch?.[0] ?? '',
    });
  }

  return events;
}

function escapeIcsText(raw: string): string {
  return raw.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\n/g, '\\n');
}

export function buildExamTimetableIcsArtifact(
  events: readonly ExamScheduleEvent[],
  baseFileName = 'exam-timetable',
): OutputArtifact {
  const lines: string[] = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//PDF Station//Exam Timetable//EN',
    'CALSCALE:GREGORIAN',
  ];

  const stampNow = `${getLocalIsoDate().replace(/-/g, '')}T000000Z`;
  events.forEach((ev, idx) => {
    const [yStr, mStr, dStr] = ev.dateIso.split('-');
    const [hhRaw, mmRaw] = ev.startTime24.split(':');
    const startDt = new Date(
      Date.UTC(Number(yStr ?? '2026'), Math.max(0, Number(mStr ?? '1') - 1), Number(dStr ?? '1'), Number(hhRaw ?? '9'), Number(mmRaw ?? '0'), 0),
    );
    const endDt = new Date(startDt.getTime() + Math.max(30, ev.durationMinutes) * 60_000);
    const fmtIcsDt = (dt: Date): string =>
      `${String(dt.getUTCFullYear())}${String(dt.getUTCMonth() + 1).padStart(2, '0')}${String(dt.getUTCDate()).padStart(2, '0')}T${String(dt.getUTCHours()).padStart(2, '0')}${String(dt.getUTCMinutes()).padStart(2, '0')}00`;

    const startFormatted = fmtIcsDt(startDt);
    const endFormatted = fmtIcsDt(endDt);

    lines.push(
      'BEGIN:VEVENT',
      `UID:pdfstation-exam-${startFormatted}-${String(idx + 1)}@local`,
      `DTSTAMP:${stampNow}`,
      `DTSTART:${startFormatted}`,
      `DTEND:${endFormatted}`,
      `SUMMARY:${escapeIcsText(ev.course)}`,
      ...(ev.location.length > 0 ? [`LOCATION:${escapeIcsText(ev.location)}`] : []),
      'BEGIN:VALARM',
      'ACTION:DISPLAY',
      `DESCRIPTION:Reminder: ${escapeIcsText(ev.course)} tomorrow`,
      'TRIGGER:-P1D',
      'END:VALARM',
      'END:VEVENT',
    );
  });

  lines.push('END:VCALENDAR');
  const encoded = new TextEncoder().encode(`${lines.join('\r\n')}\r\n`);
  return {
    fileName: sanitizeFileName(baseFileName, '.ics'),
    mimeType: 'text/calendar',
    byteLength: encoded.byteLength,
    buffer: toIndependentBuffer(encoded),
  };
}

/* ============================================================================
 * 4. Student #2: Rubric Checklist from Teacher's PDF + Submission Receipt Export
 * ============================================================================ */

export interface RubricChecklistItem {
  readonly id: string;
  readonly criterion: string;
  readonly weightLabel: string | null;
  readonly checked: boolean;
}

export function extractRubricChecklistFromText(rawRubricText: string): readonly RubricChecklistItem[] {
  const cleaned = cleanArabicExtractedText(rawRubricText, { autoFixOrder: true, preserveLineBreaks: true });
  const items: RubricChecklistItem[] = [];
  const rawLines = cleaned.split('\n').map((l) => l.trim()).filter((l) => l.length >= 6);

  for (let i = 0; i < rawLines.length; i += 1) {
    const line = rawLines[i];
    if (line === undefined) continue;
    if (/^(?:rubric|criteria|معايير|جدول التقييم)$/i.test(line)) continue;
    const weightMatch = /(\d+\s*(?:%|pts|points|marks|درجة|درجات|نقطة|نقاط))/i.exec(line);
    items.push({
      id: `rub-${String(items.length + 1)}`,
      criterion: line.replace(/^[-*•\d.)]+\s*/, '').slice(0, 140),
      weightLabel: weightMatch?.[1] ?? null,
      checked: false,
    });
    if (items.length >= 30) break;
  }
  return items;
}

export function exportTickedRubricChecklistReceipt(
  items: readonly RubricChecklistItem[],
  submissionTitle: string,
  submissionSha256?: string,
): OutputArtifact {
  const done = items.filter((it) => it.checked).length;
  const lines = [
    `# Pre-Submission Rubric Checklist — ${submissionTitle || 'Assignment'}`,
    `- Date: ${getLocalIsoDate()}`,
    `- Completed: **${String(done)} / ${String(items.length)}**`,
    ...(submissionSha256 !== undefined && submissionSha256.length > 0 ? [`- Submission SHA-256: \`${submissionSha256}\``] : []),
    '',
    ...items.map((it) => `- [${it.checked ? 'x' : ' '}] ${it.criterion}${it.weightLabel !== null ? ` (${it.weightLabel})` : ''}`),
  ];
  const encoded = new TextEncoder().encode(`\uFEFF${lines.join('\n')}\n`);
  return {
    fileName: sanitizeFileName(`${submissionTitle || 'rubric'}-checklist-receipt`, '.md'),
    mimeType: 'text/markdown',
    byteLength: encoded.byteLength,
    buffer: toIndependentBuffer(encoded),
  };
}

/* ============================================================================
 * 5. Teacher #1: Arabic Handwriting Practice Sheets (4 Contextual Forms + Guide Lines)
 * ============================================================================ */

export interface ArabicLetterFourForms {
  readonly base: string;
  readonly isolated: string;
  readonly initial: string;
  readonly medial: string;
  readonly final: string;
}

const NON_LEFT_JOINERS = new Set(['ا', 'أ', 'إ', 'آ', 'د', 'ذ', 'ر', 'ز', 'و', 'ؤ', 'ة', 'ى']);

export function buildArabicLetterFourForms(letter: string): ArabicLetterFourForms {
  const ch = letter.trim().slice(0, 1);
  if (ch.length === 0) {
    return { base: '', isolated: '', initial: '', medial: '', final: '' };
  }
  const tatweel = '\u0640';
  const nonLeft = NON_LEFT_JOINERS.has(ch);
  return {
    base: ch,
    isolated: ch,
    initial: nonLeft ? ch : `${ch}${tatweel}`,
    medial: nonLeft ? `${tatweel}${ch}` : `${tatweel}${ch}${tatweel}`,
    final: `${tatweel}${ch}`,
  };
}

export async function generateArabicHandwritingSheetPdf(options: {
  readonly wordsOrLetters: readonly string[];
  readonly scriptStyle: 'naskh' | 'ruqah';
  readonly title?: string;
  readonly arabicFontBytes?: ArrayBuffer;
}): Promise<OutputArtifact> {
  const doc = await PDFDocument.create();
  const resolvedFont = await resolveDefaultArabicFontBytes(options.arabicFontBytes);
  let font: PDFFont;
  let hasUnicode = false;
  if (resolvedFont !== null && resolvedFont.byteLength > 0) {
    doc.registerFontkit(fontkit);
    font = await doc.embedFont(new Uint8Array(resolvedFont), {
      subset: false,
      features: { liga: true, rlig: true, calt: true, mark: true, mkmk: true },
    });
    hasUnicode = true;
  } else {
    font = await doc.embedFont(StandardFonts.Helvetica);
  }

  const items = options.wordsOrLetters.map((s) => s.trim()).filter((s) => s.length > 0);
  const targets = items.length > 0 ? items : ['ب', 'ت', 'س', 'ع', 'م', 'مدرسة'];
  const page = doc.addPage(PageSizes.A4);
  const { width, height } = page.getSize();
  const margin = 42;
  const headerText = options.title?.trim() || (options.scriptStyle === 'ruqah' ? 'ورقة تدريب الخط العربي — الرقعة' : 'ورقة تدريب الخط العربي — النسخ');

  if (hasUnicode) {
    const safeTitle = prepareArabicPdfText(headerText);
    const tw = measureBiDiTextWidth(safeTitle, font, 16, 'rtl');
    drawBiDiText(page, safeTitle, {
      x: Math.max(margin, width - margin - tw),
      y: height - 48,
      size: 16,
      font,
      color: rgb(0.1, 0.14, 0.35),
      baseDir: 'rtl',
    });
  } else {
    page.drawText(sanitizeForWinAnsi(headerText) || 'Arabic Handwriting Practice Sheet', {
      x: margin,
      y: height - 48,
      size: 15,
      font,
      color: rgb(0.1, 0.14, 0.35),
    });
  }

  let cursorY = height - 92;
  const rowHeight = 82;

  for (const item of targets.slice(0, 8)) {
    if (cursorY < 76) break;
    page.drawLine({ start: { x: margin, y: cursorY + 24 }, end: { x: width - margin, y: cursorY + 24 }, thickness: 0.5, color: rgb(0.75, 0.82, 0.92), dashArray: [3, 3] });
    page.drawLine({ start: { x: margin, y: cursorY }, end: { x: width - margin, y: cursorY }, thickness: 0.9, color: rgb(0.42, 0.52, 0.68) });
    page.drawLine({ start: { x: margin, y: cursorY - 14 }, end: { x: width - margin, y: cursorY - 14 }, thickness: 0.5, color: rgb(0.82, 0.86, 0.92), dashArray: [2, 3] });

    const isSingleArabic = Array.from(item).length === 1 && containsArabicScript(item);
    const forms = isSingleArabic ? buildArabicLetterFourForms(item) : null;
    const sampleColumns = forms !== null
      ? [forms.isolated, forms.initial, forms.medial, forms.final, forms.isolated, forms.final]
      : [item, item, item, item];

    const colSpan = (width - margin * 2) / sampleColumns.length;
    sampleColumns.forEach((txt, cIdx) => {
      const colRightX = width - margin - cIdx * colSpan;
      const isModel = cIdx === 0;
      const traceColor = isModel ? rgb(0.12, 0.14, 0.22) : rgb(0.72, 0.76, 0.82);
      const drawTxt = hasUnicode ? prepareArabicPdfText(txt) : sanitizeForWinAnsi(txt);
      if (drawTxt.length > 0) {
        const wTxt = measureBiDiTextWidth(drawTxt, font, 22, 'rtl');
        drawBiDiText(page, drawTxt, {
          x: Math.max(margin, colRightX - wTxt - 8),
          y: cursorY + 4,
          size: 22,
          font,
          color: traceColor,
          baseDir: 'rtl',
        });
      }
    });

    cursorY -= rowHeight;
  }

  const saved = await doc.save({ useObjectStreams: true });
  return {
    fileName: sanitizeFileName(`arabic-handwriting-${options.scriptStyle}`, '.pdf'),
    mimeType: 'application/pdf',
    byteLength: saved.byteLength,
    buffer: toIndependentBuffer(saved),
  };
}

/* ============================================================================
 * 6. Teacher #2: Arabic Passage Reading-Level Meter
 * ============================================================================ */

export interface ArabicReadabilityReport {
  readonly wordCount: number;
  readonly sentenceCount: number;
  readonly avgSentenceLengthWords: number;
  readonly avgWordLengthChars: number;
  readonly longOrRareWordRatioPct: number;
  readonly level: 'easy' | 'medium' | 'hard';
  readonly levelLabelAr: string;
  readonly levelLabelEn: string;
  readonly recommendedGradeAr: string;
  readonly recommendedGradeEn: string;
}

const COMMON_ARABIC_CORE = new Set([
  'في', 'من', 'على', 'الى', 'إلى', 'عن', 'ان', 'أن', 'كان', 'كانت', 'هذا', 'هذه', 'التي', 'الذي',
  'مع', 'ما', 'لا', 'هو', 'هي', 'كل', 'بعد', 'قبل', 'بين', 'عند', 'ثم', 'أو', 'او', 'قد', 'لم',
  'لن', 'حتى', 'منذ', 'حيث', 'كما', 'لكن', 'ذلك', 'تلك', 'هنا', 'هناك', 'اليوم', 'المدرسة', 'الطالب',
]);

export function analyzeArabicPassageReadability(rawPassage: string): ArabicReadabilityReport {
  const cleaned = cleanArabicExtractedText(rawPassage, { autoFixOrder: true, preserveLineBreaks: true });
  const sentences = cleaned
    .split(/[.؟!\n]+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
  const words = cleaned
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
    .split(/\s+/)
    .map((w) => w.replace(/[^\u0621-\u064AA-Za-z]/g, ''))
    .filter((w) => w.length > 0);

  const wordCount = words.length;
  const sentenceCount = Math.max(1, sentences.length);
  const avgSentenceLengthWords = Number((wordCount / sentenceCount).toFixed(1));
  const totalChars = words.reduce((acc, w) => acc + Array.from(w).length, 0);
  const avgWordLengthChars = wordCount > 0 ? Number((totalChars / wordCount).toFixed(2)) : 0;

  const longOrRare = words.filter((w) => {
    const norm = w.replace(/[أإآ]/g, 'ا').replace(/ى/g, 'ي');
    return Array.from(norm).length >= 7 && !COMMON_ARABIC_CORE.has(norm);
  }).length;
  const longOrRareWordRatioPct = wordCount > 0 ? Math.round((longOrRare / wordCount) * 100) : 0;

  const score = avgSentenceLengthWords * 0.45 + avgWordLengthChars * 2.2 + longOrRareWordRatioPct * 0.25;
  const level: 'easy' | 'medium' | 'hard' = score < 16 ? 'easy' : score < 24 ? 'medium' : 'hard';

  return {
    wordCount,
    sentenceCount,
    avgSentenceLengthWords,
    avgWordLengthChars,
    longOrRareWordRatioPct,
    level,
    levelLabelAr: level === 'easy' ? 'سهل' : level === 'medium' ? 'متوسط' : 'متقدم / صعب',
    levelLabelEn: level === 'easy' ? 'Easy' : level === 'medium' ? 'Medium' : 'Hard / Advanced',
    recommendedGradeAr: level === 'easy' ? 'الصفوف 1–4' : level === 'medium' ? 'الصفوف 5–9' : 'الصفوف 10–12 والجامعة',
    recommendedGradeEn: level === 'easy' ? 'Grades 1–4' : level === 'medium' ? 'Grades 5–9' : 'Grades 10–12 & University',
  };
}

/* ============================================================================
 * 7. University Lecturer #1: Double-Blind Manuscript Preparation
 * ============================================================================ */

export interface DoubleBlindPrepResult {
  readonly sanitizedPdf: OutputArtifact;
  readonly checklistReport: OutputArtifact;
  readonly removedCommentsCount: number;
  readonly flaggedSelfCitations: readonly string[];
  readonly flaggedIdentityMatches: readonly string[];
}

const SELF_CITATION_RX =
  /(?:\b(?:our\s+(?:previous|earlier|prior)\s+(?:work|study|paper)|we\s+(?:previously|earlier)\s+(?:showed|proposed|demonstrated))\b|كما\s+(?:أشرنا|بيّنّا|أوضحنا)\s+سابقاً|في\s+(?:دراستنا|بحثنا)\s+السابق)/gi;

export async function prepareDoubleBlindManuscriptPdf(
  sourceBuffer: ArrayBuffer,
  options: {
    readonly authorNames: readonly string[];
    readonly affiliations: readonly string[];
    readonly outputBaseName: string;
    readonly extractedPageTexts?: readonly string[];
    readonly extractedPageNumbers?: readonly number[];
  },
): Promise<DoubleBlindPrepResult> {
  const doc = await PDFDocument.load(new Uint8Array(sourceBuffer), {
    ignoreEncryption: true,
    updateMetadata: false,
    throwOnInvalidObject: false,
  });

  purgeAllMetadataObjectsFromDoc(doc);

  let removedCommentsCount = 0;
  const commentSubtypes = new Set([
    'Text',
    'FreeText',
    'Popup',
    'Highlight',
    'Underline',
    'Squiggly',
    'StrikeOut',
    'Caret',
    'Ink',
    'Stamp',
  ]);
  for (const page of doc.getPages()) {
    const annotsRaw = page.node.get(PDFName.of('Annots'));
    const annots = annotsRaw !== undefined ? doc.context.lookup(annotsRaw) : undefined;
    if (!(annots instanceof PDFArray)) continue;
    const kept = [];
    for (let i = 0; i < annots.size(); i += 1) {
      const ref = annots.get(i);
      const ad = doc.context.lookup(ref);
      const st = ad instanceof PDFDict ? ad.get(PDFName.of('Subtype')) : undefined;
      const stName = st instanceof PDFName ? st.decodeText() : '';
      if (commentSubtypes.has(stName)) {
        removedCommentsCount += 1;
      } else {
        if (ad instanceof PDFDict) {
          ad.delete(PDFName.of('T'));
          ad.delete(PDFName.of('Popup'));
        }
        kept.push(ref);
      }
    }
    page.node.set(PDFName.of('Annots'), doc.context.obj(kept));
  }

  const pageTexts = options.extractedPageTexts ?? [];
  const pageNums = options.extractedPageNumbers;
  const flaggedSelfCitations: string[] = [];
  const flaggedIdentityMatches: string[] = [];
  const idTerms = [...options.authorNames, ...options.affiliations, 'Acknowledgements', 'Acknowledgments', 'الشكر والتقدير']
    .map((s) => s.trim())
    .filter((s) => s.length >= 3);

  pageTexts.forEach((rawTxt, pIdx) => {
    const displayPageNum = pageNums?.[pIdx] ?? pIdx + 1;
    const cleaned = cleanArabicExtractedText(rawTxt, { autoFixOrder: true, preserveLineBreaks: true });
    for (const line of cleaned.split('\n')) {
      SELF_CITATION_RX.lastIndex = 0;
      if (SELF_CITATION_RX.test(line)) {
        flaggedSelfCitations.push(`Page ${String(displayPageNum)}: ${line.slice(0, 110)}`);
      }
      for (const term of idTerms) {
        if (normalizeArabicKeyForMatch(line).toLowerCase().includes(normalizeArabicKeyForMatch(term).toLowerCase())) {
          flaggedIdentityMatches.push(`Page ${String(displayPageNum)} [${term}]: ${line.slice(0, 95)}`);
        }
      }
    }
  });

  const saved = await doc.save({ useObjectStreams: true });
  const md = [
    `# Double-Blind Review Preparation Report (${getLocalIsoDate()})`,
    `- Author/Creator/XMP Metadata: **Purged**`,
    `- Reviewer Comments & Annotations Removed: **${String(removedCommentsCount)}**`,
    `- Identity/Affiliation/Acknowledgement Lines to Mask: **${String(flaggedIdentityMatches.length)}**`,
    `- Probable Self-Citations to Anonymize: **${String(flaggedSelfCitations.length)}**`,
    '',
    ...(flaggedIdentityMatches.length > 0 ? ['## Lines Mentioning Authors, Affiliations, or Acknowledgements', ...flaggedIdentityMatches.map((x) => `- ${x}`), ''] : []),
    ...(flaggedSelfCitations.length > 0 ? ['## Probable Self-Citations to Mask', ...flaggedSelfCitations.map((x) => `- ${x}`)] : []),
  ].join('\n');
  const mdBytes = new TextEncoder().encode(`\uFEFF${md}`);

  return {
    removedCommentsCount,
    flaggedSelfCitations,
    flaggedIdentityMatches,
    sanitizedPdf: {
      fileName: sanitizeFileName(`${options.outputBaseName.replace(/\.pdf$/i, '')}-double-blind`, '.pdf'),
      mimeType: 'application/pdf',
      byteLength: saved.byteLength,
      buffer: toIndependentBuffer(saved),
    },
    checklistReport: {
      fileName: sanitizeFileName(`${options.outputBaseName.replace(/\.pdf$/i, '')}-double-blind-audit`, '.md'),
      mimeType: 'text/markdown',
      byteLength: mdBytes.byteLength,
      buffer: toIndependentBuffer(mdBytes),
    },
  };
}

/* ============================================================================
 * 8. University Lecturer #2: Post-OMR Psychometric Item Analysis
 * ============================================================================ */

export interface OmrItemAnalysisRow {
  readonly questionNumber: number;
  readonly correctOption: string;
  readonly difficultyIndexP: number;
  readonly discriminationIndexD: number;
  readonly optionCounts: Readonly<Record<string, number>>;
  readonly qualityFlag: 'good' | 'too-easy' | 'too-hard' | 'poor-discrimination';
}

export interface OmrItemAnalysisReport {
  readonly studentCount: number;
  readonly questionCount: number;
  readonly items: readonly OmrItemAnalysisRow[];
  readonly csvArtifact: OutputArtifact;
  readonly summaryMarkdown: string;
}

export function computeOmrItemAnalysis(
  answerKey: readonly string[],
  studentResponses: readonly (readonly string[])[],
): OmrItemAnalysisReport {
  const qCount = answerKey.length;
  const sCount = studentResponses.length;

  const scored = studentResponses.map((resp) => {
    let score = 0;
    for (let q = 0; q < qCount; q += 1) {
      if ((resp[q] ?? '').trim().toUpperCase() === (answerKey[q] ?? '').trim().toUpperCase()) {
        score += 1;
      }
    }
    return { resp, score };
  });
  scored.sort((a, b) => b.score - a.score);

  const groupSize = sCount >= 2 ? Math.max(1, Math.min(Math.floor(sCount / 2), Math.round(sCount * 0.27))) : 0;
  const upperGroup = groupSize > 0 ? scored.slice(0, groupSize) : [];
  const lowerGroup = groupSize > 0 ? scored.slice(sCount - groupSize) : [];

  const optionSet = new Set<string>(['A', 'B', 'C', 'D']);
  for (const k of answerKey) {
    const norm = k.trim().toUpperCase();
    if (norm.length > 0) optionSet.add(norm);
  }
  for (const s of scored) {
    for (const chRaw of s.resp) {
      const ch = chRaw.trim().toUpperCase();
      if (ch.length > 0) optionSet.add(ch);
    }
  }
  const optionCols = Array.from(optionSet);

  const items: OmrItemAnalysisRow[] = [];
  const csvLines = [['Question', 'Key', 'Difficulty (p)', 'Discrimination (D)', ...optionCols.map(neutralizeCsvFormula), 'Blank', 'Flag'].join(',')];

  for (let q = 0; q < qCount; q += 1) {
    const key = (answerKey[q] ?? '').trim().toUpperCase();
    const counts: Record<string, number> = { BLANK: 0 };
    for (const col of optionCols) counts[col] = 0;
    let totalCorrect = 0;

    for (const s of scored) {
      const ch = (s.resp[q] ?? '').trim().toUpperCase();
      if (ch === '') counts['BLANK'] = (counts['BLANK'] ?? 0) + 1;
      else counts[ch] = (counts[ch] ?? 0) + 1;
      if (ch === key) totalCorrect += 1;
    }

    const upperCorrect = upperGroup.filter((s) => (s.resp[q] ?? '').trim().toUpperCase() === key).length;
    const lowerCorrect = lowerGroup.filter((s) => (s.resp[q] ?? '').trim().toUpperCase() === key).length;

    const p = sCount > 0 ? Number((totalCorrect / sCount).toFixed(2)) : 0;
    const d =
      groupSize > 0
        ? Number((upperCorrect / groupSize - lowerCorrect / groupSize).toFixed(2))
        : 0;
    const qualityFlag: OmrItemAnalysisRow['qualityFlag'] =
      p > 0.9 ? 'too-easy' : p < 0.25 ? 'too-hard' : d < 0.2 ? 'poor-discrimination' : 'good';

    items.push({
      questionNumber: q + 1,
      correctOption: key,
      difficultyIndexP: p,
      discriminationIndexD: d,
      optionCounts: counts,
      qualityFlag,
    });

    csvLines.push(
      [
        String(q + 1),
        neutralizeCsvFormula(key),
        String(p),
        String(d),
        ...optionCols.map((col) => String(counts[col] ?? 0)),
        String(counts['BLANK'] ?? 0),
        qualityFlag,
      ].join(','),
    );
  }

  const csvBytes = new TextEncoder().encode(`\uFEFF${csvLines.join('\n')}\n`);
  const summaryMarkdown = [
    `# OMR Psychometric Item Analysis (${String(sCount)} students · ${String(qCount)} questions)`,
    ...items.map(
      (it) =>
        `- Q${String(it.questionNumber)} (Key ${it.correctOption}): p=${String(it.difficultyIndexP)}, D=${String(it.discriminationIndexD)} [${it.qualityFlag}]`,
    ),
  ].join('\n');

  return {
    studentCount: sCount,
    questionCount: qCount,
    items,
    summaryMarkdown,
    csvArtifact: {
      fileName: sanitizeFileName(`omr-item-analysis-${getLocalIsoDate()}`, '.csv'),
      mimeType: 'text/csv',
      byteLength: csvBytes.byteLength,
      buffer: toIndependentBuffer(csvBytes),
    },
  };
}
