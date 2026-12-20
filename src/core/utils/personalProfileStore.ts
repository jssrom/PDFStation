import { isUniversityLabModeActive } from './preferencesStore';

const PROFILE_STORAGE_KEY = 'pdftoolbox.personal.profile.v1';

export type ProfileRetentionDays = 0 | 7 | 30;

export interface SavedPersonalProfile {
  readonly enabled: boolean;
  readonly fullName: string;
  readonly idNumber: string;
  readonly university: string;
  readonly department: string;
  readonly instructor: string;
  readonly retentionDays?: ProfileRetentionDays;
  readonly expiresAtMs?: number | null;
}

export const EMPTY_PERSONAL_PROFILE: SavedPersonalProfile = {
  enabled: false,
  fullName: '',
  idNumber: '',
  university: '',
  department: '',
  instructor: '',
  retentionDays: 30,
  expiresAtMs: null,
};

export function loadPersonalProfile(nowMs: number = Date.now()): SavedPersonalProfile {
  try {
    const raw = window.localStorage.getItem(PROFILE_STORAGE_KEY);
    if (raw === null) return EMPTY_PERSONAL_PROFILE;
    const parsed = JSON.parse(raw) as unknown;
    if (typeof parsed !== 'object' || parsed === null) return EMPTY_PERSONAL_PROFILE;
    const o = parsed as Record<string, unknown>;
    const expiresAtMs = typeof o['expiresAtMs'] === 'number' ? o['expiresAtMs'] : null;
    if (expiresAtMs !== null && nowMs > expiresAtMs) {
      window.localStorage.removeItem(PROFILE_STORAGE_KEY);
      return EMPTY_PERSONAL_PROFILE;
    }
    const rawRet = o['retentionDays'];
    const retentionDays: ProfileRetentionDays = rawRet === 0 || rawRet === 7 || rawRet === 30 ? rawRet : 30;
    return {
      enabled: o['enabled'] === true,
      fullName: typeof o['fullName'] === 'string' ? o['fullName'].slice(0, 120) : '',
      idNumber: typeof o['idNumber'] === 'string' ? o['idNumber'].slice(0, 60) : '',
      university: typeof o['university'] === 'string' ? o['university'].slice(0, 140) : '',
      department: typeof o['department'] === 'string' ? o['department'].slice(0, 140) : '',
      instructor: typeof o['instructor'] === 'string' ? o['instructor'].slice(0, 120) : '',
      retentionDays,
      expiresAtMs,
    };
  } catch {
    return EMPTY_PERSONAL_PROFILE;
  }
}

export function savePersonalProfile(profile: SavedPersonalProfile, nowMs: number = Date.now()): void {
  try {
    const retentionDays: ProfileRetentionDays = profile.retentionDays ?? 30;
    if (!profile.enabled || retentionDays === 0) {
      window.localStorage.removeItem(PROFILE_STORAGE_KEY);
      return;
    }
    const expiresAtMs = nowMs + retentionDays * 86_400_000;
    const record: SavedPersonalProfile = {
      ...profile,
      retentionDays,
      expiresAtMs,
    };
    if (!isUniversityLabModeActive()) {
      window.localStorage.setItem(PROFILE_STORAGE_KEY, JSON.stringify(record));
    }
  } catch {
    // Ignore restricted storage
  }
}
