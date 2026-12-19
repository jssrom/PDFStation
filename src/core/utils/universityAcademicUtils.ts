import { normalizeLocalizedDigits, parseCsvRows } from './csvUtils';
import { neutralizeCsvFormula } from './securityUtils';

/* ============================================================================
 * Suggestion 11: Course Learning Outcomes (CLO) Coverage Matrix
 * ============================================================================ */

export interface CloSyllabusTarget {
  readonly cloCode: string; // e.g. "CLO-1"
  readonly description?: string;
  readonly targetPercent: number; // e.g. 30
}

export interface CloQuestionLink {
  readonly questionId: string;
  readonly cloCode: string;
  readonly points: number;
}

export interface CloCoverageRow {
  readonly cloCode: string;
  readonly description: string;
  readonly targetPercent: number;
  readonly measuredPoints: number;
  readonly measuredPercent: number;
  readonly deltaPercent: number;
  readonly questionCount: number;
  readonly status: 'unmeasured' | 'under-represented' | 'aligned' | 'over-represented';
}

export interface CloCoverageMatrixReport {
  readonly totalMeasuredPoints: number;
  readonly rows: readonly CloCoverageRow[];
  readonly unmeasuredClos: readonly string[];
  readonly unmappedQuestionIds: readonly string[];
  readonly markdownReport: string;
}

/**
 * Parses concise syllabus CLO target input like "CLO-1:30, CLO-2:40, CLO-3:30"
 * or newline-separated "CLO-1,30,Analyze circuits".
 */
export function parseCloTargetsText(raw: string): readonly CloSyllabusTarget[] {
  const norm = normalizeLocalizedDigits(raw).trim();
  if (norm.length === 0) return [];
  const tokens = norm.includes('\n') ? norm.split('\n') : norm.split(/[,،;]+/);
  const out: CloSyllabusTarget[] = [];
  const seen = new Set<string>();

  for (const tok of tokens) {
    const clean = tok.trim();
    if (clean.length === 0) continue;
    const m = /^([A-Za-z0-9\u0600-\u06FF_-]+)\s*[:=,\t]\s*(\d+(?:\.\d+)?)\s*%?(?:\s*[:=,\t-]\s*(.+))?$/.exec(clean);
    if (m === null) continue;
    const code = (m[1] ?? '').trim().toUpperCase();
    const pct = Number.parseFloat(m[2] ?? '0');
    const desc = (m[3] ?? '').trim();
    if (code.length === 0 || !Number.isFinite(pct) || pct < 0 || seen.has(code)) continue;
    seen.add(code);
    out.push({ cloCode: code, targetPercent: pct, ...(desc.length > 0 ? { description: desc } : {}) });
  }
  return out;
}

/**
 * Suggestion 11: Links exam questions to CLOs and weights, compares measured exam percentages
 * against course syllabus target percentages, and explicitly flags unmeasured CLOs.
 */
