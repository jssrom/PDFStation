import type { ActiveWorkspaceTool } from '../types.unified';
import { normalizeLocalizedDigits, parseCsvRows } from './csvUtils';
import { neutralizeCsvFormula } from './securityUtils';

/* ============================================================================
 * Top 10 #2: One-Click "Fix Detected Issue" Bridges Inside Preflight Results
 * ============================================================================ */

export interface PreflightFixBridge {
  readonly targetTool: ActiveWorkspaceTool;
  readonly labelEn: string;
  readonly labelAr: string;
}

export function getPreflightFixBridge(issueCode: string): PreflightFixBridge | null {
  switch (issueCode) {
    case 'MIXED_PAGE_SIZES':
    case 'PAGE_NOT_A4':
      return {
        targetTool: 'normalize-pages',
        labelEn: 'Normalize to A4',
        labelAr: 'توحيد المقاس إلى A4',
      };
    case 'FILE_TOO_LARGE':
      return {
        targetTool: 'compress-target-size',
        labelEn: 'Shrink Under Cap',
        labelAr: 'ضغط تحت الحد',
      };
    case 'LOW_DPI_IMAGES':
      return {
        targetTool: 'low-res-map',
        labelEn: 'Inspect Low-Res Images',
        labelAr: 'فحص الصور منخفضة الدقة',
      };
    case 'UNEMBEDDED_FONTS':
      return {
        targetTool: 'font-inspector',
        labelEn: 'Inspect Unembedded Fonts',
        labelAr: 'فحص الخطوط غير المضمّنة',
      };
    case 'ENCRYPTED_OR_SIGNED':
      return {
        targetTool: 'unlock',
        labelEn: 'Unlock / Flatten Copy',
        labelAr: 'فك القفل / نسخة جديدة',
      };
    case 'PDFA_MISSING':
      return {
        targetTool: 'pdfx-preflight',
        labelEn: 'Run Standards Preflight',
        labelAr: 'فحص معايير الطباعة',
      };
    case 'FILENAME_WARN':
      return {
        targetTool: 'metadata',
        labelEn: 'Clean Metadata & Name',
        labelAr: 'تنظيف البيانات والاسم',
      };
    default:
      return null;
  }
}

/* ============================================================================
 * Top 10 #4: Lecture Slide De-Duplicator (Incremental Reveal Collapse)
 * ============================================================================ */

export interface RevealDeduplicationPlan {
  readonly originalCount: number;
  readonly keptIndices0: readonly number[];
  readonly droppedIndices0: readonly number[];
  readonly removedCount: number;
  readonly savingsPercent: number;
}

function tokenizeSlideText(raw: string): readonly string[] {
  const norm = normalizeLocalizedDigits(raw.normalize('NFKC'))
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (norm.length === 0) return [];
  return norm.split(' ').filter((w) => w.length >= 2);
}

/**
 * Top 10 #4: Detects incremental PowerPoint/Keynote reveal builds where slide i
 * is a strict subset (>= 85% token overlap + shorter text) of slide i+1,
 * keeping only the final completed slide before N-up handout printing.
 */
export function detectIncrementalRevealSlides(
  slideTexts: readonly string[],
): RevealDeduplicationPlan {
  const n = slideTexts.length;
  if (n <= 1) {
    return {
      originalCount: n,
      keptIndices0: n === 1 ? [0] : [],
      droppedIndices0: [],
      removedCount: 0,
      savingsPercent: 0,
    };
  }

  const tokenLists = slideTexts.map(tokenizeSlideText);
  const dropped: number[] = [];
  const kept: number[] = [];

  for (let i = 0; i < n; i += 1) {
    const curTokens = tokenLists[i] ?? [];
    const nextTokens = i + 1 < n ? (tokenLists[i + 1] ?? []) : null;

    if (nextTokens !== null && curTokens.length >= 3 && nextTokens.length > curTokens.length) {
      const nextSet = new Set(nextTokens);
      let hits = 0;
      for (const tok of curTokens) {
        if (nextSet.has(tok)) hits += 1;
      }
      const containment = hits / curTokens.length;
      if (containment >= 0.85) {
        dropped.push(i);
        continue;
      }
    }
    kept.push(i);
  }

  const removedCount = dropped.length;
  const savingsPercent = Math.round((removedCount / n) * 100);
  return {
    originalCount: n,
    keptIndices0: kept,
    droppedIndices0: dropped,
    removedCount,
    savingsPercent,
  };
}

