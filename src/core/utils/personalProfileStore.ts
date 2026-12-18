import { isUniversityLabModeActive } from './preferencesStore';
const PROFILE_STORAGE_KEY = 'pdftoolbox.personal.profile.v1';

export interface SavedPersonalProfile {
  readonly enabled: boolean;
  readonly fullName: string;
  readonly idNumber: string;
  readonly university: string;
  readonly department: string;
  readonly instructor: string;
}

export const EMPTY_PERSONAL_PROFILE: SavedPersonalProfile = {
  enabled: false,
  fullName: '',
  idNumber: '',
  university: '',
  department: '',
  instructor: '',
};

export function loadPersonalProfile(): SavedPersonalProfile {
  try {
    const raw = window.localStorage.getItem(PROFILE_STORAGE_KEY);
    if (raw === null) return EMPTY_PERSONAL_PROFILE;
    const parsed = JSON.parse(raw) as unknown;
    if (typeof parsed !== 'object' || parsed === null) return EMPTY_PERSONAL_PROFILE;
    const o = parsed as Record<string, unknown>;
    return {
      enabled: o['enabled'] === true,
      fullName: typeof o['fullName'] === 'string' ? o['fullName'].slice(0, 120) : '',
      idNumber: typeof o['idNumber'] === 'string' ? o['idNumber'].slice(0, 60) : '',
      university: typeof o['university'] === 'string' ? o['university'].slice(0, 140) : '',
      department: typeof o['department'] === 'string' ? o['department'].slice(0, 140) : '',
      instructor: typeof o['instructor'] === 'string' ? o['instructor'].slice(0, 120) : '',
    };
  } catch {
    return EMPTY_PERSONAL_PROFILE;
  }
}

export function savePersonalProfile(profile: SavedPersonalProfile): void {
  try {
    if (!profile.enabled) {
      window.localStorage.removeItem(PROFILE_STORAGE_KEY);
    } else {
      if (!isUniversityLabModeActive()) window.localStorage.setItem(PROFILE_STORAGE_KEY, JSON.stringify(profile));
    }
  } catch {
    // Ignore restricted storage
  }
}
