import type { QuestionDifficulty } from '../types.teacher';

export interface ExamFormAuditQuestion {
  readonly id: string;
  readonly topic: string;
  readonly difficulty: QuestionDifficulty;
  readonly points: number;
}

export interface ExamFormAuditInput {
  readonly formName: string;
  readonly questions: readonly ExamFormAuditQuestion[];
}

export interface ExamFormProfile {
  readonly formName: string;
  readonly questionCount: number;
  readonly totalPoints: number;
  readonly pointsByDifficulty: Readonly<Record<QuestionDifficulty, number>>;
  readonly pointsByTopic: Readonly<Record<string, number>>;
}

export interface ExamFormsBalanceReport {
  readonly balanced: boolean;
  readonly totalMarksMismatch: boolean;
  readonly difficultyMismatch: boolean;
  readonly topicMismatch: boolean;
  readonly profiles: readonly ExamFormProfile[];
  readonly discrepancies: readonly string[];
  readonly markdownReport: string;
}

export function auditExamFormsBalance(forms: readonly ExamFormAuditInput[]): ExamFormsBalanceReport {
  const buildProfile = (f: ExamFormAuditInput): ExamFormProfile => {
    const diffPts: Record<QuestionDifficulty, number> = { easy: 0, medium: 0, hard: 0 };
    const topicPts: Record<string, number> = {};
    let total = 0;
    for (const q of f.questions) {
      total += q.points;
      diffPts[q.difficulty] += q.points;
      const tk = q.topic.trim() || 'General';
      topicPts[tk] = (topicPts[tk] ?? 0) + q.points;
    }
    return {
      formName: f.formName,
      questionCount: f.questions.length,
      totalPoints: Number(total.toFixed(2)),
      pointsByDifficulty: diffPts,
      pointsByTopic: topicPts,
    };
  };

  const profiles = forms.map(buildProfile);
  if (profiles.length < 2) {
    return {
      balanced: true,
      totalMarksMismatch: false,
      difficultyMismatch: false,
      topicMismatch: false,
      profiles,
      discrepancies: [],
      markdownReport: '# Exam Form Balance Audit\n- Need at least 2 forms to compare.',
    };
  }

  const baseline = profiles[0];
  const discrepancies: string[] = [];
  let totalMarksMismatch = false;
  let difficultyMismatch = false;
  let topicMismatch = false;

  if (baseline !== undefined) {
    const allTopics = new Set<string>();
    for (const p of profiles) {
      for (const tk of Object.keys(p.pointsByTopic)) allTopics.add(tk);
    }

    for (let i = 1; i < profiles.length; i += 1) {
      const p = profiles[i];
      if (p === undefined) continue;
      if (Math.abs(p.totalPoints - baseline.totalPoints) > 1e-6) {
        totalMarksMismatch = true;
        discrepancies.push(
          `Total marks mismatch: ${baseline.formName} has ${String(baseline.totalPoints)} pts vs ${p.formName} has ${String(p.totalPoints)} pts.`,
        );
      }
      for (const diff of ['easy', 'medium', 'hard'] as const) {
        if (Math.abs(p.pointsByDifficulty[diff] - baseline.pointsByDifficulty[diff]) > 1e-6) {
          difficultyMismatch = true;
          discrepancies.push(
            `Difficulty "${diff}" imbalance: ${baseline.formName} = ${String(baseline.pointsByDifficulty[diff])} pts vs ${p.formName} = ${String(p.pointsByDifficulty[diff])} pts.`,
          );
        }
      }
      for (const tk of allTopics) {
        const a = baseline.pointsByTopic[tk] ?? 0;
        const b = p.pointsByTopic[tk] ?? 0;
        if (Math.abs(a - b) > 1e-6) {
          topicMismatch = true;
          discrepancies.push(
            `Topic "${tk}" weight mismatch: ${baseline.formName} = ${String(a)} pts vs ${p.formName} = ${String(b)} pts.`,
          );
        }
      }
    }
  }

  const balanced = discrepancies.length === 0;
  const md = [
    `# Exam Form Balance Audit — ${balanced ? '✓ BALANCED' : `⚠ ${String(discrepancies.length)} IMBALANCE(S) FOUND`}`,
    '',
    '| Form | Questions | Total Pts | Easy | Medium | Hard |',
    '| --- | ---: | ---: | ---: | ---: | ---: |',
    ...profiles.map(
      (p) =>
        `| ${p.formName} | ${String(p.questionCount)} | ${String(p.totalPoints)} | ${String(p.pointsByDifficulty.easy)} | ${String(p.pointsByDifficulty.medium)} | ${String(p.pointsByDifficulty.hard)} |`,
    ),
    '',
    ...(discrepancies.length > 0
      ? ['## Discrepancies to Fix Before Printing', ...discrepancies.map((d) => `- ⚠ ${d}`)]
      : ['- ✓ All forms have identical total marks, difficulty balance, and topic weights.']),
  ].join('\n');

  return {
    balanced,
    totalMarksMismatch,
    difficultyMismatch,
    topicMismatch,
    profiles,
    discrepancies,
    markdownReport: md,
  };
}
