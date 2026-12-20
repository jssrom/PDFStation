import { normalizeLocalizedDigits, parseCsvRows, parseLocalizedNumber } from './csvUtils';
import { neutralizeCsvFormula } from './securityUtils';

function safeCsv(v: string): string {
  const s = neutralizeCsvFormula(v);
  return s.includes(',') || s.includes('"') || s.includes('\n') ? `"${s.replace(/"/g, '""')}"` : s;
}

/* ============================================================================
 * Roadmap #11 (University Lecturers): Moderate a Sample
 * Repeatable seeded blind sample across grade bands + ALL boundary-adjacent scripts
 * ============================================================================ */

export interface ModerationScriptEntry {
  readonly code: string;
  readonly scorePercent: number;
}

export interface SelectedModerationScript {
  readonly code: string;
  readonly scorePercent: number;
  readonly bandLabel: string;
  readonly selectionReason: 'boundary-adjacent' | 'band-sample';
  readonly nearBoundaryValue: number | null;
}

export interface BlindModerationSampleResult {
  readonly seed: string;
  readonly totalScripts: number;
  readonly boundaries: readonly number[];
  readonly boundaryMargin: number;
  readonly selected: readonly SelectedModerationScript[];
  readonly boundaryIncludedCount: number;
  readonly bandSampledCount: number;
  readonly methodologyNoteEn: string;
  readonly methodologyNoteAr: string;
}

function hashSeedToUint32(seed: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < seed.length; i += 1) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h || 1;
}

