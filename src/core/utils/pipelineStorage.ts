import { isUniversityLabModeActive } from './preferencesStore';
import type { PipelineStepKind, SavedPipeline } from '../types.campus';

const PIPELINE_STORAGE_KEY = 'pdftoolbox.campus.pipelines.v1';

const ALLOWED_STEPS = new Set<PipelineStepKind>([
  'normalize-a4',
  'auto-crop',
  'remove-blank-pages',
  'mixed-numbering',
  'wipe-metadata',
  'compress-balanced',
  'compress-target-5mb',
  'flatten-sanitize',
]);

export const DEFAULT_CAMPUS_PIPELINES: readonly SavedPipeline[] = [
  {
    id: 'moodle-submit',
    name: 'Moodle / Blackboard Ready (A4 + Clean + <5MB)',
    steps: ['normalize-a4', 'wipe-metadata', 'compress-target-5mb'],
  },
  {
    id: 'exam-print',
    name: 'Exam Study Pack (Auto-Crop + Remove Blanks + Numbering)',
    steps: ['remove-blank-pages', 'auto-crop', 'mixed-numbering'],
  },
];

function isAllowedStep(value: unknown): value is PipelineStepKind {
  return typeof value === 'string' && ALLOWED_STEPS.has(value as PipelineStepKind);
}

export function loadSavedPipelines(): readonly SavedPipeline[] {
  try {
    const raw = window.localStorage.getItem(PIPELINE_STORAGE_KEY);
    if (raw === null) return DEFAULT_CAMPUS_PIPELINES;
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return DEFAULT_CAMPUS_PIPELINES;

    const validated: SavedPipeline[] = [];
    for (const item of parsed) {
      if (typeof item !== 'object' || item === null) continue;
      const obj = item as Record<string, unknown>;
      if (typeof obj['id'] !== 'string' || typeof obj['name'] !== 'string' || !Array.isArray(obj['steps'])) {
        continue;
      }
      const steps = obj['steps'].filter(isAllowedStep);
      if (steps.length > 0) {
        validated.push({
          id: obj['id'].slice(0, 64),
          name: obj['name'].slice(0, 120),
          steps,
        });
      }
    }
    return validated;
  } catch {
    return DEFAULT_CAMPUS_PIPELINES;
  }
}

export function savePipelines(pipelines: readonly SavedPipeline[]): void {
  try {
    if (!isUniversityLabModeActive()) window.localStorage.setItem(PIPELINE_STORAGE_KEY, JSON.stringify(pipelines.slice(0, 25)));
  } catch {
    // Ignore storage quota / private mode restrictions
  }
}
