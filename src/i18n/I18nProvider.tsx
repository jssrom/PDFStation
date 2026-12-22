import { isUniversityLabModeActive } from '@core/utils/preferencesStore';
import {
  createContext,
  useCallback,
  useContext,
  useLayoutEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { arDictionary } from './locales/ar';
import { enDictionary } from './locales/en';
import type { Locale, TextDirection, TranslationDictionary } from './types';

const LOCALE_STORAGE_KEY = 'pdftoolbox.locale';

const DICTIONARIES: Readonly<Record<Locale, TranslationDictionary>> = {
  ar: arDictionary,
  en: enDictionary,
};

interface I18nContextValue {
  readonly locale: Locale;
  readonly dir: TextDirection;
  readonly dict: TranslationDictionary;
  readonly setLocale: (next: Locale) => void;
  readonly toggleLocale: () => void;
}

const I18nContext = createContext<I18nContextValue | null>(null);

function resolveInitialLocale(): Locale {
  // Pages in one language, such as /en/tools/merge/, open the app in that language (?lang=en).
  const asked = new URLSearchParams(window.location.search).get('lang');
  if (asked === 'ar' || asked === 'en') return asked;
  try {
    const saved = window.localStorage.getItem(LOCALE_STORAGE_KEY);
    if (saved === 'ar' || saved === 'en') return saved;
  } catch {
    // Ignore storage access restrictions
  }
  return navigator.language.toLowerCase().startsWith('ar') ? 'ar' : 'en';
}

export function I18nProvider({ children }: { readonly children: ReactNode }) {
  const [locale, setLocaleState] = useState<Locale>(resolveInitialLocale);
  const dir: TextDirection = locale === 'ar' ? 'rtl' : 'ltr';

  // Before the browser paints: index.html starts as lang="ar" dir="rtl", and an English page
  // painted right-to-left first and then flipped (layout shift 0.56 in Lighthouse).
  useLayoutEffect(() => {
    document.documentElement.lang = locale;
    document.documentElement.dir = dir;
    try {
      if (!isUniversityLabModeActive()) window.localStorage.setItem(LOCALE_STORAGE_KEY, locale);
    } catch {
      // Non-fatal in private browsing
    }
  }, [locale, dir]);

  const setLocale = useCallback((next: Locale) => {
    setLocaleState(next);
  }, []);

  const toggleLocale = useCallback(() => {
    setLocaleState((prev) => (prev === 'ar' ? 'en' : 'ar'));
  }, []);

  const value = useMemo<I18nContextValue>(
    () => ({
      locale,
      dir,
      dict: DICTIONARIES[locale],
      setLocale,
      toggleLocale,
    }),
    [locale, dir, setLocale, toggleLocale],
  );

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nContextValue {
  const ctx = useContext(I18nContext);
  if (ctx === null) {
    throw new Error('useI18n must be used within an I18nProvider');
  }
  return ctx;
}
