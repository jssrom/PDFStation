import type { PdfJsTextItem } from '../../rendering/pdfjsLoader';
import {
  DEFAULT_ARABIC_REPAIR_OPTIONS,
  runArabicRepairPipeline,
  scoreLineReversal,
} from './arabicRepairPipeline';

const ARABIC_SCRIPT_RX = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/;
const ARABIC_BASE_LETTER_RX = /[\u0621-\u064A\u066E-\u06D3\u06FA-\u06FC\u0671]/;
const PRESENTATION_FORM_RX = /[\uFB50-\uFDFF\uFE70-\uFEFF]/;
// eslint-disable-next-line no-control-regex
const CONTROL_CHAR_RX = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/g;
const INVISIBLE_BIDI_RX = /[\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g;
const TASHKEEL_AND_TATWEEL_RX = /(?:\u0640|[\u064B-\u065F]|\u0670|[\u06D6-\u06ED])/g;

export function stripControlAndInvisibleChars(raw: string): string {
  return raw
    .replace(/\u3000/g, ' ')
    .replace(INVISIBLE_BIDI_RX, '')
    .replace(CONTROL_CHAR_RX, '');
}

const APPLE_LIGATURE_FIXES: readonly (readonly [RegExp, string])[] = [
  [/اخلطوط/g, 'الخطوط'],
  [/اخلط(?=\s|$|[.,،؛:])/g, 'الخط'],
  [/اخلدمات/g, 'الخدمات'],
  [/اخلدمة/g, 'الخدمة'],
  [/اخلاص/g, 'الخاص'],
  [/اخلاصة/g, 'الخاصة'],
  [/اخللفية/g, 'الخلفية'],
  [/اخلاتمة/g, 'الخاتمة'],
  [/اخلارج/g, 'الخارج'],
  [/احلديث/g, 'الحديث'],
  [/احلالي/g, 'الحالي'],
  [/احلكوم/g, 'الحكوم'],
  [/احلدود/g, 'الحدود'],
  [/احلساب/g, 'الحساب'],
  [/احلقوق/g, 'الحقوق'],
  [/اجلامع/g, 'الجامع'],
  [/اجلديد/g, 'الجديد'],
  [/اجلدول/g, 'الجداول'],
  [/اجلزء/g, 'الجزء'],
  [/اجلميع/g, 'الجميع'],
  [/امللف/g, 'الملف'],
  [/املستند/g, 'المستند'],
  [/املشروع/g, 'المشروع'],
  [/املواد/g, 'المواد'],
  [/املقرر/g, 'المقرر'],
  [/املختبر/g, 'المختبر'],
  [/املراجع/g, 'المراجع'],
  [/املقدمة/g, 'المقدمة'],
];

export function repairAppleLigatureTranspositions(text: string): string {
  if (!ARABIC_SCRIPT_RX.test(text)) return text;
  let out = text;
  for (const [rx, repl] of APPLE_LIGATURE_FIXES) {
    out = out.replace(rx, repl);
  }
  return out;
}

export function rejoinSplitArabicLetters(line: string): string {
  if (!ARABIC_SCRIPT_RX.test(line)) return line;
  const SENTINEL = '\uE001';
  const marked = line.replace(/ {2,}/g, SENTINEL);
  // A "single letter" may carry several diacritics (shadda + fatha), and a diacritic next to the
  // run means it belongs to a longer word, so diacritics count as word characters at both edges.
  const singleRunRx =
    /(?<![\u0621-\u064A\u066E-\u06D3\u06FA-\u06FC\uFB50-\uFEFF]|[\u064B-\u065F\u0670])(?:[\u0621-\u064A\u066E-\u06D3\u06FA-\u06FC\uFB50-\uFEFF][\u064B-\u065F\u0670]*)(?: [\u0621-\u064A\u066E-\u06D3\u06FA-\u06FC\uFB50-\uFEFF][\u064B-\u065F\u0670]*){1,}(?![\u0621-\u064A\u066E-\u06D3\u06FA-\u06FC\uFB50-\uFEFF]|[\u064B-\u065F\u0670])/g;
  const joined = marked.replace(singleRunRx, (match) => {
    const parts = match.split(' ');
    if (parts.length === 2 && parts[0] === 'و') return match;
    return parts.join('');
  });
  return joined.replace(new RegExp(SENTINEL, 'g'), ' ');
}

export function cleanArabicExtractedText(
  raw: string,
  opts: { readonly autoFixOrder?: boolean; readonly preserveLineBreaks?: boolean } = {},
): string {
  const autoFixOrder = opts.autoFixOrder ?? true;
  const preserveLineBreaks = opts.preserveLineBreaks ?? true;

  const stripped = stripControlAndInvisibleChars(raw)
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n');

  if (!ARABIC_SCRIPT_RX.test(stripped)) {
    return preserveLineBreaks
      ? stripped.replace(/[ \t]{2,}/g, ' ').trim()
      : stripped.replace(/\s+/g, ' ').trim();
  }

  const lines = stripped.split('\n').map((rawLine) => {
    const preRejoined = rejoinSplitArabicLetters(rawLine);
    const nfkcLine = preRejoined.normalize('NFKC');
    if (!autoFixOrder) {
      return repairAppleLigatureTranspositions(nfkcLine).replace(/[ \t]{2,}/g, ' ').trim();
    }
    const revScore = scoreLineReversal(preRejoined);
    if (revScore > 0) {
      const repaired = runArabicRepairPipeline(preRejoined, {
        ...DEFAULT_ARABIC_REPAIR_OPTIONS,
        directionMode: 'auto',
      }).repairedText;
      return repairAppleLigatureTranspositions(repaired).replace(/[ \t]{2,}/g, ' ').trim();
    }
    return repairAppleLigatureTranspositions(nfkcLine).replace(/[ \t]{2,}/g, ' ').trim();
  });

  if (preserveLineBreaks) {
    return lines.join('\n').replace(/\n{3,}/g, '\n\n').trim();
  }
  return lines.filter((l) => l.length > 0).join(' ').replace(/[ \t]{2,}/g, ' ').trim();
}

export function normalizeArabicKeyForMatch(raw: string): string {
  return repairAppleLigatureTranspositions(stripControlAndInvisibleChars(raw).normalize('NFKC'))
    .replace(TASHKEEL_AND_TATWEEL_RX, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/[یىے]/g, 'ي')
    // Persian and Urdu forms of heh and teh marbuta match the Arabic ones.
    .replace(/[ہھۀە]/g, 'ه')
    .replace(/ۃ/g, 'ة')
    .replace(/ک/g, 'ك');
}

export function countNormalizedWords(rawText: string): number {
  const cleaned = cleanArabicExtractedText(rawText, { autoFixOrder: false, preserveLineBreaks: true });
  if (cleaned.length === 0) return 0;
  const tokens = cleaned
    .replace(TASHKEEL_AND_TATWEEL_RX, '')
    .split(/\s+/)
    .filter((tok) => /[A-Za-z0-9\u0621-\u064A\u066E-\u06D3\u06FA-\u06FC\u0660-\u0669]/.test(tok));
  return tokens.length;
}

export interface TextLayerHealthReport {
  readonly isDamagedArabicLayer: boolean;
  readonly singleCharArabicRatio: number;
  readonly presentationFormCount: number;
  readonly controlCharCount: number;
  readonly reasonEn: string | null;
  readonly reasonAr: string | null;
}

export function assessTextLayerHealth(items: readonly PdfJsTextItem[]): TextLayerHealthReport {
  let arabicItems = 0;
  let singleCharArabic = 0;
  let presentationFormCount = 0;
  let controlCharCount = 0;

  for (const item of items) {
    const s = item.str ?? '';
    if (s.length === 0) continue;
    const ctrlHits = s.match(CONTROL_CHAR_RX);
    if (ctrlHits !== null) controlCharCount += ctrlHits.length;
    if (PRESENTATION_FORM_RX.test(s)) presentationFormCount += 1;

    const clean = stripControlAndInvisibleChars(s).trim();
    if (clean.length === 0) continue;
    if (ARABIC_SCRIPT_RX.test(clean)) {
      arabicItems += 1;
      const letters = Array.from(clean.normalize('NFKC')).filter((c) => ARABIC_BASE_LETTER_RX.test(c));
      if (letters.length === 1) singleCharArabic += 1;
    }
  }

  const singleCharArabicRatio = arabicItems > 0 ? singleCharArabic / arabicItems : 0;
  const isDamagedArabicLayer =
    (arabicItems >= 8 && singleCharArabicRatio >= 0.45) ||
    controlCharCount >= 3 ||
    (arabicItems >= 6 && presentationFormCount >= Math.max(4, Math.floor(arabicItems * 0.4)));

  return {
    isDamagedArabicLayer,
    singleCharArabicRatio: Number(singleCharArabicRatio.toFixed(2)),
    presentationFormCount,
    controlCharCount,
    reasonEn: isDamagedArabicLayer
      ? 'This PDF has a fragmented Arabic text layer (separated letters, presentation forms, or control characters). If any word is missed, run Offline OCR first for cleaner matching.'
      : null,
    reasonAr: isDamagedArabicLayer
      ? 'طبقة النص العربي في هذا الملف متقطعة (حروف منفصلة أو أشكال عرض أو رموز تحكم مخفية). إذا فاتت أي كلمة، يُنصح بتشغيل OCR المحلي أولاً.'
      : null,
  };
}

export interface DetectedChapterHeading {
  readonly title: string;
  readonly pageIndex0: number;
}

const CHAPTER_PREFIX_RX =
  /^(?:(?:الفصل|الباب|المبحث|الوحدة|القسم)\s+(?:الأول|الثاني|الثالث|الرابع|الخامس|السادس|السابع|الثامن|التاسع|العاشر|[\d٠-٩]+)|(?:المقدمة|الخاتمة|النتائج|التوصيات|المراجع|الملخص)(?:\s|$|:|-)|(?:chapter|part|section)\s+[\divx]+)/i;

export function detectChapterHeadingsFromPageItems(
  pages: readonly (readonly PdfJsTextItem[])[],
  bodyStart0 = 0,
  bodyEnd0 = pages.length,
): readonly DetectedChapterHeading[] {
  const fontSizes: number[] = [];
  for (let p = bodyStart0; p < bodyEnd0; p += 1) {
    const items = pages[p] ?? [];
    for (const it of items) {
      const s = stripControlAndInvisibleChars(it.str ?? '').trim();
      if (s.length === 0 || it.transform === undefined) continue;
      const h = Math.hypot(it.transform[2] ?? 0, it.transform[3] ?? 11);
      if (h >= 5 && h <= 72) fontSizes.push(h);
    }
  }
  fontSizes.sort((a, b) => a - b);
  const medianFont = fontSizes.length > 0 ? (fontSizes[Math.floor(fontSizes.length / 2)] ?? 11) : 11;

  const detected: DetectedChapterHeading[] = [];
  const seenPages = new Set<number>();

  for (let p = bodyStart0; p < bodyEnd0; p += 1) {
    const items = pages[p] ?? [];
    const rows: { y: number; maxH: number; isBold: boolean; parts: { x: number; w: number; s: string }[] }[] = [];
    for (const it of items) {
      const s = stripControlAndInvisibleChars(it.str ?? '');
      if (s.trim().length === 0 || it.transform === undefined) continue;
      const x = it.transform[4] ?? 0;
      const y = it.transform[5] ?? 0;
      const h = Math.hypot(it.transform[2] ?? 0, it.transform[3] ?? 11);
      const w = typeof it.width === 'number' && it.width > 0 ? it.width : s.length * h * 0.45;
      const isBold = typeof it.fontName === 'string' && /bold|black|heavy|semibold/i.test(it.fontName);

      const existing = rows.find((r) => Math.abs(r.y - y) <= Math.max(3.5, h * 0.4));
      if (existing !== undefined) {
        existing.parts.push({ x, w, s });
        if (h > existing.maxH) existing.maxH = h;
        if (isBold) existing.isBold = true;
      } else {
        rows.push({ y, maxH: h, isBold, parts: [{ x, w, s }] });
      }
    }

    rows.sort((a, b) => b.y - a.y);

    for (const row of rows) {
      const joinedRaw = row.parts.map((pt) => pt.s).join('');
      const hasAr = ARABIC_SCRIPT_RX.test(joinedRaw);
      const ordered = [...row.parts].sort((a, b) => (hasAr ? b.x - a.x : a.x - b.x));
      let lineText = '';
      for (let i = 0; i < ordered.length; i += 1) {
        const cur = ordered[i];
        if (cur === undefined) continue;
        const prev = i > 0 ? ordered[i - 1] : undefined;
        if (prev !== undefined) {
          const gap = hasAr ? prev.x - (cur.x + cur.w) : cur.x - (prev.x + prev.w);
          if (gap >= row.maxH * 0.16 && !lineText.endsWith(' ') && !cur.s.startsWith(' ')) {
            lineText += ' ';
          }
        }
        lineText += cur.s;
      }
      const cleaned = cleanArabicExtractedText(lineText, { autoFixOrder: true, preserveLineBreaks: false });
      if (cleaned.length < 3 || cleaned.length > 90) continue;

      const isExplicitChapter = CHAPTER_PREFIX_RX.test(cleaned);
      const isProminentHeading =
        (row.maxH >= medianFont * 1.22 || (row.isBold && row.maxH >= medianFont * 1.12)) &&
        cleaned.split(/\s+/).length <= 12;

      if ((isExplicitChapter || isProminentHeading) && !seenPages.has(p)) {
        seenPages.add(p);
        detected.push({ title: cleaned, pageIndex0: p });
        break;
      }
    }
  }

  return detected;
}
