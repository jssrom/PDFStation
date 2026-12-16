import type { SavedPipeline } from '../types.campus';

const PIPELINE_STORAGE_KEY = 'pdftoolbox.campus.pipelines.v1';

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

export function loadSavedPipelines(): readonly SavedPipeline[] {
  try {
    const raw = window.localStorage.getItem(PIPELINE_STORAGE_KEY);
    if (raw === null) return DEFAULT_CAMPUS_PIPELINES;
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as readonly SavedPipeline[]) : DEFAULT_CAMPUS_PIPELINES;
  } catch {
    return DEFAULT_CAMPUS_PIPELINES;
  }
}

export function savePipelines(pipelines: readonly SavedPipeline[]): void {
  try {
    window.localStorage.setItem(PIPELINE_STORAGE_KEY, JSON.stringify(pipelines));
  } catch {
    // Ignore storage quota / private mode restrictions
  }
}
