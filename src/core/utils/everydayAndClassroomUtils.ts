import { normalizeLocalizedDigits, parseCsvRows } from './csvUtils';
import { neutralizeCsvFormula } from './securityUtils';

/* ============================================================================
 * Roadmap #01 (Everyday): Renew a Form Safely — Compare Two Editions by Field Label
 * ============================================================================ */

export interface FormEditionField {
  readonly name: string;
  readonly label: string;
  readonly kind: 'text' | 'checkbox' | 'dropdown' | 'radio' | 'signature';
  readonly value: string;
}

export type FormRenewalFieldStatus =
  | 'unchanged-copyable'
  | 'signature-fresh-consent'
  | 'changed-or-new'
  | 'removed';

export interface FormRenewalFieldDiff {
  readonly fieldName: string;
  readonly label: string;
  readonly status: FormRenewalFieldStatus;
  readonly oldValue: string;
  readonly proposedValue: string;
  readonly reasonEn: string;
  readonly reasonAr: string;
}

export interface FormRenewalComparison {
  readonly copyableCount: number;
  readonly signatureClearedCount: number;
  readonly changedOrNewCount: number;
  readonly removedCount: number;
  readonly fields: readonly FormRenewalFieldDiff[];
}

const SIGNATURE_OR_CONSENT_RX =
  /(?:sign|signature|consent|agree|declaration|attest|witness|date[\s_-]?signed|توقيع|إقرار|موافقة|تعهد|التوقيع|بصمة)/i;

function normFieldKey(raw: string): string {
  return raw.normalize('NFKC').toLowerCase().replace(/[^a-z0-9\u0600-\u06FF]+/g, '');
}

export function compareFormEditionsForSafeRenewal(
  oldEditionFields: readonly FormEditionField[],
  newEditionFields: readonly FormEditionField[],
): FormRenewalComparison {
  const oldByKey = new Map<string, FormEditionField>();
  for (const f of oldEditionFields) {
    const k = normFieldKey(f.label || f.name);
    if (k.length > 0 && !oldByKey.has(k)) oldByKey.set(k, f);
  }

  const matchedOldKeys = new Set<string>();
  const fields: FormRenewalFieldDiff[] = [];
  let copyableCount = 0;
  let signatureClearedCount = 0;
  let changedOrNewCount = 0;

  for (const nf of newEditionFields) {
    const k = normFieldKey(nf.label || nf.name);
    const old = oldByKey.get(k);
    const isSig = nf.kind === 'signature' || SIGNATURE_OR_CONSENT_RX.test(`${nf.name} ${nf.label}`);

    if (isSig) {
      if (old !== undefined) matchedOldKeys.add(k);
      signatureClearedCount += 1;
      fields.push({
        fieldName: nf.name,
        label: nf.label || nf.name,
        status: 'signature-fresh-consent',
        oldValue: old?.value ?? '',
        proposedValue: '',
        reasonEn: 'Left empty intentionally for fresh signature/consent.',
        reasonAr: 'تُرك فارغاً عمداً لتوقيع وموافقة جديدة.',
      });
      continue;
    }

    if (old !== undefined && old.kind === nf.kind && old.value.trim().length > 0) {
      matchedOldKeys.add(k);
      copyableCount += 1;
      fields.push({
        fieldName: nf.name,
        label: nf.label || nf.name,
        status: 'unchanged-copyable',
        oldValue: old.value,
        proposedValue: old.value,
        reasonEn: 'Unchanged label & field type — safe to copy.',
        reasonAr: 'حقل مطابق تماماً — آمن للنسخ التلقائي.',
      });
    } else {
      if (old !== undefined) matchedOldKeys.add(k);
      changedOrNewCount += 1;
      fields.push({
        fieldName: nf.name,
        label: nf.label || nf.name,
        status: 'changed-or-new',
        oldValue: old?.value ?? '',
        proposedValue: nf.value,
        reasonEn: old === undefined ? 'New field in this edition — review manually.' : 'Field type or content changed — review manually.',
        reasonAr: old === undefined ? 'حقل جديد في هذه النسخة — راجعه يدوياً.' : 'تغيّر نوع الحقل — راجعه يدوياً.',
      });
    }
  }

  let removedCount = 0;
  for (const [k, old] of oldByKey.entries()) {
    if (!matchedOldKeys.has(k)) {
      removedCount += 1;
      fields.push({
        fieldName: old.name,
        label: old.label || old.name,
        status: 'removed',
        oldValue: old.value,
        proposedValue: '',
        reasonEn: 'Removed in the new edition.',
        reasonAr: 'تمت إزالة هذا الحقل في النسخة الجديدة.',
      });
    }
  }

  return { copyableCount, signatureClearedCount, changedOrNewCount, removedCount, fields };
}

