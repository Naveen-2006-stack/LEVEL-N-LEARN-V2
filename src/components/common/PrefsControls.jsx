import React, { useEffect, useId, useState } from 'react';
import { Contrast, Languages } from 'lucide-react';
import { LANGUAGES, useI18n } from '../../i18n/index.jsx';
import '../../styles/pages/prefs.css';

const CONTRAST_KEY = 'lnl-contrast';

function readContrast() {
  try {
    const v = localStorage.getItem(CONTRAST_KEY);
    if (v === 'high' || v === 'normal') return v;
  } catch { /* storage blocked */ }
  try {
    if (window.matchMedia?.('(prefers-contrast: more)').matches) return 'high';
  } catch { /* ignore */ }
  return 'normal';
}

function applyContrast(mode) {
  if (mode === 'high') document.documentElement.setAttribute('data-contrast', 'high');
  else document.documentElement.removeAttribute('data-contrast');
}

/** Call once before first render so the theme does not flash. */
export function initContrast() { applyContrast(readContrast()); }

export function useContrast() {
  const [mode, setMode] = useState(readContrast);
  useEffect(() => { applyContrast(mode); }, [mode]);
  const toggle = () => setMode((m) => {
    const next = m === 'high' ? 'normal' : 'high';
    try { localStorage.setItem(CONTRAST_KEY, next); } catch { /* ignore */ }
    return next;
  });
  return [mode === 'high', toggle];
}

/** Language select and high-contrast toggle. Used in AppShell (desktop header and mobile panel). */
export function PrefsControls({ className = '' }) {
  const { lang, setLang, t } = useI18n();
  const [high, toggle] = useContrast();
  const id = useId();
  return (
    <div className={`prefs ${className}`}>
      <label className="prefs-lang" htmlFor={`${id}-lang`}>
        <Languages size={18} aria-hidden="true" />
        <span className="sr-only">{t('shell.language')}</span>
        <select id={`${id}-lang`} className="prefs-select" value={lang} onChange={(e) => setLang(e.target.value)}>
          {LANGUAGES.map((l) => <option key={l.code} value={l.code} lang={l.code}>{l.label}</option>)}
        </select>
      </label>
      <button type="button" className="btn btn-secondary btn-sm btn-icon prefs-contrast" aria-pressed={high} aria-label={t('shell.contrast')} title={t('shell.contrast')} onClick={toggle}>
        <Contrast aria-hidden="true" />
      </button>
    </div>
  );
}

export default PrefsControls;