/* ============================================================================
 * Top 10 #5: Multi-Receipt Expense Total & VAT Summary CSV
 * ============================================================================ */

export type ReceiptVatMode = 'exclusive' | 'inclusive';

export interface ReceiptVatCurrencyRow {
  readonly currency: string;
  readonly decimals: 2 | 3;
  readonly receiptCount: number;
  readonly subtotal: number;
  readonly vatAmount: number;
  readonly grandTotal: number;
}

export interface ReceiptExpenseVatSummary {
  readonly vatRatePercent: number;
  readonly vatMode: ReceiptVatMode;
  readonly parsedCount: number;
  readonly rows: readonly ReceiptVatCurrencyRow[];
}

const THREE_DECIMAL_CURRENCIES = new Set(['OMR', 'KWD', 'BHD', 'JOD', 'TND', 'ر.ع', 'ر.ع.']);

function parseAmountAndCurrency(raw: string): { readonly amount: number; readonly currency: string } | null {
  const norm = normalizeLocalizedDigits(raw).trim();
  if (norm.length === 0) return null;
  const numMatch = /(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d+))?/.exec(norm);
  if (numMatch === null) return null;
  const numericStr = numMatch[0].replace(/,/g, '');
  const amount = Number.parseFloat(numericStr);
  if (!Number.isFinite(amount) || amount < 0) return null;

  const rest = norm.replace(numMatch[0], '').trim();
  let currency = 'OMR';
  if (/\$|USD/i.test(rest)) currency = 'USD';
  else if (/€|EUR/i.test(rest)) currency = 'EUR';
  else if (/£|GBP/i.test(rest)) currency = 'GBP';
  else if (/SAR|ر\.?س|ريال\s*سعودي/i.test(rest)) currency = 'SAR';
  else if (/AED|د\.?إ/i.test(rest)) currency = 'AED';
  else if (/OMR|ر\.?ع|ريال\s*عماني/i.test(rest)) currency = 'OMR';
  else if (/KWD|د\.?ك/i.test(rest)) currency = 'KWD';
  else if (/BHD|د\.?ب/i.test(rest)) currency = 'BHD';
  else if (/QAR|ر\.?ق/i.test(rest)) currency = 'QAR';
  else if (/^[A-Z]{3}$/i.test(rest)) currency = rest.toUpperCase();
  else if (rest.length > 0 && rest.length <= 6) currency = rest.toUpperCase();

  return { amount, currency };
}

export function formatMoneyByCurrency(value: number, currency: string): string {
  const decimals: 2 | 3 = THREE_DECIMAL_CURRENCIES.has(currency.toUpperCase()) ? 3 : 2;
  return value.toFixed(decimals);
}