export function evaluateCloCoverageMatrix(
  questions: readonly CloQuestionLink[],
  syllabusTargets: readonly CloSyllabusTarget[],
  tolerancePct = 5,
): CloCoverageMatrixReport {
  const totalMeasuredPoints = questions.reduce((sum, q) => sum + Math.max(0, q.points), 0);
  const pointsByClo = new Map<string, number>();
  const countByClo = new Map<string, number>();
  const targetCodes = new Set(syllabusTargets.map((t) => t.cloCode.trim().toUpperCase()));
  const unmappedQuestionIds: string[] = [];

  for (const q of questions) {
    const code = q.cloCode.trim().toUpperCase();
    if (code.length === 0 || (targetCodes.size > 0 && !targetCodes.has(code))) {
      unmappedQuestionIds.push(q.questionId);
    }
    if (code.length > 0) {
      pointsByClo.set(code, (pointsByClo.get(code) ?? 0) + Math.max(0, q.points));
      countByClo.set(code, (countByClo.get(code) ?? 0) + 1);
    }
  }

  const rows: CloCoverageRow[] = syllabusTargets.map((target) => {
    const code = target.cloCode.trim().toUpperCase();
    const measuredPoints = Number((pointsByClo.get(code) ?? 0).toFixed(2));
    const questionCount = countByClo.get(code) ?? 0;
    const measuredPercent =
      totalMeasuredPoints > 0 ? Number(((measuredPoints / totalMeasuredPoints) * 100).toFixed(1)) : 0;
    const deltaPercent = Number((measuredPercent - target.targetPercent).toFixed(1));

    let status: CloCoverageRow['status'];
    if (measuredPoints <= 0) {
      status = 'unmeasured';
    } else if (deltaPercent < -tolerancePct) {
      status = 'under-represented';
    } else if (deltaPercent > tolerancePct) {
      status = 'over-represented';
    } else {
      status = 'aligned';
    }

    return {
      cloCode: code,
      description: target.description ?? '',
      targetPercent: target.targetPercent,
      measuredPoints,
      measuredPercent,
      deltaPercent,
      questionCount,
      status,
    };
  });

  const unmeasuredClos = rows.filter((r) => r.status === 'unmeasured').map((r) => r.cloCode);
  const mdLines = [
    `# Course Learning Outcomes (CLO) Coverage Matrix`,
    `- Total Exam Points: **${String(Number(totalMeasuredPoints.toFixed(2)))}**`,
    `- Unmeasured CLOs: **${unmeasuredClos.length > 0 ? unmeasuredClos.join(', ') : 'None (all measured)'}**`,
    '',
    '| CLO | Syllabus Target (%) | Measured Pts | Measured (%) | Delta (%) | Status |',
    '| --- | ---: | ---: | ---: | ---: | --- |',
    ...rows.map(
      (r) =>
        `| ${r.cloCode} | ${String(r.targetPercent)}% | ${String(r.measuredPoints)} | ${String(r.measuredPercent)}% | ${r.deltaPercent > 0 ? '+' : ''}${String(r.deltaPercent)}% | ${r.status} |`,
    ),
  ];

  return {
    totalMeasuredPoints: Number(totalMeasuredPoints.toFixed(2)),
    rows,
    unmeasuredClos,
    unmappedQuestionIds,
    markdownReport: mdLines.join('\n'),
  };
}

/* ============================================================================
 * Suggestion 12: Item-Level Inter-Rater Moderation Log
 * ============================================================================ */

export interface ItemModerationDecision {
  readonly agreedScore: number;
  readonly arbitrationReason: string;
  readonly approvedDateIso: string;
  readonly arbitratorName?: string;
}

export interface ItemModerationRow {
  readonly key: string; // `${code}::${criterion}`
  readonly studentCode: string;
  readonly criterion: string;
  readonly scoreA: number | null;
  readonly scoreB: number | null;
  readonly diff: number | null;
  readonly status: 'agreed' | 'discrepancy' | 'missing-a' | 'missing-b';
  readonly decision?: ItemModerationDecision;
}

export interface ItemLevelModerationLog {
  readonly totalItems: number;
  readonly discrepancyCount: number;
  readonly resolvedCount: number;
  readonly unresolvedCount: number;
  readonly rows: readonly ItemModerationRow[];
}

function parseCriterionScoresCsv(csv: string): ReadonlyMap<string, { readonly code: string; readonly criterion: string; readonly score: number }> {
  const map = new Map<string, { readonly code: string; readonly criterion: string; readonly score: number }>();
  const rows = parseCsvRows(csv);
  for (let i = 0; i < rows.length; i += 1) {
    const r = rows[i];
    if (r === undefined || r.length < 2) continue;
    const rawCode = (r[0] ?? '').trim();
    if (i === 0 && /^(?:code|student|id|الكود|الرمز)$/i.test(rawCode)) continue;
    const criterion = r.length >= 3 ? (r[1] ?? '').trim() || 'Overall' : 'Overall';
    const rawScore = normalizeLocalizedDigits((r.length >= 3 ? r[2] : r[1]) ?? '').trim();
    const score = Number.parseFloat(rawScore);
    if (rawCode.length === 0 || !Number.isFinite(score)) continue;
    const key = `${rawCode.toUpperCase()}::${criterion.toLowerCase()}`;
    map.set(key, { code: rawCode, criterion, score });
  }
  return map;
}

/**
 * Suggestion 12: Extends inter-rater moderation to rubric item-level discrepancies,
 * attaching each arbitration decision, justification reason, and approval date.
 */
