// Frontend error tracking. Disabled (and the Sentry chunk never downloaded)
// unless VITE_SENTRY_DSN is set at build time. No session replay, no tracing.
const EMAIL = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
const TOKENISH = /\b[A-Za-z0-9+/_=-]{40,}\.[A-Za-z0-9+/_=-]{20,}\b/g; // data.signature session tokens
const SECRET_QS = /([?&](?:token|key|apikey|api_key|access_token|pin)=)[^&#\s]*/gi;

export const scrubString = (v) =>
  typeof v === 'string' ? v.replace(EMAIL, '[email]').replace(TOKENISH, '[token]').replace(SECRET_QS, '$1[redacted]') : v;

function scrubDeep(value, depth = 0) {
  if (depth > 6 || value == null) return value;
  if (typeof value === 'string') return scrubString(value);
  if (Array.isArray(value)) return value.map((v) => scrubDeep(v, depth + 1));
  if (typeof value === 'object') {
    for (const k of Object.keys(value)) {
      if (/^(authorization|cookie|token|playerToken|rejoinToken|password|email)$/i.test(k)) value[k] = '[redacted]';
      else value[k] = scrubDeep(value[k], depth + 1);
    }
  }
  return value;
}

export function beforeSend(event) {
  if (event.user) event.user = { id: event.user.id };
  if (event.request) { delete event.request.cookies; delete event.request.headers; }
  return scrubDeep(event);
}

export async function initMonitoring() {
  const dsn = import.meta.env?.VITE_SENTRY_DSN;
  if (!dsn) return;
  try {
    const Sentry = await import('@sentry/react');
    Sentry.init({
      dsn,
      environment: import.meta.env.MODE,
      sendDefaultPii: false,
      tracesSampleRate: 0,
      replaysSessionSampleRate: 0,
      replaysOnErrorSampleRate: 0,
      beforeSend,
      beforeBreadcrumb: (b) => scrubDeep(b),
    });
  } catch { /* monitoring must never break the app */ }
}
