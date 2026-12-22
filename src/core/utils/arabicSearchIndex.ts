import {
  repairAppleLigatureTranspositions,
  stripControlAndInvisibleChars,
} from '../engines/arabic/arabicTextCore';
import type { PdfJsTextItem, PdfJsViewport } from '../rendering/pdfjsLoader';
import type { RedactionBox } from '../types.campus';
import { normalizeLocalizedDigits } from './csvUtils';
import { reverseGraphemeClusters } from './securityUtils';

const TASHKEEL_AND_TATWEEL_RX = /(?:\u0640|[\u064B-\u065F]|\u0670|[\u06D6-\u06ED])/g;
const ARABIC_CHAR_RX = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/;

export function normalizeArabicForSearch(raw: string, caseSensitive = false): string {
  const step = repairAppleLigatureTranspositions(
    normalizeLocalizedDigits(stripControlAndInvisibleChars(raw).normalize('NFKC')),
  )
    .replace(TASHKEEL_AND_TATWEEL_RX, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/[یىے]/g, 'ي')
    // Persian and Urdu forms of heh and teh marbuta match the Arabic ones.
    .replace(/[ہھۀە]/g, 'ه')
    .replace(/ۃ/g, 'ة')
    .replace(/ک/g, 'ك');
  return caseSensitive ? step : step.toLowerCase();
}

export interface SearchMatchPreview {
  readonly pageNumber: number;
  readonly matchedText: string;
  readonly term?: string;
  readonly box: RedactionBox;
  /** Set when the match is not in the page text but in a comment, a form field or a link address. */
  readonly hiddenIn?: 'comment' | 'form-field' | 'link';
}

export interface RedactionTermStat {
  readonly term: string;
  readonly matchCount: number;
  readonly pages: readonly number[];
}

interface PositionedTextItem {
  readonly idx: number;
  readonly raw: string;
  readonly norm: string;
  readonly vx0: number;
  readonly vy0: number;
  readonly vx1: number;
  readonly vy1: number;
  readonly fontH: number;
}

interface IndexedLineString {
  readonly text: string;
  readonly charToItemIdx: readonly (number | null)[];
  readonly compact: boolean;
}

function buildIndexedLine(
  ordered: readonly PositionedTextItem[],
  reverseCharsWithinRtlItems: boolean,
  compactNoSpaces = false,
): IndexedLineString {
  let text = '';
  const charToItemIdx: (number | null)[] = [];

  for (let i = 0; i < ordered.length; i += 1) {
    const cur = ordered[i];
    if (cur === undefined) continue;
    const prev = i > 0 ? ordered[i - 1] : undefined;

    if (!compactNoSpaces && prev !== undefined) {
      const gap = Math.min(Math.abs(cur.vx0 - prev.vx1), Math.abs(prev.vx0 - cur.vx1));
      const refH = Math.max(6, Math.min(prev.fontH, cur.fontH));
      const needsSpace =
        gap >= refH * 0.16 &&
        !text.endsWith(' ') &&
        !cur.norm.startsWith(' ');
      if (needsSpace) {
        text += ' ';
        charToItemIdx.push(null);
      }
    }

    const baseToken = compactNoSpaces ? cur.norm.replace(/\s+/g, '') : cur.norm;
    const token =
      reverseCharsWithinRtlItems && ARABIC_CHAR_RX.test(baseToken)
        ? reverseGraphemeClusters(baseToken)
        : baseToken;
    for (let k = 0; k < token.length; k += 1) {
      text += token[k] ?? '';
      charToItemIdx.push(cur.idx);
    }
  }

  const fixedText = repairAppleLigatureTranspositions(text);
  if (fixedText.length === text.length) {
    return { text: fixedText, charToItemIdx, compact: compactNoSpaces };
  }
  return { text, charToItemIdx, compact: compactNoSpaces };
}

const NESTED_QUANTIFIER_REDOS_RX = /\([^)]*(?:[+*]|\{\d+,\d*\})[^)]*\)\s*(?:[+*]|\{\d+,\d*\})/;