export function buildItemLevelModerationLog(
  markerACsv: string,
  markerBCsv: string,
  tolerancePoints: number,
  decisionsByKey: Readonly<Record<string, ItemModerationDecision>> = {},
): ItemLevelModerationLog {
  const mapA = parseCriterionScoresCsv(markerACsv);
  const mapB = parseCriterionScoresCsv(markerBCsv);
  const allKeys = Array.from(new Set([...mapA.keys(), ...mapB.keys()])).sort();
  const safeTol = Math.max(0, tolerancePoints);

  const rows: ItemModerationRow[] = allKeys.map((key) => {
    const a = mapA.get(key);
    const b = mapB.get(key);
    const studentCode = a?.code ?? b?.code ?? key.split('::')[0] ?? '';
    const criterion = a?.criterion ?? b?.criterion ?? key.split('::')[1] ?? 'Overall';
    const scoreA = a?.score ?? null;
    const scoreB = b?.score ?? null;
    const diff = scoreA !== null && scoreB !== null ? Number(Math.abs(scoreA - scoreB).toFixed(2)) : null;

    let status: ItemModerationRow['status'];
    if (scoreA === null) status = 'missing-a';
    else if (scoreB === null) status = 'missing-b';
    else if (diff !== null && diff > safeTol + 1e-6) status = 'discrepancy';
    else status = 'agreed';

    const decision = decisionsByKey[key];
    return {
      key,
      studentCode,
      criterion,
      scoreA,
      scoreB,
      diff,
      status,
      ...(decision !== undefined ? { decision } : {}),
    };
  });

  const needsAction = rows.filter((r) => r.status !== 'agreed');
  const resolvedCount = needsAction.filter(
    (r) =>
      r.decision !== undefined &&
      r.decision.arbitrationReason.trim().length > 0 &&
      r.decision.approvedDateIso.trim().length > 0,
  ).length;

  return {
    totalItems: rows.length,
    discrepancyCount: needsAction.length,
    resolvedCount,
    unresolvedCount: needsAction.length - resolvedCount,
    rows,
  };
}

function escapeCsvField(v: string): string {
  const safe = neutralizeCsvFormula(v);
  return safe.includes(',') || safe.includes('"') || safe.includes('\n')
    ? `"${safe.replace(/"/g, '""')}"`
    : safe;
}

export function exportItemModerationLogCsv(log: ItemLevelModerationLog): string {
  const header = 'Code,Criterion,Marker_A,Marker_B,Delta,Status,Agreed_Score,Arbitration_Reason,Approval_Date,Arbitrator';
  const body = log.rows.map((r) =>
    [
      r.studentCode,
      r.criterion,
      r.scoreA !== null ? String(r.scoreA) : '',
      r.scoreB !== null ? String(r.scoreB) : '',
      r.diff !== null ? String(r.diff) : '',
      r.status,
      r.decision !== undefined ? String(r.decision.agreedScore) : '',
      r.decision?.arbitrationReason ?? '',
      r.decision?.approvedDateIso ?? '',
      r.decision?.arbitratorName ?? '',
    ]
      .map(escapeCsvField)
      .join(','),
  );
  return [header, ...body].join('\n');
}

/* ============================================================================
 * Suggestion 16: Figures & Tables Cross-Reference Audit
 * ============================================================================ */

export type VisualElementKind = 'figure' | 'table';

export interface CaptionedElement {
  readonly kind: VisualElementKind;
  readonly numberLabel: string; // e.g. "1", "2.1"
  readonly pageNumber1: number;
  readonly captionSnippet: string;
}

export interface ListedElementEntry {
  readonly kind: VisualElementKind;
  readonly numberLabel: string;
  readonly listedPageNumber1: number;
  readonly listPageNumber1: number;
}

export interface CrossRefAuditIssue {
  readonly issueKind:
    | 'list-page-mismatch'
    | 'missing-from-list'
    | 'listed-but-uncaptioned'
    | 'cited-but-missing-caption'
    | 'uncited-caption'
    | 'numbering-gap';
  readonly elementKind: VisualElementKind;
  readonly numberLabel: string;
  readonly suggestedPageNumber1: number | null;
  readonly messageEn: string;
  readonly messageAr: string;
}

