// Privacy-friendly analytics (Plausible style: no cookies, no personal data).
// Entirely disabled unless VITE_PLAUSIBLE_DOMAIN is set at build time; every
// export is then a no-op. Optional VITE_PLAUSIBLE_SRC overrides the script URL
// (self-hosted Plausible).
const DOMAIN = import.meta.env?.VITE_PLAUSIBLE_DOMAIN || '';
const SRC = import.meta.env?.VITE_PLAUSIBLE_SRC || 'https://plausible.io/js/script.tagged-events.js';

export const analyticsEnabled = !!DOMAIN;

export function initAnalytics() {
  if (!DOMAIN || typeof document === 'undefined' || document.querySelector('script[data-lnl-analytics]')) return;
  window.plausible = window.plausible || function (...args) { (window.plausible.q = window.plausible.q || []).push(args); };
  const s = document.createElement('script');
  s.defer = true;
  s.src = SRC;
  s.dataset.domain = DOMAIN;
  s.dataset.lnlAnalytics = '1';
  document.head.appendChild(s);
}

/** track('join_game') / track('finish_game', { questions: 5 }). Never pass PII. */
export function track(event, props) {
  if (!DOMAIN || typeof window === 'undefined' || typeof window.plausible !== 'function') return;
  try { window.plausible(event, props ? { props } : undefined); } catch { /* analytics must never break the app */ }
}
