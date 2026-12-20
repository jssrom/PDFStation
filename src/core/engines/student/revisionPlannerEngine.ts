import { isUniversityLabModeActive } from '../../utils/preferencesStore';
const MISTAKE_SCHEDULE_KEY = 'pdfstation.mistake.schedule.v1';

export interface MistakeCardItem {
  readonly id: string;
  readonly label: string;
  readonly sourcePageNumber1: number;
  readonly missed: boolean;
  readonly note?: string;
}

export interface MistakeReviewEntry {
  readonly id: string;
  readonly label: string;
  readonly sourcePageNumber1: number;
  readonly reviewTomorrowIso: string;
  readonly reviewNextWeekIso: string;
  readonly note?: string;
}

export interface MistakeReviewSchedule {
  readonly createdAtIso: string;
  readonly totalAttempted: number;
  readonly missedCount: number;
  readonly tomorrowIso: string;
  readonly oneWeekIso: string;
  readonly entries: readonly MistakeReviewEntry[];
  readonly markdownReport: string;
}

function addDaysIso(baseIsoDate: string, days: number): string {
  const parts = baseIsoDate.split('-').map((n) => Number.parseInt(n, 10));
  const y = parts[0] ?? 2026;
  const m = (parts[1] ?? 1) - 1;
  const d = parts[2] ?? 1;
  const dt = new Date(Date.UTC(y, m, d + days));
  return dt.toISOString().slice(0, 10);
}

/**
 * Suggestion 05 (Mistake Review): Rebuilds ONLY missed question/flashcard items
 * into a local spaced-repetition schedule (Tomorrow + 1 Week) linked to each item's source page.
 */
export function buildMistakeReviewSchedule(
  items: readonly MistakeCardItem[],
  baseIsoDate: string,
): MistakeReviewSchedule {
  const tomorrowIso = addDaysIso(baseIsoDate, 1);
  const oneWeekIso = addDaysIso(baseIsoDate, 7);
  const missed = items.filter((item) => item.missed);

  const entries: MistakeReviewEntry[] = missed.map((item) => ({
    id: item.id,
    label: item.label,
    sourcePageNumber1: item.sourcePageNumber1,
    reviewTomorrowIso: tomorrowIso,
    reviewNextWeekIso: oneWeekIso,
    ...(item.note !== undefined && item.note.trim().length > 0 ? { note: item.note.trim() } : {}),
  }));

  const mdLines = [
    `# Mistake-Only Spaced Review Plan (${baseIsoDate})`,
    `- Questions reviewed: **${String(items.length)}** · Missed cards selected: **${String(entries.length)}**`,
    `- Session 1 (Tomorrow): **${tomorrowIso}**`,
    `- Session 2 (+1 Week): **${oneWeekIso}**`,
    '',
    ...(entries.length === 0
      ? ['- ✓ Zero missed items! All cards answered correctly.']
      : entries.map(
          (e, idx) =>
            `- [ ] **#${String(idx + 1)} ${e.label}** — Source: \`p.${String(e.sourcePageNumber1)}\` · Review: ${e.reviewTomorrowIso} & ${e.reviewNextWeekIso}${e.note !== undefined ? ` — _${e.note}_` : ''}`,
        )),
  ];

  return {
    createdAtIso: baseIsoDate,
    totalAttempted: items.length,
    missedCount: entries.length,
    tomorrowIso,
    oneWeekIso,
    entries,
    markdownReport: mdLines.join('\n'),
  };
}

export function saveMistakeScheduleLocally(schedule: MistakeReviewSchedule): void {
  if (typeof window === 'undefined' || isUniversityLabModeActive()) return;
  try {
    window.localStorage.setItem(MISTAKE_SCHEDULE_KEY, JSON.stringify(schedule));
  } catch {
    // Ignore restricted storage
  }
}

export function loadMistakeScheduleLocally(): MistakeReviewSchedule | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(MISTAKE_SCHEDULE_KEY);
    if (raw === null) return null;
    const parsed = JSON.parse(raw) as unknown;
    if (typeof parsed !== 'object' || parsed === null) return null;
    const obj = parsed as Record<string, unknown>;
    if (!Array.isArray(obj['entries']) || typeof obj['tomorrowIso'] !== 'string') return null;
    return parsed as MistakeReviewSchedule;
  } catch {
    return null;
  }
}

export interface PrintBudgetOptionRow {
  readonly slidesPerPage: 2 | 4 | 6;
  readonly physicalSheets: number;
  readonly estimatedCost: number;
  readonly withinBudget: boolean;
  readonly budgetDelta: number; // positive = remaining, negative = over budget
  readonly smallestFontPt: number;
  readonly readability: 'comfortable' | 'compact' | 'tiny-warning';
}

export interface PrintBudgetComparisonInput {
  readonly totalPages: number;
  readonly pricePerSheet: number;
  readonly budgetLimit: number;
  readonly doubleSided: boolean;
  readonly baseFontPt?: number;
}

/**
 * Suggestion 06 (Print Budget Calculator): Compares 2-up, 4-up, and 6-up printing costs
 * against a student's budget and calculates the smallest resulting body font size in pt.
 */
export function calculatePrintBudgetComparison(
  input: PrintBudgetComparisonInput,
): readonly PrintBudgetOptionRow[] {
  const safePages = Math.max(1, Math.round(input.totalPages));
  const safePrice = Math.max(0, input.pricePerSheet);
  const safeBudget = Math.max(0, input.budgetLimit);
  const basePt = Math.max(8, input.baseFontPt ?? 14);

  // Geometric downscale factors on A4 for 2-up (~0.68×), 4-up (~0.48×), and 6-up (~0.37×)
  const specs: readonly { readonly n: 2 | 4 | 6; readonly scale: number }[] = [
    { n: 2, scale: 0.68 },
    { n: 4, scale: 0.48 },
    { n: 6, scale: 0.37 },
  ];

  return specs.map(({ n, scale }) => {
    const faces = Math.ceil(safePages / n);
    const physicalSheets = input.doubleSided ? Math.ceil(faces / 2) : faces;
    const estimatedCost = Number((physicalSheets * safePrice).toFixed(3));
    const budgetDelta = Number((safeBudget - estimatedCost).toFixed(3));
    const smallestFontPt = Number((basePt * scale).toFixed(1));
    const readability: PrintBudgetOptionRow['readability'] =
      smallestFontPt >= 8.5 ? 'comfortable' : smallestFontPt >= 6.5 ? 'compact' : 'tiny-warning';

    return {
      slidesPerPage: n,
      physicalSheets,
      estimatedCost,
      withinBudget: safeBudget <= 0 || estimatedCost <= safeBudget + 1e-6,
      budgetDelta,
      smallestFontPt,
      readability,
    };
  });
}