export function computeReceiptExpenseVatSummary(
  receipts: readonly { readonly amountText: string; readonly taxText?: string }[],
  vatRatePercent: number,
  vatMode: ReceiptVatMode = 'inclusive',
): ReceiptExpenseVatSummary {
  const safeRate = Math.max(0, Math.min(50, vatRatePercent));
  const rateFrac = safeRate / 100;
  const buckets = new Map<string, { count: number; rawSum: number; explicitTaxSum: number; hasExplicitTax: boolean }>();
  let parsedCount = 0;

  for (const r of receipts) {
    const parsed = parseAmountAndCurrency(r.amountText);
    if (parsed === null) continue;
    parsedCount += 1;
    const cur = buckets.get(parsed.currency) ?? { count: 0, rawSum: 0, explicitTaxSum: 0, hasExplicitTax: false };
    cur.count += 1;
    cur.rawSum += parsed.amount;
    if (r.taxText !== undefined && r.taxText.trim().length > 0) {
      const tParsed = parseAmountAndCurrency(r.taxText);
      if (tParsed !== null) {
        cur.explicitTaxSum += tParsed.amount;
        cur.hasExplicitTax = true;
      }
    }
    buckets.set(parsed.currency, cur);
  }

  const rows: ReceiptVatCurrencyRow[] = [];
  for (const [currency, b] of buckets.entries()) {
    const decimals: 2 | 3 = THREE_DECIMAL_CURRENCIES.has(currency.toUpperCase()) ? 3 : 2;
    let subtotal: number;
    let vatAmount: number;
    let grandTotal: number;

    if (b.hasExplicitTax) {
      subtotal = b.rawSum;
      vatAmount = b.explicitTaxSum;
      grandTotal = b.rawSum + b.explicitTaxSum;
    } else if (vatMode === 'inclusive') {
      grandTotal = b.rawSum;
      subtotal = rateFrac > 0 ? b.rawSum / (1 + rateFrac) : b.rawSum;
      vatAmount = grandTotal - subtotal;
    } else {
      subtotal = b.rawSum;
      vatAmount = b.rawSum * rateFrac;
      grandTotal = subtotal + vatAmount;
    }

    rows.push({
      currency,
      decimals,
      receiptCount: b.count,
      subtotal: Number(subtotal.toFixed(decimals)),
      vatAmount: Number(vatAmount.toFixed(decimals)),
      grandTotal: Number(grandTotal.toFixed(decimals)),
    });
  }

  return {
    vatRatePercent: safeRate,
    vatMode,
    parsedCount,
    rows,
  };
}

function safeCsv(v: string): string {
  const clean = neutralizeCsvFormula(v);
  return clean.includes(',') || clean.includes('"') || clean.includes('\n')
    ? `"${clean.replace(/"/g, '""')}"`
    : clean;
}

export function exportReceiptsVatSummaryCsv(
  receipts: readonly { readonly storeName: string; readonly fileName: string; readonly purchaseDate: string; readonly amountText: string; readonly taxText?: string }[],
  vatRatePercent: number,
  vatMode: ReceiptVatMode,
): string {
  const summary = computeReceiptExpenseVatSummary(receipts, vatRatePercent, vatMode);
  const lines: string[] = ['#,Store,Date,Amount,Currency,Subtotal,VAT,Grand_Total'];
  const rateFrac = summary.vatRatePercent / 100;

  receipts.forEach((r, idx) => {
    const parsed = parseAmountAndCurrency(r.amountText);
    if (parsed === null) {
      lines.push([String(idx + 1), safeCsv(r.storeName || r.fileName), safeCsv(r.purchaseDate), safeCsv(r.amountText), '', '', '', ''].join(','));
      return;
    }
    const sub = vatMode === 'inclusive' && rateFrac > 0 ? parsed.amount / (1 + rateFrac) : parsed.amount;
    const vat = vatMode === 'inclusive' ? parsed.amount - sub : parsed.amount * rateFrac;
    const grand = vatMode === 'inclusive' ? parsed.amount : sub + vat;
    lines.push(
      [
        String(idx + 1),
        safeCsv(r.storeName || r.fileName),
        safeCsv(r.purchaseDate),
        safeCsv(r.amountText),
        safeCsv(parsed.currency),
        formatMoneyByCurrency(sub, parsed.currency),
        formatMoneyByCurrency(vat, parsed.currency),
        formatMoneyByCurrency(grand, parsed.currency),
      ].join(','),
    );
  });

  lines.push('');
  lines.push(`Summary (VAT ${String(summary.vatRatePercent)}% ${summary.vatMode}),,,,Currency,Subtotal,VAT,Grand_Total`);
  for (const row of summary.rows) {
    lines.push(
      [
        `Total (${String(row.receiptCount)} receipt(s))`,
        '',
        '',
        '',
        safeCsv(row.currency),
        formatMoneyByCurrency(row.subtotal, row.currency),
        formatMoneyByCurrency(row.vatAmount, row.currency),
        formatMoneyByCurrency(row.grandTotal, row.currency),
      ].join(','),
    );
  }
  return lines.join('\n');
}