/* ============================================================================
 * Roadmap #03 (Everyday): Sort Receipt Dates — Flag Ambiguous Dates (04/05)
 * ============================================================================ */

export interface ReceiptDateCandidate {
  readonly id: string;
  readonly label: string;
  readonly rawDate: string;
  readonly proposedIsoDate: string | null;
  readonly ambiguous: boolean;
  readonly alternativeIsoDate: string | null;
  readonly noteEn: string;
  readonly noteAr: string;
}

export interface ReceiptDateSortResult {
  readonly items: readonly ReceiptDateCandidate[];
  readonly ambiguousCount: number;
  readonly unparsedCount: number;
  readonly readyToSortCleanly: boolean;
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function isValidYmd(y: number, m: number, d: number): boolean {
  if (y < 1990 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

export function analyzeAndSortReceiptDates(
  receipts: readonly { readonly id: string; readonly label: string; readonly rawDate: string }[],
  preferredOrder: 'dmy' | 'mdy' = 'dmy',
  resolvedIsoById: Readonly<Record<string, string>> = {},
): ReceiptDateSortResult {
  const analyzed: ReceiptDateCandidate[] = receipts.map((r) => {
    const manualIso = resolvedIsoById[r.id];
    if (manualIso !== undefined && /^\d{4}-\d{2}-\d{2}$/.test(manualIso)) {
      return {
        id: r.id,
        label: r.label,
        rawDate: r.rawDate,
        proposedIsoDate: manualIso,
        ambiguous: false,
        alternativeIsoDate: null,
        noteEn: `Confirmed as ${manualIso}`,
        noteAr: `مؤكد بتاريخ ${manualIso}`,
      };
    }

    const norm = normalizeLocalizedDigits(r.rawDate.trim());
    // 1. Unambiguous ISO: YYYY-MM-DD or YYYY/MM/DD
    const isoRx = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/.exec(norm);
    if (isoRx !== null) {
      const y = Number.parseInt(isoRx[1] ?? '0', 10);
      const m = Number.parseInt(isoRx[2] ?? '0', 10);
      const d = Number.parseInt(isoRx[3] ?? '0', 10);
      if (isValidYmd(y, m, d)) {
        const iso = `${String(y)}-${pad2(m)}-${pad2(d)}`;
        return {
          id: r.id,
          label: r.label,
          rawDate: r.rawDate,
          proposedIsoDate: iso,
          ambiguous: false,
          alternativeIsoDate: null,
          noteEn: 'Unambiguous ISO date',
          noteAr: 'تاريخ واضح (ISO)',
        };
      }
    }

    // 2. Slash/dash numeric: AA/BB/YYYY or AA/BB/YY or AA/BB
    const numRx = /^(\d{1,2})[-/.](\d{1,2})(?:[-/.](\d{2,4}))?$/.exec(norm);
    if (numRx !== null) {
      const a = Number.parseInt(numRx[1] ?? '0', 10);
      const b = Number.parseInt(numRx[2] ?? '0', 10);
      const rawY = numRx[3];
      const y = rawY === undefined ? new Date().getFullYear() : rawY.length === 2 ? 2000 + Number.parseInt(rawY, 10) : Number.parseInt(rawY, 10);

      const dmyOk = isValidYmd(y, b, a);
      const mdyOk = isValidYmd(y, a, b);

      if (dmyOk && mdyOk && a !== b) {
        const dmyIso = `${String(y)}-${pad2(b)}-${pad2(a)}`;
        const mdyIso = `${String(y)}-${pad2(a)}-${pad2(b)}`;
        const proposed = preferredOrder === 'dmy' ? dmyIso : mdyIso;
        const alt = preferredOrder === 'dmy' ? mdyIso : dmyIso;
        return {
          id: r.id,
          label: r.label,
          rawDate: r.rawDate,
          proposedIsoDate: proposed,
          ambiguous: true,
          alternativeIsoDate: alt,
          noteEn: `Ambiguous date "${r.rawDate}" — could be ${proposed} or ${alt}`,
          noteAr: `تاريخ ملتبس «${r.rawDate}» — يحتمل ${proposed} أو ${alt}`,
        };
      }
      if (dmyOk) {
        const iso = `${String(y)}-${pad2(b)}-${pad2(a)}`;
        return { id: r.id, label: r.label, rawDate: r.rawDate, proposedIsoDate: iso, ambiguous: false, alternativeIsoDate: null, noteEn: 'Parsed as DD/MM/YYYY', noteAr: 'فُسّر كـ يوم/شهر/سنة' };
      }
      if (mdyOk) {
        const iso = `${String(y)}-${pad2(a)}-${pad2(b)}`;
        return { id: r.id, label: r.label, rawDate: r.rawDate, proposedIsoDate: iso, ambiguous: false, alternativeIsoDate: null, noteEn: 'Parsed as MM/DD/YYYY', noteAr: 'فُسّر كـ شهر/يوم/سنة' };
      }
    }

    return {
      id: r.id,
      label: r.label,
      rawDate: r.rawDate,
      proposedIsoDate: null,
      ambiguous: false,
      alternativeIsoDate: null,
      noteEn: 'Unrecognized date format — check receipt',
      noteAr: 'صيغة تاريخ غير معروفة — راجع الإيصال',
    };
  });

  const sorted = [...analyzed].sort((a, b) => {
    if (a.proposedIsoDate === null && b.proposedIsoDate === null) return 0;
    if (a.proposedIsoDate === null) return 1;
    if (b.proposedIsoDate === null) return -1;
    return a.proposedIsoDate.localeCompare(b.proposedIsoDate);
  });

  const ambiguousCount = sorted.filter((x) => x.ambiguous).length;
  const unparsedCount = sorted.filter((x) => x.proposedIsoDate === null).length;

  return {
    items: sorted,
    ambiguousCount,
    unparsedCount,
    readyToSortCleanly: ambiguousCount === 0 && unparsedCount === 0,
  };
}

/* ============================================================================
 * Roadmap #04 (Everyday): Find the Signed Copy (Never Claim Cryptographic Authenticity!)
 * ============================================================================ */

export interface DraftPageSignal {
  readonly pageNumber1: number;
  readonly inkAnnotCount: number;
  readonly filledWidgetCount: number;
  readonly contentByteLength: number;
}

export interface DraftComparisonInput {
  readonly docId: string;
  readonly fileName: string;
  readonly pageCount: number;
  readonly pages: readonly DraftPageSignal[];
}

export interface DraftGroupDiffSummary {
  readonly groupKey: string;
  readonly fileNames: readonly string[];
  readonly candidateWithMostMarks: string;
  readonly differingPages1: readonly number[];
  readonly authenticityDisclaimerEn: string;
  readonly authenticityDisclaimerAr: string;
}

export const PIXEL_SIGNATURE_DISCLAIMER_EN =
  'Visual ink or form differences help locate which draft has handwritten marks, but pixels alone can never prove a signature is legally authentic.';
export const PIXEL_SIGNATURE_DISCLAIMER_AR =
  'اختلافات الحبر أو الحقول تساعد في تحديد النسخة التي تحمل علامات يدوية فقط، ولا تُعدّ بأي حال إثباتاً لأصالة التوقيع أو صحته القانونية.';

export function groupNearIdenticalDrafts(
  drafts: readonly DraftComparisonInput[],
): readonly DraftGroupDiffSummary[] {
  const byPageCount = new Map<number, DraftComparisonInput[]>();
  for (const d of drafts) {
    const arr = byPageCount.get(d.pageCount) ?? [];
    arr.push(d);
    byPageCount.set(d.pageCount, arr);
  }

  const results: DraftGroupDiffSummary[] = [];
  for (const [pageCount, group] of byPageCount.entries()) {
    if (group.length < 2) continue;
    const diffPages = new Set<number>();
    const baseline = group[0];
    if (baseline === undefined) continue;

    let bestDoc = baseline;
    let bestMarkScore = -1;

    for (const d of group) {
      let score = 0;
      for (let p = 0; p < pageCount; p += 1) {
        const bp = baseline.pages[p];
        const cp = d.pages[p];
        if (bp === undefined || cp === undefined) continue;
        score += cp.inkAnnotCount * 10 + cp.filledWidgetCount * 5;
        if (
          cp.inkAnnotCount !== bp.inkAnnotCount ||
          cp.filledWidgetCount !== bp.filledWidgetCount ||
          Math.abs(cp.contentByteLength - bp.contentByteLength) > 64
        ) {
          diffPages.add(p + 1);
          if (cp.contentByteLength > bp.contentByteLength) score += 2;
        }
      }
      if (score > bestMarkScore) {
        bestMarkScore = score;
        bestDoc = d;
      }
    }

    results.push({
      groupKey: `${String(pageCount)}-page drafts (${String(group.length)} files)`,
      fileNames: group.map((g) => g.fileName),
      candidateWithMostMarks: bestDoc.fileName,
      differingPages1: Array.from(diffPages).sort((a, b) => a - b),
      authenticityDisclaimerEn: PIXEL_SIGNATURE_DISCLAIMER_EN,
      authenticityDisclaimerAr: PIXEL_SIGNATURE_DISCLAIMER_AR,
    });
  }
  return results;
}

/* ============================================================================
 * Roadmap #05 (Students): Replay a Solution — Step-by-Step Movable Divider
 * ============================================================================ */

export interface SolutionReplayState {
  readonly steps: readonly string[];
  readonly revealedCount: number; // 0..steps.length
  readonly firstMissedStepIndex0: number | null;
}

export function buildSolutionReplaySteps(rawSolutionText: string): SolutionReplayState {
  const steps = rawSolutionText
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
  return {
    steps,
    revealedCount: steps.length > 0 ? 1 : 0,
    firstMissedStepIndex0: null,
  };
}

export function moveSolutionDivider(state: SolutionReplayState, nextRevealedCount: number): SolutionReplayState {
  const clamped = Math.max(0, Math.min(state.steps.length, Math.round(nextRevealedCount)));
  return { ...state, revealedCount: clamped };
}

export function markFirstMissedSolutionStep(state: SolutionReplayState, stepIndex0: number): SolutionReplayState {
  if (stepIndex0 < 0 || stepIndex0 >= state.steps.length) return state;
  return { ...state, firstMissedStepIndex0: stepIndex0 };
}

/* ============================================================================
 * Roadmap #07 (Students): Refresh Lecture Notes — Exact Match vs Review Queue
 * ============================================================================ */

export interface SlideAnnotationItem {
  readonly oldSlideNumber1: number;
  readonly noteText: string;
}

export interface SlideNoteTransferResult {
  readonly transferred: readonly {
    readonly oldSlideNumber1: number;
    readonly newSlideNumber1: number;
    readonly noteText: string;
  }[];
  readonly reviewQueue: readonly {
    readonly oldSlideNumber1: number;
    readonly bestCandidateNewSlide1: number | null;
    readonly similarityPercent: number;
    readonly noteText: string;
    readonly reasonEn: string;
    readonly reasonAr: string;
  }[];
}

function normSlideKey(raw: string): string {
  return normalizeLocalizedDigits(raw.normalize('NFKC'))
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function tokenJaccard(a: string, b: string): number {
  const setA = new Set(a.split(' ').filter((w) => w.length >= 2));
  const setB = new Set(b.split(' ').filter((w) => w.length >= 2));
  if (setA.size === 0 || setB.size === 0) return 0;
  let inter = 0;
  for (const w of setA) if (setB.has(w)) inter += 1;
  return inter / (setA.size + setB.size - inter);
}

export function matchAnnotatedSlidesToRevisedDeck(
  oldSlideTexts: readonly string[],
  annotations: readonly SlideAnnotationItem[],
  newSlideTexts: readonly string[],
): SlideNoteTransferResult {
  const normNew = newSlideTexts.map(normSlideKey);
  const newIndexByExact = new Map<string, number>();
  normNew.forEach((txt, idx) => {
    if (txt.length > 0 && !newIndexByExact.has(txt)) newIndexByExact.set(txt, idx + 1);
  });

  const transferred: { readonly oldSlideNumber1: number; readonly newSlideNumber1: number; readonly noteText: string }[] = [];
  const reviewQueue: {
    readonly oldSlideNumber1: number;
    readonly bestCandidateNewSlide1: number | null;
    readonly similarityPercent: number;
    readonly noteText: string;
    readonly reasonEn: string;
    readonly reasonAr: string;
  }[] = [];

  for (const ann of annotations) {
    const oldRaw = oldSlideTexts[ann.oldSlideNumber1 - 1] ?? '';
    const oldNorm = normSlideKey(oldRaw);
    const exactNewPage1 = oldNorm.length > 0 ? newIndexByExact.get(oldNorm) : undefined;

    if (exactNewPage1 !== undefined) {
      transferred.push({
        oldSlideNumber1: ann.oldSlideNumber1,
        newSlideNumber1: exactNewPage1,
        noteText: ann.noteText,
      });
    } else {
      let bestPage1: number | null = null;
      let bestSim = 0;
      for (let j = 0; j < normNew.length; j += 1) {
        const sim = tokenJaccard(oldNorm, normNew[j] ?? '');
        if (sim > bestSim) {
          bestSim = sim;
          bestPage1 = j + 1;
        }
      }
      const simPct = Math.round(bestSim * 100);
      reviewQueue.push({
        oldSlideNumber1: ann.oldSlideNumber1,
        bestCandidateNewSlide1: simPct >= 25 ? bestPage1 : null,
        similarityPercent: simPct,
        noteText: ann.noteText,
        reasonEn: simPct >= 25 ? `Slide modified (${String(simPct)}% match to new slide ${String(bestPage1 ?? 0)}) — review before transferring.` : 'No matching slide found in revised deck.',
        reasonAr: simPct >= 25 ? `تغيّرت الشريحة (تطابق ${String(simPct)}% مع الشريحة الجديدة ${String(bestPage1 ?? 0)}) — راجعها قبل النقل.` : 'لم يُعثر على شريحة مطابقة في النسخة المعدّلة.',
      });
    }
  }

  return { transferred, reviewQueue };
}

/* ============================================================================
 * Roadmap #08 (Teachers): Reconcile Returned Scripts Before Marking
 * ============================================================================ */

export interface ScriptReconciliationReport {
  readonly expectedCount: number;
  readonly scannedCount: number;
  readonly matchedCodes: readonly string[];
  readonly duplicateCodes: readonly { readonly code: string; readonly count: number }[];
  readonly missingCodes: readonly string[];
  readonly unexpectedCodes: readonly string[];
  readonly readyToMark: boolean;
  readonly csvReport: string;
}

function parseCodeList(raw: string): readonly string[] {
  return normalizeLocalizedDigits(raw)
    .split(/[\r\n,;،]+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0 && !/^(?:code|id|student|الرمز|الرقم)$/i.test(s));
}

function safeCsv(v: string): string {
  const s = neutralizeCsvFormula(v);
  return s.includes(',') || s.includes('"') || s.includes('\n') ? `"${s.replace(/"/g, '""')}"` : s;
}

export function reconcileReturnedScriptsBatch(
  expectedCodesText: string,
  scannedCodesText: string,
): ScriptReconciliationReport {
  const expectedList = Array.from(new Set(parseCodeList(expectedCodesText)));
  const scannedList = parseCodeList(scannedCodesText);

  const expectedSet = new Set(expectedList.map((c) => c.toUpperCase()));
  const expectedOriginalByKey = new Map(expectedList.map((c) => [c.toUpperCase(), c]));
  const scannedCounts = new Map<string, { original: string; count: number }>();

  for (const sc of scannedList) {
    const key = sc.toUpperCase();
    const cur = scannedCounts.get(key);
    if (cur === undefined) scannedCounts.set(key, { original: sc, count: 1 });
    else cur.count += 1;
  }

  const matchedCodes: string[] = [];
  const duplicateCodes: { readonly code: string; readonly count: number }[] = [];
  const unexpectedCodes: string[] = [];
  const missingCodes: string[] = [];

  for (const [key, entry] of scannedCounts.entries()) {
    if (!expectedSet.has(key)) {
      unexpectedCodes.push(entry.original);
    } else {
      matchedCodes.push(expectedOriginalByKey.get(key) ?? entry.original);
      if (entry.count > 1) {
        duplicateCodes.push({ code: expectedOriginalByKey.get(key) ?? entry.original, count: entry.count });
      }
    }
  }

  for (const [key, orig] of expectedOriginalByKey.entries()) {
    if (!scannedCounts.has(key)) missingCodes.push(orig);
  }

  const csvLines = ['Status,Code,Detail'];
  for (const d of duplicateCodes) csvLines.push(['DUPLICATE', safeCsv(d.code), `Scanned ${String(d.count)} times`].join(','));
  for (const m of missingCodes) csvLines.push(['MISSING', safeCsv(m), 'Expected but not in scanned batch'].join(','));
  for (const u of unexpectedCodes) csvLines.push(['UNEXPECTED', safeCsv(u), 'Found in scanned batch but not in expected roster'].join(','));
  for (const ok of matchedCodes) csvLines.push(['OK', safeCsv(ok), 'Matched'].join(','));

  return {
    expectedCount: expectedList.length,
    scannedCount: scannedList.length,
    matchedCodes,
    duplicateCodes,
    missingCodes,
    unexpectedCodes,
    readyToMark: duplicateCodes.length === 0 && missingCodes.length === 0 && unexpectedCodes.length === 0 && expectedList.length > 0,
    csvReport: csvLines.join('\n'),
  };
}

/* ============================================================================
 * Roadmap #09 (Teachers): Review Misleading Questions (High-Scorer Distractors)
 * ============================================================================ */

export interface MisleadingQuestionFinding {
  readonly questionNumber1: number;
  readonly officialKey: string;
  readonly misleadingDistractor: string;
  readonly highScorersTotal: number;
  readonly highScorersChoseDistractor: number;
  readonly highScorerDistractorPct: number;
  readonly overallCorrectPct: number;
}

export interface ParsedOmrChoiceMatrix {
  readonly answerKey: Readonly<Record<number, string>>;
  readonly students: readonly { readonly code: string; readonly answers: Readonly<Record<number, string>> }[];
  readonly questionNumbers: readonly number[];
}

export function parseOmrChoiceMatrix(
  studentResponsesCsv: string,
  answerKeyText: string,
): ParsedOmrChoiceMatrix {
  const answerKey: Record<number, string> = {};
  const keyTokens = normalizeLocalizedDigits(answerKeyText)
    .split(/[\r\n,;،\s]+/)
    .map((t) => t.trim())
    .filter((t) => t.length > 0);

  let autoIdx = 1;
  for (const tok of keyTokens) {
    const m = /^(?:q)?(\d{1,3})\s*[:=-]\s*([A-E])$/i.exec(tok);
    if (m !== null) {
      const qn = Number.parseInt(m[1] ?? '0', 10);
      if (qn >= 1) answerKey[qn] = (m[2] ?? '').toUpperCase();
    } else if (/^[A-E]$/i.test(tok)) {
      answerKey[autoIdx] = tok.toUpperCase();
      autoIdx += 1;
    }
  }

  const rows = parseCsvRows(studentResponsesCsv);
  if (rows.length < 2) return { answerKey, students: [], questionNumbers: [] };
  const header = rows[0] ?? [];
  const cols: { readonly colIdx: number; readonly qNum: number }[] = [];
  for (let c = 1; c < header.length; c += 1) {
    const m = /^q?\s*(\d{1,3})$/i.exec(normalizeLocalizedDigits((header[c] ?? '').trim()));
    if (m !== null) {
      const qn = Number.parseInt(m[1] ?? '0', 10);
      if (qn >= 1) cols.push({ colIdx: c, qNum: qn });
    }
  }

  const students: { readonly code: string; readonly answers: Readonly<Record<number, string>> }[] = [];
  for (let r = 1; r < rows.length; r += 1) {
    const row = rows[r];
    if (row === undefined) continue;
    const code = (row[0] ?? '').trim();
    if (code.length === 0) continue;
    const answers: Record<number, string> = {};
    for (const col of cols) {
      const val = (row[col.colIdx] ?? '').trim().toUpperCase();
      if (/^[A-E]$/.test(val)) answers[col.qNum] = val;
    }
    students.push({ code, answers });
  }

  return {
    answerKey,
    students,
    questionNumbers: cols.map((c) => c.qNum),
  };
}

export function analyzeMisleadingDistractors(
  studentResponsesCsv: string,
  answerKeyText: string,
  minHighScorerDistractorPct = 25,
): readonly MisleadingQuestionFinding[] {
  const { answerKey, students, questionNumbers } = parseOmrChoiceMatrix(studentResponsesCsv, answerKeyText);
  if (students.length < 3 || questionNumbers.length === 0) return [];

  const scored = students
    .map((s) => {
      let score = 0;
      for (const qn of questionNumbers) {
        const key = answerKey[qn];
        if (key !== undefined && s.answers[qn] === key) score += 1;
      }
      return { student: s, score };
    })
    .sort((a, b) => b.score - a.score);

  const highCount = Math.max(2, Math.ceil(scored.length / 3));
  const highGroup = scored.slice(0, highCount).map((x) => x.student);

  const findings: MisleadingQuestionFinding[] = [];
  for (const qn of questionNumbers) {
    const key = answerKey[qn];
    if (key === undefined) continue;
    let totalCorrect = 0;
    for (const s of students) if (s.answers[qn] === key) totalCorrect += 1;

    const distractorCounts = new Map<string, number>();
    for (const hs of highGroup) {
      const ans = hs.answers[qn];
      if (ans !== undefined && ans !== key) {
        distractorCounts.set(ans, (distractorCounts.get(ans) ?? 0) + 1);
      }
    }

    let topChoice = '';
    let topCount = 0;
    for (const [choice, cnt] of distractorCounts.entries()) {
      if (cnt > topCount) {
        topChoice = choice;
        topCount = cnt;
      }
    }

    const pct = Math.round((topCount / highGroup.length) * 100);
    if (topCount > 0 && pct >= minHighScorerDistractorPct) {
      findings.push({
        questionNumber1: qn,
        officialKey: key,
        misleadingDistractor: topChoice,
        highScorersTotal: highGroup.length,
        highScorersChoseDistractor: topCount,
        highScorerDistractorPct: pct,
        overallCorrectPct: Math.round((totalCorrect / students.length) * 100),
      });
    }
  }

  return findings.sort((a, b) => b.highScorerDistractorPct - a.highScorerDistractorPct);
}

/* ============================================================================
 * Roadmap #10 (Teachers): Preview a Marking Change (Accept Second Answer)
 * ============================================================================ */

export interface MarkingChangeAffectedStudent {
  readonly code: string;
  readonly chosenAnswer: string;
  readonly oldScore: number;
  readonly newScore: number;
  readonly delta: number;
}

export interface MarkingChangeSimulation {
  readonly questionNumber1: number;
  readonly officialKey: string;
  readonly additionalAcceptedChoice: string;
  readonly totalQuestions: number;
  readonly affectedStudents: readonly MarkingChangeAffectedStudent[];
  readonly unaffectedCount: number;
  readonly meanBefore: number;
  readonly meanAfter: number;
}

export function simulateMarkingChange(
  studentResponsesCsv: string,
  answerKeyText: string,
  questionNumber1: number,
  additionalAcceptedChoice: string,
): MarkingChangeSimulation {
  const { answerKey, students, questionNumbers } = parseOmrChoiceMatrix(studentResponsesCsv, answerKeyText);
  const officialKey = answerKey[questionNumber1] ?? '';
  const extraChoice = additionalAcceptedChoice.trim().toUpperCase();
  const affectedStudents: MarkingChangeAffectedStudent[] = [];
  let sumBefore = 0;
  let sumAfter = 0;

  for (const s of students) {
    let oldScore = 0;
    for (const qn of questionNumbers) {
      if (answerKey[qn] !== undefined && s.answers[qn] === answerKey[qn]) oldScore += 1;
    }
    const chosen = s.answers[questionNumber1] ?? '';
    const gainsPoint = extraChoice.length === 1 && extraChoice !== officialKey && chosen === extraChoice;
    const newScore = gainsPoint ? oldScore + 1 : oldScore;
    sumBefore += oldScore;
    sumAfter += newScore;

    if (gainsPoint) {
      affectedStudents.push({
        code: s.code,
        chosenAnswer: chosen,
        oldScore,
        newScore,
        delta: 1,
      });
    }
  }

  const n = Math.max(1, students.length);
  return {
    questionNumber1,
    officialKey,
    additionalAcceptedChoice: extraChoice,
    totalQuestions: questionNumbers.length,
    affectedStudents,
    unaffectedCount: Math.max(0, students.length - affectedStudents.length),
    meanBefore: Number((sumBefore / n).toFixed(2)),
    meanAfter: Number((sumAfter / n).toFixed(2)),
  };
}