export function compileSafeUserRegex(pattern: string, flags: string): RegExp {
  if (pattern.length > 160) {
    throw new Error('Search regex pattern exceeds 160-character safety limit.');
  }
  if (NESTED_QUANTIFIER_REDOS_RX.test(pattern)) {
    throw new Error('Unsafe nested quantifier regex blocked to prevent catastrophic backtracking (ReDoS).');
  }
  try {
    return new RegExp(pattern, flags);
  } catch {
    throw new Error(`Invalid regular expression syntax: /${pattern}/`);
  }
}

interface CompiledSearchTerm {
  readonly rawTerm: string;
  readonly isRegex: boolean;
  readonly spacedRx: RegExp;
  readonly compactRx: RegExp | null;
}

function compileNormalizedTermSpecs(
  rawTerms: readonly string[],
  caseSensitive: boolean,
): readonly CompiledSearchTerm[] {
  const flags = caseSensitive ? 'g' : 'gi';
  return rawTerms.map((term) => {
    if (term.startsWith('/') && term.endsWith('/') && term.length > 2) {
      return {
        rawTerm: term,
        isRegex: true,
        spacedRx: compileSafeUserRegex(term.slice(1, -1), flags),
        compactRx: null,
      };
    }
    const normalizedTerm = normalizeArabicForSearch(term, caseSensitive).replace(/\s+/g, ' ').trim();
    const escaped = normalizedTerm.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ /g, '\\s+');
    const compactTerm = normalizedTerm.replace(/\s+/g, '');
    const compactEscaped = compactTerm.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const allowCompact = compactTerm.length >= 2 && (ARABIC_CHAR_RX.test(compactTerm) || compactTerm.length >= 4);
    return {
      rawTerm: term,
      isRegex: false,
      spacedRx: new RegExp(escaped, flags),
      compactRx: allowCompact ? new RegExp(compactEscaped, flags) : null,
    };
  });
}

function positionPageItems(
  items: readonly PdfJsTextItem[],
  vp: PdfJsViewport,
): readonly PositionedTextItem[] {
  const positioned: PositionedTextItem[] = [];
  for (let idx = 0; idx < items.length; idx += 1) {
    const item = items[idx];
    if (item === undefined) continue;
    const str = stripControlAndInvisibleChars(item.str ?? '');
    const tr = item.transform;
    if (str.length === 0 || tr === undefined) continue;
    const norm = normalizeArabicForSearch(str, true);
    if (norm.trim().length === 0 && str.trim().length === 0) continue;

    const a = tr[0] ?? 12;
    const b = tr[1] ?? 0;
    const c = tr[2] ?? 0;
    const d = tr[3] ?? 12;
    const tx = tr[4] ?? 0;
    const ty = tr[5] ?? 0;
    const fontH = Math.max(8, Math.hypot(c, d));
    const fullW = typeof item.width === 'number' && item.width > 0 ? item.width : Math.max(8, str.length * fontH * 0.52);
    const baseLen = Math.hypot(a, b);
    const ux = baseLen > 0 ? a / baseLen : 1;
    const uy = baseLen > 0 ? b / baseLen : 0;
    const upLen = Math.hypot(c, d);
    const vxUp = upLen > 0 ? c / upLen : 0;
    const vyUp = upLen > 0 ? d / upLen : 1;

    const desc = -fontH * 0.32;
    const asc = fontH * 1.12;
    const corners: readonly (readonly [number, number])[] = [
      [tx + vxUp * desc, ty + vyUp * desc],
      [tx + ux * fullW + vxUp * desc, ty + uy * fullW + vyUp * desc],
      [tx + vxUp * asc, ty + vyUp * asc],
      [tx + ux * fullW + vxUp * asc, ty + uy * fullW + vyUp * asc],
    ];
    const pdfX0 = Math.min(...corners.map((p) => p[0]));
    const pdfY0 = Math.min(...corners.map((p) => p[1]));
    const pdfX1 = Math.max(...corners.map((p) => p[0]));
    const pdfY1 = Math.max(...corners.map((p) => p[1]));

    const [vr0, vr1, vr2, vr3] = vp.convertToViewportRectangle([pdfX0, pdfY0, pdfX1, pdfY1]);
    positioned.push({
      idx,
      raw: str,
      norm,
      vx0: Math.min(vr0, vr2),
      vy0: Math.min(vr1, vr3),
      vx1: Math.max(vr0, vr2),
      vy1: Math.max(vr1, vr3),
      fontH,
    });
  }
  return positioned;
}