export interface FiguresTablesAuditReport {
  readonly captionsFound: readonly CaptionedElement[];
  readonly listEntriesFound: readonly ListedElementEntry[];
  readonly inTextRefsFound: readonly { readonly kind: VisualElementKind; readonly numberLabel: string; readonly pageNumber1: number }[];
  readonly issues: readonly CrossRefAuditIssue[];
  readonly clean: boolean;
  readonly markdownReport: string;
}

const LIST_PAGE_HEADER_RX =
  /(?:list\s+of\s+(?:figures|tables)|قائمة\s+(?:الأشكال|الاشكال|الجداول)|فهرس\s+(?:الأشكال|الجداول))/i;

/**
 * Suggestion 16: Compares Figure & Table captions against List of Figures/Tables entries
 * and in-text citations (Arabic & English, Western & Arabic-Indic digits). Suggests the
 * probable page number for missing/mismatched references while leaving the final edit to the researcher.
 */
export function auditFiguresAndTablesCrossRefs(pageTexts: readonly string[]): FiguresTablesAuditReport {
  const captions: CaptionedElement[] = [];
  const listEntries: ListedElementEntry[] = [];
  const inTextRefs: { readonly kind: VisualElementKind; readonly numberLabel: string; readonly pageNumber1: number }[] = [];

  const captionSeen = new Set<string>();
  const listSeen = new Set<string>();
  const refSeen = new Set<string>();

  for (let pIdx = 0; pIdx < pageTexts.length; pIdx += 1) {
    const rawPage = pageTexts[pIdx] ?? '';
    const normPage = normalizeLocalizedDigits(rawPage.normalize('NFKC').replace(/\u3000/g, ' '));
    const pageNum1 = pIdx + 1;
    const isListPage = LIST_PAGE_HEADER_RX.test(normPage);
    const lines = normPage.split(/\r?\n/);

    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (line.length === 0) continue;

      if (isListPage) {
        // List entry e.g. "Figure 1: System Architecture ..... 12" or "جدول 2: النتائج ...... 18"
        const listRx = /^(?:(figure|fig\.?|table|الشكل|شكل|الجدول|جدول)\s*(\d+(?:\.\d+)?)(?![\d.]))(.*?)(?:\.{2,}\s*|\s{2,})(\d{1,4})\s*$/i;
        const lm = listRx.exec(line);
        if (lm !== null) {
          const kw = (lm[1] ?? '').toLowerCase();
          const kind: VisualElementKind = kw.includes('tab') || kw.includes('جدول') ? 'table' : 'figure';
          const num = lm[2] ?? '';
          const listedPg = Number.parseInt(lm[4] ?? '0', 10);
          const k = `${kind}:${num}`;
          if (num.length > 0 && listedPg > 0 && !listSeen.has(k)) {
            listSeen.add(k);
            listEntries.push({ kind, numberLabel: num, listedPageNumber1: listedPg, listPageNumber1: pageNum1 });
          }
          continue;
        }
      }

      // Caption line: starts with Figure/Table/شكل/جدول followed by separator (: or - or —)
      const capRx = /^(?:(figure|fig\.?|table|الشكل|شكل|الجدول|جدول)\s*(\d+(?:\.\d+)?)\s*[:–—.-]\s*(.+))$/i;
      const cm = capRx.exec(line);
      if (cm !== null && !isListPage) {
        const kw = (cm[1] ?? '').toLowerCase();
        const kind: VisualElementKind = kw.includes('tab') || kw.includes('جدول') ? 'table' : 'figure';
        const num = cm[2] ?? '';
        const snippet = (cm[3] ?? '').trim().slice(0, 80);
        const k = `${kind}:${num}`;
        if (num.length > 0 && !captionSeen.has(k)) {
          captionSeen.add(k);
          captions.push({ kind, numberLabel: num, pageNumber1: pageNum1, captionSnippet: snippet });
        }
        continue;
      }

      // In-text citations (on non-list pages)
      if (!isListPage) {
        const refRx = /\b(figure|fig\.?|table)\s*(\d+(?:\.\d+)?)\b|(?:الشكل|شكل|الجدول|جدول)\s*(\d+(?:\.\d+)?)/gi;
        let rm = refRx.exec(line);
        while (rm !== null) {
          const rawMatch = rm[0];
          const kind: VisualElementKind = /table|جدول/i.test(rawMatch) ? 'table' : 'figure';
          const num = (rm[2] ?? rm[3] ?? '').trim();
          const rk = `${kind}:${num}@${String(pageNum1)}`;
          if (num.length > 0 && !refSeen.has(rk)) {
            refSeen.add(rk);
            inTextRefs.push({ kind, numberLabel: num, pageNumber1: pageNum1 });
          }
          rm = refRx.exec(line);
        }
      }
    }
  }

  const issues: CrossRefAuditIssue[] = [];
  const capMap = new Map(captions.map((c) => [`${c.kind}:${c.numberLabel}`, c]));
  const listMap = new Map(listEntries.map((l) => [`${l.kind}:${l.numberLabel}`, l]));
  const refByElem = new Map<string, number[]>();
  for (const r of inTextRefs) {
    const k = `${r.kind}:${r.numberLabel}`;
    const arr = refByElem.get(k) ?? [];
    arr.push(r.pageNumber1);
    refByElem.set(k, arr);
  }

  // 1. Compare list entries vs captions
  for (const le of listEntries) {
    const k = `${le.kind}:${le.numberLabel}`;
    const cap = capMap.get(k);
    if (cap === undefined) {
      const refPages = refByElem.get(k);
      const suggested = refPages?.[0] ?? null;
      issues.push({
        issueKind: 'listed-but-uncaptioned',
        elementKind: le.kind,
        numberLabel: le.numberLabel,
        suggestedPageNumber1: suggested,
        messageEn: `${le.kind === 'table' ? 'Table' : 'Figure'} ${le.numberLabel} appears in the list (p.${String(le.listedPageNumber1)}) but no matching caption was found${suggested !== null ? ` (probable page from text reference: p.${String(suggested)})` : ''}.`,
        messageAr: `${le.kind === 'table' ? 'جدول' : 'شكل'} ${le.numberLabel} مذكور في القائمة (ص ${String(le.listedPageNumber1)}) ولكن لم يُعثر على تسميته في المتن${suggested !== null ? ` (الصفحة المحتملة من الإحالة النصية: ص ${String(suggested)})` : ''}.`,
      });
    } else if (cap.pageNumber1 !== le.listedPageNumber1) {
      issues.push({
        issueKind: 'list-page-mismatch',
        elementKind: le.kind,
        numberLabel: le.numberLabel,
        suggestedPageNumber1: cap.pageNumber1,
        messageEn: `${le.kind === 'table' ? 'Table' : 'Figure'} ${le.numberLabel} is listed on p.${String(le.listedPageNumber1)}, but its caption is on p.${String(cap.pageNumber1)} (suggested: p.${String(cap.pageNumber1)}).`,
        messageAr: `${le.kind === 'table' ? 'جدول' : 'شكل'} ${le.numberLabel} مسجل في القائمة بصفحة ${String(le.listedPageNumber1)}، لكنه يظهر فعلياً في ص ${String(cap.pageNumber1)} (المقترح: ص ${String(cap.pageNumber1)}).`,
      });
    }
  }

  // 2. Captions missing from list (when a list exists) or never cited in text
  for (const cap of captions) {
    const k = `${cap.kind}:${cap.numberLabel}`;
    if (listEntries.some((l) => l.kind === cap.kind) && !listMap.has(k)) {
      issues.push({
        issueKind: 'missing-from-list',
        elementKind: cap.kind,
        numberLabel: cap.numberLabel,
        suggestedPageNumber1: cap.pageNumber1,
        messageEn: `${cap.kind === 'table' ? 'Table' : 'Figure'} ${cap.numberLabel} (p.${String(cap.pageNumber1)}) is missing from the List of ${cap.kind === 'table' ? 'Tables' : 'Figures'}.`,
        messageAr: `${cap.kind === 'table' ? 'جدول' : 'شكل'} ${cap.numberLabel} (ص ${String(cap.pageNumber1)}) غير موجود في قائمة ${cap.kind === 'table' ? 'الجداول' : 'الأشكال'}.`,
      });
    }
    if (!refByElem.has(k)) {
      issues.push({
        issueKind: 'uncited-caption',
        elementKind: cap.kind,
        numberLabel: cap.numberLabel,
        suggestedPageNumber1: cap.pageNumber1,
        messageEn: `${cap.kind === 'table' ? 'Table' : 'Figure'} ${cap.numberLabel} on p.${String(cap.pageNumber1)} has no in-text citation — review whether to add a reference near p.${String(cap.pageNumber1)}.`,
        messageAr: `${cap.kind === 'table' ? 'جدول' : 'شكل'} ${cap.numberLabel} في ص ${String(cap.pageNumber1)} بلا إحالة في النص — يُقترح مراجعة ص ${String(cap.pageNumber1)} والقرار للباحث.`,
      });
    }
  }

  // 3. In-text citations without a matching caption
  for (const [k, pages] of refByElem.entries()) {
    if (capMap.has(k)) continue;
    const [kindRaw, num] = k.split(':');
    const kind: VisualElementKind = kindRaw === 'table' ? 'table' : 'figure';
    const firstCitePage = pages[0] ?? null;
    const listed = listMap.get(k);
    const suggested = listed?.listedPageNumber1 ?? firstCitePage;
    issues.push({
      issueKind: 'cited-but-missing-caption',
      elementKind: kind,
      numberLabel: num ?? '',
      suggestedPageNumber1: suggested,
      messageEn: `${kind === 'table' ? 'Table' : 'Figure'} ${num ?? ''} is cited on p.${pages.join(', ')} but no caption was detected${suggested !== null ? ` (probable page to check: p.${String(suggested)})` : ''}.`,
      messageAr: `تمت الإحالة إلى ${kind === 'table' ? 'جدول' : 'شكل'} ${num ?? ''} في ص ${pages.join('، ')} دون العثور على تسميته${suggested !== null ? ` (الصفحة المحتملة للمراجعة: ص ${String(suggested)})` : ''}.`,
    });
  }

  // 4. Sequential integer numbering gaps per element kind
  for (const kind of ['figure', 'table'] as const) {
    const intNums = Array.from(
      new Set(
        captions
          .filter((c) => c.kind === kind && /^\d+$/.test(c.numberLabel))
          .map((c) => Number.parseInt(c.numberLabel, 10)),
      ),
    ).sort((a, b) => a - b);
    for (let i = 1; i < intNums.length; i += 1) {
      const prev = intNums[i - 1] ?? 0;
      const cur = intNums[i] ?? 0;
      if (cur > prev + 1) {
        const missingNum = prev + 1;
        const prevCap = capMap.get(`${kind}:${String(prev)}`);
        const suggested = prevCap?.pageNumber1 ?? null;
        issues.push({
          issueKind: 'numbering-gap',
          elementKind: kind,
          numberLabel: String(missingNum),
          suggestedPageNumber1: suggested,
          messageEn: `Numbering gap: ${kind === 'table' ? 'Table' : 'Figure'} ${String(missingNum)} is skipped between ${String(prev)} and ${String(cur)}${suggested !== null ? ` (check near p.${String(suggested)})` : ''}.`,
          messageAr: `فجوة ترقيم: ${kind === 'table' ? 'جدول' : 'شكل'} ${String(missingNum)} مفقود بين ${String(prev)} و ${String(cur)}${suggested !== null ? ` (تحقق قرب ص ${String(suggested)})` : ''}.`,
        });
      }
    }
  }

  const mdLines = [
    `# Figures & Tables Cross-Reference Audit — ${issues.length === 0 ? '✓ NO MISMATCHES' : `⚠ ${String(issues.length)} ITEM(S) FOR RESEARCHER REVIEW`}`,
    `- Captions detected: **${String(captions.length)}** · List entries: **${String(listEntries.length)}** · In-text references: **${String(inTextRefs.length)}**`,
    '',
    ...(issues.length === 0
      ? ['- ✓ All detected Figure/Table captions, list entries, and in-text references match cleanly.']
      : issues.map((iss) => `- ⚠ **${iss.issueKind}**: ${iss.messageEn}`)),
  ];

  return {
    captionsFound: captions,
    listEntriesFound: listEntries,
    inTextRefsFound: inTextRefs,
    issues,
    clean: issues.length === 0,
    markdownReport: mdLines.join('\n'),
  };
}
