import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import en from './en.js';
import ta from './ta.js';
import hi from './hi.js';

/**
 * Tiny i18n layer (no library).
 *   <I18nProvider> at the root, then `const t = useT()` or `const { t, lang, setLang } = useI18n()`.
 *   t('key', { name: 'x' }) replaces {name}. Missing keys fall back to English, then to the key itself.
 * The chosen language is stored in localStorage ('lnl-lang') and mirrored to <html lang>.
 * Default is English (no auto-detect, so tests and shared links stay predictable).
 */
export const LANGUAGES = [
  { code: 'en', label: 'English' },
  { code: 'ta', label: 'தமிழ்' },
  { code: 'hi', label: 'हिन्दी' },
];
const DICTS = { en, ta, hi };
const STORAGE_KEY = 'lnl-lang';

function readStoredLang() {
  try {
    const v = localStorage.getItem(STORAGE_KEY);
    if (v && DICTS[v]) return v;
  } catch { /* storage blocked */ }
  return 'en';
}

export function translate(lang, key, vars) {
  const raw = DICTS[lang]?.[key] ?? en[key] ?? key;
  if (!vars) return raw;
  return raw.replace(/\{(\w+)\}/g, (m, k) => (vars[k] !== undefined && vars[k] !== null ? String(vars[k]) : m));
}

const I18nContext = createContext({
  lang: 'en',
  setLang: () => {},
  t: (key, vars) => translate('en', key, vars),
});

export function I18nProvider({ children }) {
  const [lang, setLangState] = useState(readStoredLang);

  useEffect(() => { document.documentElement.lang = lang; }, [lang]);

  const setLang = useCallback((next) => {
    if (!DICTS[next]) return;
    setLangState(next);
    try { localStorage.setItem(STORAGE_KEY, next); } catch { /* ignore */ }
  }, []);

  const value = useMemo(() => ({ lang, setLang, t: (key, vars) => translate(lang, key, vars) }), [lang, setLang]);
  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export const useI18n = () => useContext(I18nContext);
export const useT = () => useContext(I18nContext).t;
