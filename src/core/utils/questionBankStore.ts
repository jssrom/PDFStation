import { isUniversityLabModeActive } from './preferencesStore';
import type { SavedBankQuestion } from '../types.teacher';

const QUESTION_BANK_KEY = 'pdftoolbox.teacher.questionbank.v1';

export const DEFAULT_BANK_QUESTIONS: readonly SavedBankQuestion[] = [
  {
    id: 'qb-1',
    topic: 'Kinematics',
    difficulty: 'easy',
    points: 5,
    promptText: 'State Newton’s second law of motion and write its SI unit.',
    answerKey: 'F = m * a; SI unit is Newton (N = kg·m/s²).',
  },
  {
    id: 'qb-2',
    topic: 'Energy',
    difficulty: 'medium',
    points: 5,
    promptText: 'A 2 kg mass moves at 4 m/s. Calculate its kinetic energy.',
    answerKey: 'KE = 0.5 * 2 * 4² = 16 J.',
  },
  {
    id: 'qb-3',
    topic: 'Thermodynamics',
    difficulty: 'hard',
    points: 10,
    promptText: 'Explain the difference between an isothermal and an adiabatic process.',
    answerKey: 'Isothermal keeps T constant (ΔU=0); adiabatic has Q=0 (no heat transfer).',
  },
];

export function loadQuestionBank(): readonly SavedBankQuestion[] {
  try {
    const raw = window.localStorage.getItem(QUESTION_BANK_KEY);
    if (raw === null) return DEFAULT_BANK_QUESTIONS;
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return DEFAULT_BANK_QUESTIONS;
    const valid: SavedBankQuestion[] = [];
    for (const item of parsed) {
      if (typeof item !== 'object' || item === null) continue;
      const o = item as Record<string, unknown>;
      const diff = o['difficulty'];
      if (
        typeof o['id'] === 'string' &&
        typeof o['topic'] === 'string' &&
        (diff === 'easy' || diff === 'medium' || diff === 'hard') &&
        typeof o['points'] === 'number' &&
        typeof o['promptText'] === 'string' &&
        typeof o['answerKey'] === 'string'
      ) {
        valid.push({
          id: o['id'],
          topic: o['topic'],
          difficulty: diff,
          points: o['points'],
          promptText: o['promptText'],
          answerKey: o['answerKey'],
          ...(typeof o['blockGroupId'] === 'string' && o['blockGroupId'].trim().length > 0 ? { blockGroupId: o['blockGroupId'].trim() } : {}),
        });
      }
    }
    return valid.length > 0 ? valid.slice(0, 100) : DEFAULT_BANK_QUESTIONS;
  } catch {
    return DEFAULT_BANK_QUESTIONS;
  }
}

export function saveQuestionBank(questions: readonly SavedBankQuestion[]): void {
  try {
    if (!isUniversityLabModeActive()) window.localStorage.setItem(QUESTION_BANK_KEY, JSON.stringify(questions.slice(0, 100)));
  } catch {
    // Ignore storage errors
  }
}