/* ============================================================================
 * Top 10 #6: OMR Lowest-Scoring Questions Ranker (For Remedial Worksheet)
 * ============================================================================ */

export interface OmrMissedQuestionStat {
  readonly questionNumber1: number;
  readonly attempts: number;
  readonly missedCount: number;
  readonly missRatePercent: number;
}

/**
 * Top 10 #6: Parses either a per-student OMR results matrix (`Student,Q1,Q2,Q3...` with 0/1/WRONG/CORRECT/✗/✓)
 * OR a question-summary list (`Q1,45%` or `1,WRONG`) and ranks the top-N most-missed questions.
 */
export function rankLowestScoringOmrQuestions(
  omrCsvText: string,
  topN = 3,
): readonly OmrMissedQuestionStat[] {
  const rows = parseCsvRows(omrCsvText);
  if (rows.length === 0) return [];

  const header = rows[0] ?? [];
  const qColIndices: { readonly colIdx: number; readonly qNum: number }[] = [];
  for (let c = 0; c < header.length; c += 1) {
    const cell = normalizeLocalizedDigits((header[c] ?? '').trim());
    const m = /^q?\s*(\d{1,3})$/i.exec(cell);
    if (m !== null) {
      const qNum = Number.parseInt(m[1] ?? '0', 10);
      if (qNum >= 1) qColIndices.push({ colIdx: c, qNum });
    }
  }

  const stats = new Map<number, { attempts: number; missed: number }>();

  if (qColIndices.length >= 2 && rows.length >= 2) {
    // Student-by-question matrix format
    for (let r = 1; r < rows.length; r += 1) {
      const row = rows[r];
      if (row === undefined) continue;
      for (const qc of qColIndices) {
        const rawVal = normalizeLocalizedDigits((row[qc.colIdx] ?? '').trim()).toLowerCase();
        if (rawVal.length === 0) continue;
        const entry = stats.get(qc.qNum) ?? { attempts: 0, missed: 0 };
        entry.attempts += 1;
        if (
          rawVal === '0' ||
          rawVal === 'wrong' ||
          rawVal === 'x' ||
          rawVal === '✗' ||
          rawVal === 'false' ||
          rawVal === 'blank' ||
          rawVal === 'خطأ'
        ) {
          entry.missed += 1;
        }
        stats.set(qc.qNum, entry);
      }
    }
  } else {
    // Line-by-line format e.g. "Q3, 35%" or "3, 12, 20" (qNum, missed, total) or "Q5, WRONG"
    for (const row of rows) {
      const qCell = normalizeLocalizedDigits((row[0] ?? '').trim());
      const qm = /^q?\s*(\d{1,3})$/i.exec(qCell);
      if (qm === null) continue;
      const qNum = Number.parseInt(qm[1] ?? '0', 10);
      if (qNum < 1) continue;
      const val1 = normalizeLocalizedDigits((row[1] ?? '').trim());
      if (val1.endsWith('%')) {
        const correctPct = Math.min(100, Math.max(0, Number.parseFloat(val1.slice(0, -1)) || 0));
        stats.set(qNum, { attempts: 100, missed: Math.round(100 - correctPct) });
      } else if (row.length >= 3) {
        const missed = Math.max(0, Number.parseInt(val1, 10) || 0);
        const attempts = Math.max(1, Number.parseInt(normalizeLocalizedDigits(row[2] ?? '1'), 10) || 1);
        stats.set(qNum, { attempts, missed: Math.min(attempts, missed) });
      } else {
        const low = val1.toLowerCase();
        const entry = stats.get(qNum) ?? { attempts: 0, missed: 0 };
        entry.attempts += 1;
        if (low === '0' || low === 'wrong' || low === 'x' || low === '✗' || low === 'خطأ') {
          entry.missed += 1;
        }
        stats.set(qNum, entry);
      }
    }
  }

  return Array.from(stats.entries())
    .map(([questionNumber1, s]) => ({
      questionNumber1,
      attempts: s.attempts,
      missedCount: s.missed,
      missRatePercent: s.attempts > 0 ? Math.round((s.missed / s.attempts) * 100) : 0,
    }))
    .filter((item) => item.missedCount > 0)
    .sort((a, b) => b.missRatePercent - a.missRatePercent || b.missedCount - a.missedCount || a.questionNumber1 - b.questionNumber1)
    .slice(0, Math.max(1, topN));
}

