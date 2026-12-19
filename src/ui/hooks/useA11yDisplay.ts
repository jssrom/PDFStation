import { useEffect } from 'react';
import { setUniversityLabModeActive } from '@core/utils/preferencesStore';

export interface A11yDisplayOptions {
  readonly easyMode: boolean;
  readonly lowVisionMode: boolean;
  readonly universityLabMode: boolean;
  readonly highContrastMode: boolean;
  readonly textScalePct: number;
}

/**
 * Suggestion #37: Extracted hook synchronizing accessibility, Lab Mode, and text-scale
 * attributes onto `document.documentElement`.
 */
export function useA11yDisplay({
  easyMode,
  lowVisionMode,
  universityLabMode,
  highContrastMode,
  textScalePct,
}: A11yDisplayOptions): void {
  useEffect(() => {
    document.documentElement.dataset.easyMode = easyMode ? 'true' : 'false';
    document.documentElement.dataset.lowVision = lowVisionMode ? 'true' : 'false';
    document.documentElement.dataset.labMode = universityLabMode ? 'true' : 'false';
    document.documentElement.dataset.highContrast = highContrastMode ? 'true' : 'false';
    document.documentElement.style.setProperty('--user-text-scale', `${String(textScalePct)}%`);
    setUniversityLabModeActive(universityLabMode);
  }, [easyMode, highContrastMode, lowVisionMode, textScalePct, universityLabMode]);
}