function clusterPositionedIntoLines(items: readonly PositionedTextItem[]): readonly (readonly PositionedTextItem[])[] {
  if (items.length === 0) return [];
  const sorted = [...items].sort((a, b) => {
    const cyA = (a.vy0 + a.vy1) / 2;
    const cyB = (b.vy0 + b.vy1) / 2;
    const tol = Math.max(4, Math.min(a.fontH, b.fontH) * 0.55);
    return Math.abs(cyA - cyB) > tol ? cyA - cyB : a.vx0 - b.vx0;
  });

  const lines: PositionedTextItem[][] = [];
  for (const item of sorted) {
    const lastLine = lines.at(-1);
    const anchor = lastLine?.[0];
    if (lastLine !== undefined && anchor !== undefined) {
      const cyA = (anchor.vy0 + anchor.vy1) / 2;
      const cyB = (item.vy0 + item.vy1) / 2;
      const tol = Math.max(4, Math.max(anchor.fontH, item.fontH) * 0.6);
      if (Math.abs(cyA - cyB) <= tol) {
        lastLine.push(item);
        continue;
      }
    }
    lines.push([item]);
  }
  return lines;
}

export function findNormalizedRedactionMatches(
  items: readonly PdfJsTextItem[],
  vp: PdfJsViewport,
  pageIndex0: number,
  rawTerms: readonly string[],
  caseSensitive: boolean,
): {
  readonly boxes: readonly RedactionBox[];
  readonly previews: readonly SearchMatchPreview[];
  readonly termHitsOnPage: Readonly<Record<string, number>>;
} {
  const positioned = positionPageItems(items, vp);
  const termHitsOnPage: Record<string, number> = {};
  for (const t of rawTerms) termHitsOnPage[t] = 0;
  if (positioned.length === 0) return { boxes: [], previews: [], termHitsOnPage };

  const byIdx = new Map<number, PositionedTextItem>(positioned.map((p) => [p.idx, p]));
  const lines = clusterPositionedIntoLines(positioned);
  const compiledTerms = compileNormalizedTermSpecs(rawTerms, caseSensitive);

  const boxes: RedactionBox[] = [];
  const previews: SearchMatchPreview[] = [];
  const seenItemSetsByTerm = new Set<string>();
  const seenBoxKeys = new Set<string>();

  for (const line of lines) {
    const ltrOrdered = [...line].sort((a, b) => a.vx0 - b.vx0);
    const rtlOrdered = [...line].sort((a, b) => b.vx1 - a.vx1);

    const candidates: readonly IndexedLineString[] = [
      buildIndexedLine(ltrOrdered, false, false),
      buildIndexedLine(rtlOrdered, false, false),
      buildIndexedLine(rtlOrdered, true, false),
      buildIndexedLine(ltrOrdered, true, false),
      buildIndexedLine(ltrOrdered, false, true),
      buildIndexedLine(rtlOrdered, false, true),
      buildIndexedLine(rtlOrdered, true, true),
      buildIndexedLine(ltrOrdered, true, true),
    ];

    for (const cand of candidates) {
      const searchStr = caseSensitive ? cand.text : cand.text.toLowerCase();
      for (const spec of compiledTerms) {
        const rx = cand.compact ? spec.compactRx : spec.spacedRx;
        if (rx === null) continue;
        rx.lastIndex = 0;
        let m = rx.exec(searchStr);
        while (m !== null) {
          const matched = m[0];
          if (matched.length === 0) {
            rx.lastIndex += 1;
            m = rx.exec(searchStr);
            continue;
          }
          const startPos = m.index;
          const endPos = startPos + matched.length;
          const hitIndices = new Set<number>();
          for (let ci = startPos; ci < endPos; ci += 1) {
            const srcIdx = cand.charToItemIdx[ci];
            if (srcIdx !== null && srcIdx !== undefined) hitIndices.add(srcIdx);
          }

          if (hitIndices.size > 0) {
            const sortedIds = Array.from(hitIndices).sort((a, b) => a - b).join(',');
            const termSetKey = `${spec.rawTerm}|${sortedIds}`;
            if (!seenItemSetsByTerm.has(termSetKey)) {
              seenItemSetsByTerm.add(termSetKey);
              termHitsOnPage[spec.rawTerm] = (termHitsOnPage[spec.rawTerm] ?? 0) + 1;

              if (!seenBoxKeys.has(sortedIds)) {
                seenBoxKeys.add(sortedIds);
                const hitItems = Array.from(hitIndices)
                  .map((id) => byIdx.get(id))
                  .filter((x): x is PositionedTextItem => x !== undefined);

                const pad = 4;
                const vxMin = Math.min(...hitItems.map((h) => h.vx0)) - pad;
                const vyMin = Math.min(...hitItems.map((h) => h.vy0)) - 1;
                const vxMax = Math.max(...hitItems.map((h) => h.vx1)) + pad;
                const vyMax = Math.max(...hitItems.map((h) => h.vy1)) + 1;

                const xRatio = Math.max(0, Math.min(0.995, vxMin / Math.max(1, vp.width)));
                const yRatio = Math.max(0, Math.min(0.995, vyMin / Math.max(1, vp.height)));
                const widthRatio = Math.max(0.01, Math.min(1 - xRatio, (vxMax - vxMin) / Math.max(1, vp.width)));
                const heightRatio = Math.max(0.01, Math.min(1 - yRatio, (vyMax - vyMin) / Math.max(1, vp.height)));

                const box: RedactionBox = { pageIndex: pageIndex0, xRatio, yRatio, widthRatio, heightRatio };
                boxes.push(box);
                previews.push({
                  pageNumber: pageIndex0 + 1,
                  matchedText: cand.text.slice(startPos, endPos).trim(),
                  term: spec.rawTerm,
                  box,
                });
              }
            }
          }

          m = rx.exec(searchStr);
        }
      }
    }
  }

  return { boxes, previews, termHitsOnPage };
}

