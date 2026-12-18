import { isUniversityLabModeActive } from './preferencesStore';
const FEEDBACK_KEY = 'pdftoolbox.local.feedback.v1';

export interface LocalFeedbackRecord {
  readonly toolId: string;
  readonly worked: boolean;
  readonly timestamp: number;
}

export function loadLocalFeedback(): readonly LocalFeedbackRecord[] {
  try {
    const raw = window.localStorage.getItem(FEEDBACK_KEY);
    if (raw === null) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item): item is LocalFeedbackRecord => {
        if (typeof item !== 'object' || item === null) return false;
        const o = item as Record<string, unknown>;
        return typeof o['toolId'] === 'string' && typeof o['worked'] === 'boolean' && typeof o['timestamp'] === 'number';
      })
      .slice(0, 30);
  } catch {
    return [];
  }
}

export function recordLocalFeedback(toolId: string, worked: boolean): readonly LocalFeedbackRecord[] {
  const prev = loadLocalFeedback();
  const next: readonly LocalFeedbackRecord[] = [{ toolId, worked, timestamp: Date.now() }, ...prev].slice(0, 30);
  try {
    if (!isUniversityLabModeActive()) window.localStorage.setItem(FEEDBACK_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage errors
  }
  return next;
}

export function summarizeFeedbackForTool(toolId: string): string | null {
  const records = loadLocalFeedback().filter((r) => r.toolId === toolId);
  if (records.length === 0) return null;
  const last = records[0];
  const yesCount = records.filter((r) => r.worked).length;
  const noCount = records.length - yesCount;
  return `Last: ${last?.worked === true ? 'Worked (Yes)' : 'Failed (No)'} | Local history for tool: ${String(yesCount)} yes, ${String(noCount)} no`;
}