function nextDeterministicRand(state: { value: number }): number {
  let t = (state.value += 0x6d2b79f5);
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

function classifyGradeBand(score: number, boundaries: readonly number[]): string {
  const sorted = [...boundaries].sort((a, b) => a - b);
  for (let i = 0; i < sorted.length; i += 1) {
    const b = sorted[i];
    if (b !== undefined && score < b) {
      const prev = i === 0 ? 0 : (sorted[i - 1] ?? 0);
      return i === 0 ? `< ${String(b)}%` : `${String(prev)}–${String(b - 1)}%`;
    }
  }
  const top = sorted.at(-1) ?? 70;
  return `>= ${String(top)}%`;
}

export function parseModerationScriptsCsv(rawCsv: string): readonly ModerationScriptEntry[] {
  const rows = parseCsvRows(rawCsv);
  const out: ModerationScriptEntry[] = [];
  for (let i = 0; i < rows.length; i += 1) {
    const row = rows[i];
    if (row === undefined || row.length < 2) continue;
    const code = (row[0] ?? '').trim();
    const score = parseLocalizedNumber(row[1] ?? '');
    if (code.length === 0 || score === null) continue;
    out.push({ code, scorePercent: Math.max(0, Math.min(100, score)) });
  }
  return out;
}

export function drawBlindModerationSample(
  scripts: readonly ModerationScriptEntry[],
  options: {
    readonly seed: string;
    readonly perBandTarget?: number;
    readonly boundaries?: readonly number[];
    readonly boundaryMargin?: number;
  },
): BlindModerationSampleResult {
  const boundaries = options.boundaries ?? [50, 60, 70, 80];
  const boundaryMargin = Math.max(0, Math.min(5, options.boundaryMargin ?? 2));
  const perBandTarget = Math.max(1, Math.min(10, Math.round(options.perBandTarget ?? 2)));
  const cleanSeed = options.seed.trim() || 'MOD-2026';

  const selectedMap = new Map<string, SelectedModerationScript>();

  // 1. Mandatory pass: include EVERY script within ±boundaryMargin of any grade boundary
  for (const s of scripts) {
    let closestBoundary: number | null = null;
    for (const b of boundaries) {
      if (Math.abs(s.scorePercent - b) <= boundaryMargin + 1e-9) {
        closestBoundary = b;
        break;
      }
    }
    if (closestBoundary !== null) {
      selectedMap.set(s.code, {
        code: s.code,
        scorePercent: s.scorePercent,
        bandLabel: classifyGradeBand(s.scorePercent, boundaries),
        selectionReason: 'boundary-adjacent',
        nearBoundaryValue: closestBoundary,
      });
    }
  }

  // 2. Stratified repeatable pass across grade bands using seeded Fisher-Yates shuffle
  const byBand = new Map<string, ModerationScriptEntry[]>();
  for (const s of scripts) {
    if (selectedMap.has(s.code)) continue;
    const band = classifyGradeBand(s.scorePercent, boundaries);
    const list = byBand.get(band) ?? [];
    list.push(s);
    byBand.set(band, list);
  }

  const prngState = { value: hashSeedToUint32(cleanSeed) };
  const sortedBands = Array.from(byBand.keys()).sort();
  for (const band of sortedBands) {
    const pool = [...(byBand.get(band) ?? [])].sort((a, b) => a.code.localeCompare(b.code));
    for (let i = pool.length - 1; i > 0; i -= 1) {
      const j = Math.floor(nextDeterministicRand(prngState) * (i + 1));
      const tmp = pool[i];
      const swap = pool[j];
      if (tmp !== undefined && swap !== undefined) {
        pool[i] = swap;
        pool[j] = tmp;
      }
    }
    for (const pick of pool.slice(0, perBandTarget)) {
      selectedMap.set(pick.code, {
        code: pick.code,
        scorePercent: pick.scorePercent,
        bandLabel: band,
        selectionReason: 'band-sample',
        nearBoundaryValue: null,
      });
    }
  }

  const selected = Array.from(selectedMap.values()).sort((a, b) => a.scorePercent - b.scorePercent || a.code.localeCompare(b.code));
  const boundaryIncludedCount = selected.filter((x) => x.selectionReason === 'boundary-adjacent').length;
  const bandSampledCount = selected.filter((x) => x.selectionReason === 'band-sample').length;

  return {
    seed: cleanSeed,
    totalScripts: scripts.length,
    boundaries,
    boundaryMargin,
    selected,
    boundaryIncludedCount,
    bandSampledCount,
    methodologyNoteEn: `Seed "${cleanSeed}": included all ${String(boundaryIncludedCount)} script(s) within ±${String(boundaryMargin)}% of grade boundaries (${boundaries.join(', ')}) plus ${String(bandSampledCount)} deterministic stratified band sample(s) (up to ${String(perBandTarget)}/band).`,
    methodologyNoteAr: `بذرة العينة «${cleanSeed}»: شملت جميع الأوراق القريبة من حدود التقدير (±${String(boundaryMargin)}% عند ${boundaries.join('، ')}) وعددها ${String(boundaryIncludedCount)}، بالإضافة إلى ${String(bandSampledCount)} ورقة عشوائية قابلة للتكرار عبر فئات الدرجات.`,
  };
}

export function exportModerationSampleAuditCsv(result: BlindModerationSampleResult): string {
  const lines = [
    `# Moderation Sample Audit | Seed=${safeCsv(result.seed)} | ${safeCsv(result.methodologyNoteEn)}`,
    'Code,Score_Percent,Grade_Band,Selection_Reason,Near_Boundary',
  ];
  for (const s of result.selected) {
    lines.push(
      [
        safeCsv(s.code),
        String(s.scorePercent),
        safeCsv(s.bandLabel),
        s.selectionReason,
        s.nearBoundaryValue !== null ? String(s.nearBoundaryValue) : '',
      ].join(','),
    );
  }
  return lines.join('\n');
}

/* ============================================================================
 * Roadmap #12 (University Lecturers): Audit a Lab Report
 * Page-linked observations tagged for missing units, uncertainty & calibration
 * ============================================================================ */

export type LabAuditCriterion = 'missing-units' | 'missing-uncertainty' | 'missing-calibration' | 'other';

export interface LabReportObservation {
  readonly id: string;
  readonly pageNumber1: number;
  readonly criterion: LabAuditCriterion;
  readonly observationText: string;
}

export interface LabAuditGroupedSummary {
  readonly totalTags: number;
  readonly countsByCriterion: Readonly<Record<LabAuditCriterion, number>>;
  readonly markdownReport: string;
  readonly csvReport: string;
}

const LAB_CRITERION_LABELS: Readonly<Record<LabAuditCriterion, { readonly en: string; readonly ar: string }>> = {
  'missing-units': { en: 'Missing / Incorrect Units', ar: 'وحدات قياس مفقودة أو غير صحيحة' },
  'missing-uncertainty': { en: 'Missing Error / Uncertainty Analysis', ar: 'غياب تحليل الخطأ واللايقين' },
  'missing-calibration': { en: 'Missing Calibration Evidence', ar: 'غياب دليل معايرة الأجهزة' },
  other: { en: 'General Lab Method Note', ar: 'ملاحظة منهجية عامة' },
};

export function buildLabReportAuditExport(
  reportTitle: string,
  observations: readonly LabReportObservation[],
): LabAuditGroupedSummary {
  const counts: Record<LabAuditCriterion, number> = {
    'missing-units': 0,
    'missing-uncertainty': 0,
    'missing-calibration': 0,
    other: 0,
  };
  const byCrit = new Map<LabAuditCriterion, LabReportObservation[]>();
  for (const obs of observations) {
    counts[obs.criterion] += 1;
    const arr = byCrit.get(obs.criterion) ?? [];
    arr.push(obs);
    byCrit.set(obs.criterion, arr);
  }

  const mdLines = [`# Lab Report Audit — ${reportTitle || 'Untitled Lab Report'}`, ''];
  const csvLines = ['Criterion,Page,Observation'];
  const order: readonly LabAuditCriterion[] = ['missing-units', 'missing-uncertainty', 'missing-calibration', 'other'];

  for (const crit of order) {
    const list = (byCrit.get(crit) ?? []).sort((a, b) => a.pageNumber1 - b.pageNumber1);
    if (list.length === 0) continue;
    const label = LAB_CRITERION_LABELS[crit].en;
    mdLines.push(`## ${label} (${String(list.length)})`);
    for (const item of list) {
      mdLines.push(`- **Page ${String(item.pageNumber1)}:** ${item.observationText}`);
      csvLines.push([safeCsv(label), String(item.pageNumber1), safeCsv(item.observationText)].join(','));
    }
    mdLines.push('');
  }

  return {
    totalTags: observations.length,
    countsByCriterion: counts,
    markdownReport: mdLines.join('\n'),
    csvReport: csvLines.join('\n'),
  };
}

/* ============================================================================
 * Roadmap #14 (University Lecturers): Track Revised Submissions
 * Pair resubmissions with earlier feedback & mark Addressed vs Unresolved
 * ============================================================================ */

export type RevisionResolutionStatus = 'pending' | 'addressed' | 'unresolved';

export interface RevisionFeedbackPair {
  readonly id: string;
  readonly pageNumber1: number;
  readonly earlierFeedbackNote: string;
  readonly changedPassageExcerpt: string;
  readonly status: RevisionResolutionStatus;
  readonly assessorComment: string;
}

export interface RevisedSubmissionSummary {
  readonly totalItems: number;
  readonly addressedCount: number;
  readonly unresolvedCount: number;
  readonly pendingCount: number;
  readonly readyToApprove: boolean;
  readonly csvReport: string;
}

export function summarizeRevisedSubmissionTracker(
  pairs: readonly RevisionFeedbackPair[],
): RevisedSubmissionSummary {
  const addressedCount = pairs.filter((p) => p.status === 'addressed').length;
  const unresolvedCount = pairs.filter((p) => p.status === 'unresolved').length;
  const pendingCount = pairs.filter((p) => p.status === 'pending').length;

  const csvLines = ['Page,Status,Earlier_Feedback,Changed_Passage,Assessor_Comment'];
  for (const p of pairs) {
    csvLines.push(
      [
        String(p.pageNumber1),
        p.status,
        safeCsv(p.earlierFeedbackNote),
        safeCsv(p.changedPassageExcerpt),
        safeCsv(p.assessorComment),
      ].join(','),
    );
  }

  return {
    totalItems: pairs.length,
    addressedCount,
    unresolvedCount,
    pendingCount,
    readyToApprove: pairs.length > 0 && unresolvedCount === 0 && pendingCount === 0,
    csvReport: csvLines.join('\n'),
  };
}

/* ============================================================================
 * Roadmap #15 (University Lecturers): Check Assessment Load
 * Import schedules from modules, visualize deadline clusters by cohort & flag dates
 * ============================================================================ */

export interface ModuleAssessmentEntry {
  readonly moduleCode: string;
  readonly cohort: string;
  readonly title: string;
  readonly dueDateIso: string;
  readonly weightPercent: number;
}

export interface CohortDeadlineCluster {
  readonly cohort: string;
  readonly windowStartIso: string;
  readonly windowEndIso: string;
  readonly entries: readonly ModuleAssessmentEntry[];
  readonly totalWeightPercent: number;
  readonly flaggedForReview: boolean;
  readonly reasonEn: string;
  readonly reasonAr: string;
}

export interface AssessmentLoadAnalysis {
  readonly totalEntries: number;
  readonly cohorts: readonly string[];
  readonly clusters: readonly CohortDeadlineCluster[];
  readonly flaggedClusters: readonly CohortDeadlineCluster[];
  readonly csvReport: string;
}

function parseIsoDateMs(raw: string): number | null {
  const clean = normalizeLocalizedDigits(raw.trim());
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(clean);
  if (m === null) return null;
  const y = Number.parseInt(m[1] ?? '0', 10);
  const mo = Number.parseInt(m[2] ?? '0', 10);
  const d = Number.parseInt(m[3] ?? '0', 10);
  const ms = Date.UTC(y, mo - 1, d);
  const dt = new Date(ms);
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d ? ms : null;
}

export function parseAssessmentScheduleCsv(rawCsv: string): readonly ModuleAssessmentEntry[] {
  const rows = parseCsvRows(rawCsv);
  const out: ModuleAssessmentEntry[] = [];
  for (const row of rows) {
    if (row.length < 4) continue;
    const moduleCode = (row[0] ?? '').trim();
    const cohort = (row[1] ?? '').trim();
    const title = (row[2] ?? '').trim();
    const dueDateIso = normalizeLocalizedDigits((row[3] ?? '').trim());
    if (parseIsoDateMs(dueDateIso) === null) continue;
    const weight = parseLocalizedNumber(row[4] ?? '0') ?? 0;
    out.push({
      moduleCode,
      cohort: cohort || 'Cohort-1',
      title: title || 'Assessment',
      dueDateIso,
      weightPercent: Math.max(0, Math.min(100, weight)),
    });
  }
  return out;
}

export function analyzeCohortAssessmentLoad(
  entries: readonly ModuleAssessmentEntry[],
  windowDays = 7,
  maxItemsPerWindow = 2,
  maxWeightPerWindow = 40,
): AssessmentLoadAnalysis {
  const byCohort = new Map<string, { readonly entry: ModuleAssessmentEntry; readonly ms: number }[]>();
  for (const e of entries) {
    const ms = parseIsoDateMs(e.dueDateIso);
    if (ms === null) continue;
    const list = byCohort.get(e.cohort) ?? [];
    list.push({ entry: e, ms });
    byCohort.set(e.cohort, list);
  }

  const windowMs = Math.max(1, windowDays) * 86_400_000;
  const clusters: CohortDeadlineCluster[] = [];

  for (const [cohort, items] of byCohort.entries()) {
    const sorted = [...items].sort((a, b) => a.ms - b.ms);
    let idx = 0;
    while (idx < sorted.length) {
      const start = sorted[idx];
      if (start === undefined) break;
      const bucket: ModuleAssessmentEntry[] = [start.entry];
      let endIso = start.entry.dueDateIso;
      let j = idx + 1;
      while (j < sorted.length) {
        const cand = sorted[j];
        if (cand !== undefined && cand.ms - start.ms <= windowMs) {
          bucket.push(cand.entry);
          endIso = cand.entry.dueDateIso;
          j += 1;
        } else {
          break;
        }
      }
      const totalWeight = Number(bucket.reduce((s, x) => s + x.weightPercent, 0).toFixed(1));
      const flagged = bucket.length > maxItemsPerWindow || totalWeight >= maxWeightPerWindow;
      clusters.push({
        cohort,
        windowStartIso: start.entry.dueDateIso,
        windowEndIso: endIso,
        entries: bucket,
        totalWeightPercent: totalWeight,
        flaggedForReview: flagged,
        reasonEn: flagged
          ? `${String(bucket.length)} deadlines (${String(totalWeight)}% weight) within ${String(windowDays)} days — review schedule.`
          : `${String(bucket.length)} deadline(s) (${String(totalWeight)}% weight) — balanced.`,
        reasonAr: flagged
          ? `تكدّس ${String(bucket.length)} مواعيد تسليم (بوزن ${String(totalWeight)}%) خلال ${String(windowDays)} أيام — يُنصح بالمراجعة اليدوية.`
          : `${String(bucket.length)} تسليم (${String(totalWeight)}%) — متوازن.`,
      });
      idx = j;
    }
  }

  const flaggedClusters = clusters.filter((c) => c.flaggedForReview);
  const csvLines = ['Cohort,Window_Start,Window_End,Count,Total_Weight_Pct,Flagged,Modules'];
  for (const c of clusters) {
    csvLines.push(
      [
        safeCsv(c.cohort),
        c.windowStartIso,
        c.windowEndIso,
        String(c.entries.length),
        String(c.totalWeightPercent),
        c.flaggedForReview ? 'REVIEW' : 'OK',
        safeCsv(c.entries.map((e) => `${e.moduleCode}:${e.title}`).join('; ')),
      ].join(','),
    );
  }

  return {
    totalEntries: entries.length,
    cohorts: Array.from(byCohort.keys()).sort(),
    clusters,
    flaggedClusters,
    csvReport: csvLines.join('\n'),
  };
}

/* ============================================================================
 * Roadmap #16 (University Lecturers): Trace a Course Reader
 * Attach reuse permission + expiry date to each excerpt & flag missing/expired
 * ============================================================================ */

export interface CourseReaderExcerptPermission {
  readonly id: string;
  readonly title: string;
  readonly sourceCitation: string;
  readonly reusePermission: string;
  readonly expiryDateIso: string; // YYYY-MM-DD or ''
}

export type ReaderPermissionStatus = 'valid' | 'expiring-soon' | 'expired' | 'missing-permission' | 'missing-expiry';

export interface CourseReaderPermissionAuditItem {
  readonly id: string;
  readonly title: string;
  readonly status: ReaderPermissionStatus;
  readonly expiryDateIso: string;
  readonly detailEn: string;
  readonly detailAr: string;
}

export interface CourseReaderPermissionAudit {
  readonly termStartIso: string;
  readonly totalExcerpts: number;
  readonly validCount: number;
  readonly expiredCount: number;
  readonly missingCount: number;
  readonly expiringSoonCount: number;
  readonly readyToAssemble: boolean;
  readonly items: readonly CourseReaderPermissionAuditItem[];
}

export function auditCourseReaderPermissions(
  excerpts: readonly CourseReaderExcerptPermission[],
  termStartIso: string,
): CourseReaderPermissionAudit {
  const refMs = parseIsoDateMs(termStartIso) ?? Date.now();
  const soonWindowMs = 30 * 86_400_000;
  const items: CourseReaderPermissionAuditItem[] = [];

  for (const ex of excerpts) {
    const perm = ex.reusePermission.trim();
    const expStr = ex.expiryDateIso.trim();
    const expMs = parseIsoDateMs(expStr);

    if (perm.length === 0) {
      items.push({
        id: ex.id,
        title: ex.title,
        status: 'missing-permission',
        expiryDateIso: expStr,
        detailEn: 'Missing reuse permission / licence record.',
        detailAr: 'إذن إعادة الاستخدام مفقود.',
      });
      continue;
    }
    if (expMs === null) {
      items.push({
        id: ex.id,
        title: ex.title,
        status: 'missing-expiry',
        expiryDateIso: expStr,
        detailEn: 'Missing or invalid permission expiry date (use YYYY-MM-DD).',
        detailAr: 'تاريخ انتهاء الإذن مفقود أو غير صالح (YYYY-MM-DD).',
      });
      continue;
    }
    if (expMs < refMs) {
      items.push({
        id: ex.id,
        title: ex.title,
        status: 'expired',
        expiryDateIso: expStr,
        detailEn: `Permission expired on ${expStr} (before term start ${termStartIso}).`,
        detailAr: `انتهى الإذن بتاريخ ${expStr} (قبل بداية الفصل ${termStartIso}).`,
      });
    } else if (expMs - refMs <= soonWindowMs) {
      items.push({
        id: ex.id,
        title: ex.title,
        status: 'expiring-soon',
        expiryDateIso: expStr,
        detailEn: `Permission expires soon (${expStr}) — renew before term ends.`,
        detailAr: `ينتهي الإذن قريباً (${expStr}) — يُنصح بتجديده.`,
      });
    } else {
      items.push({
        id: ex.id,
        title: ex.title,
        status: 'valid',
        expiryDateIso: expStr,
        detailEn: `Valid until ${expStr}.`,
        detailAr: `صالح حتى ${expStr}.`,
      });
    }
  }

  const validCount = items.filter((i) => i.status === 'valid').length;
  const expiredCount = items.filter((i) => i.status === 'expired').length;
  const missingCount = items.filter((i) => i.status === 'missing-permission' || i.status === 'missing-expiry').length;
  const expiringSoonCount = items.filter((i) => i.status === 'expiring-soon').length;

  return {
    termStartIso,
    totalExcerpts: excerpts.length,
    validCount,
    expiredCount,
    missingCount,
    expiringSoonCount,
    readyToAssemble: excerpts.length > 0 && expiredCount === 0 && missingCount === 0,
    items,
  };
}
