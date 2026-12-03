// Backend error tracking + CSP additions for optional frontend monitoring.
// Everything is env-gated: with no SENTRY_DSN / VITE_* vars this module does nothing.
const EMAIL = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
const SECRET_QS = /([?&](?:token|key|apikey|api_key|access_token)=)[^&#\s]*/gi;
const scrub = (s) => (typeof s === 'string' ? s.replace(EMAIL, '[email]').replace(SECRET_QS, '$1[redacted]') : s);

function scrubDeep(v, depth = 0) {
  if (depth > 6 || v == null) return v;
  if (typeof v === 'string') return scrub(v);
  if (Array.isArray(v)) return v.map((x) => scrubDeep(x, depth + 1));
  if (typeof v === 'object') {
    for (const k of Object.keys(v)) {
      v[k] = /^(authorization|cookie|set-cookie|token|playerToken|rejoinToken|password|email)$/i.test(k) ? '[redacted]' : scrubDeep(v[k], depth + 1);
    }
  }
  return v;
}

let sentry = null;

export async function initServerSentry() {
  const dsn = process.env.SENTRY_DSN;
  if (!dsn) return;
  try {
    sentry = await import('@sentry/node');
    sentry.init({
      dsn,
      environment: process.env.NODE_ENV || 'development',
      sendDefaultPii: false,
      tracesSampleRate: 0,
      beforeSend(event) {
        if (event.request) { delete event.request.cookies; delete event.request.headers; delete event.request.data; }
        if (event.user) event.user = { id: event.user.id };
        return scrubDeep(event);
      },
    });
  } catch (e) {
    console.warn('[Sentry] init failed:', e.message);
    sentry = null;
  }
}

export function captureServerError(err) {
  try { sentry?.captureException(err); } catch { /* never throw from error reporting */ }
}

const originOf = (u) => { try { return new URL(u).origin; } catch { return ''; } };

/** Extra CSP sources for the optional frontend Sentry / Plausible integrations. */
export function monitoringCsp() {
  const script = [];
  const connect = [];
  const plausible = process.env.VITE_PLAUSIBLE_DOMAIN;
  if (plausible) {
    const o = originOf(process.env.VITE_PLAUSIBLE_SRC || 'https://plausible.io');
    if (o) { script.push(o); connect.push(o); }
  }
  const dsn = process.env.VITE_SENTRY_DSN;
  if (dsn) {
    const o = originOf(dsn);
    if (o) connect.push(o);
  }
  return { script, connect };
}