export function pageMatchesAnyNormalizedPattern(
  items: readonly PdfJsTextItem[],
  rawTerms: readonly string[],
  caseSensitive: boolean,
): boolean {
  const rawJoined = items.map((it) => stripControlAndInvisibleChars(it.str ?? '')).join(' ');
  const compactJoined = items.map((it) => stripControlAndInvisibleChars(it.str ?? '')).join('');
  const normSpaced = normalizeArabicForSearch(rawJoined, caseSensitive);
  const normCompact = normalizeArabicForSearch(compactJoined, caseSensitive).replace(/\s+/g, '');
  const normReversed = reverseGraphemeClusters(normSpaced);
  const normCompactRev = reverseGraphemeClusters(normCompact);
  const compiledTerms = compileNormalizedTermSpecs(rawTerms, caseSensitive);

  for (const spec of compiledTerms) {
    for (const hay of [normSpaced, normReversed]) {
      spec.spacedRx.lastIndex = 0;
      if (spec.spacedRx.test(hay)) return true;
    }
    if (spec.compactRx !== null) {
      for (const hay of [normCompact, normCompactRev]) {
        spec.compactRx.lastIndex = 0;
        if (spec.compactRx.test(hay)) return true;
      }
    }
  }
  return false;
}

/** The search terms found in a plain string (a comment, a form value, a web address). */
export function matchedTermsInText(text: string, rawTerms: readonly string[], caseSensitive: boolean): readonly string[] {
  const spaced = normalizeArabicForSearch(text, caseSensitive).replace(/\s+/g, ' ');
  const compact = spaced.replace(/\s+/g, '');
  const hits: string[] = [];
  for (const spec of compileNormalizedTermSpecs(rawTerms, caseSensitive)) {
    spec.spacedRx.lastIndex = 0;
    if (spec.compactRx !== null) spec.compactRx.lastIndex = 0;
    // Regular expressions are also tried on the text as written (an address keeps its exact form).
    if (spec.spacedRx.test(spaced) || (spec.compactRx?.test(compact) ?? false)) hits.push(spec.rawTerm);
    else if (spec.isRegex) {
      spec.spacedRx.lastIndex = 0;
      if (spec.spacedRx.test(text)) hits.push(spec.rawTerm);
    }
  }
  return hits;
}