/* ============================================================================
 * Top 10 #10: Book Spine Width Calculator by Paper GSM & Page Count
 * ============================================================================ */

export type BookPaperStockId =
  | 'uncoated-80'
  | 'cream-90'
  | 'uncoated-100'
  | 'matte-115'
  | 'gloss-150';

export interface BookPaperStockSpec {
  readonly id: BookPaperStockId;
  readonly labelEn: string;
  readonly labelAr: string;
  readonly caliperMmPerLeaf: number; // thickness of 1 sheet (= 2 printed pages)
}

export const BOOK_PAPER_STOCKS: readonly BookPaperStockSpec[] = [
  { id: 'uncoated-80', labelEn: '80 gsm Uncoated Offset (0.105 mm/leaf)', labelAr: 'ورق أوفست 80 جم غير مطلي (0.105 مم/ورقة)', caliperMmPerLeaf: 0.105 },
  { id: 'cream-90', labelEn: '90 gsm Cream Book Bulk (0.130 mm/leaf)', labelAr: 'ورق كتب كريمي 90 جم (0.130 مم/ورقة)', caliperMmPerLeaf: 0.13 },
  { id: 'uncoated-100', labelEn: '100 gsm Uncoated Bond (0.125 mm/leaf)', labelAr: 'ورق أبيض 100 جم غير مطلي (0.125 مم/ورقة)', caliperMmPerLeaf: 0.125 },
  { id: 'matte-115', labelEn: '115 gsm Matte Coated Art (0.105 mm/leaf)', labelAr: 'ورق مطفي 115 جم كوشيه (0.105 مم/ورقة)', caliperMmPerLeaf: 0.105 },
  { id: 'gloss-150', labelEn: '150 gsm Gloss Art (0.120 mm/leaf)', labelAr: 'ورق لامع 150 جم كوشيه (0.120 مم/ورقة)', caliperMmPerLeaf: 0.12 },
];

export interface SpineCalculationResult {
  readonly pageCount: number;
  readonly leafCount: number;
  readonly stockId: BookPaperStockId;
  readonly textBlockMm: number;
  readonly coverBoardAllowanceMm: number;
  readonly totalSpineMm: number;
}

export function calculateBookSpineWidthMm(
  pageCount: number,
  stockId: BookPaperStockId,
  coverBoardMm = 0.4,
): SpineCalculationResult {
  const safePages = Math.max(4, Math.round(pageCount));
  const leafCount = Math.ceil(safePages / 2);
  const stock = BOOK_PAPER_STOCKS.find((s) => s.id === stockId) ?? BOOK_PAPER_STOCKS[0];
  const caliper = stock?.caliperMmPerLeaf ?? 0.105;
  const textBlockMm = Number((leafCount * caliper).toFixed(2));
  const coverBoardAllowanceMm = Number((Math.max(0, coverBoardMm) * 2).toFixed(2));
  const totalSpineMm = Number((textBlockMm + coverBoardAllowanceMm).toFixed(2));

  return {
    pageCount: safePages,
    leafCount,
    stockId,
    textBlockMm,
    coverBoardAllowanceMm,
    totalSpineMm,
  };
}
