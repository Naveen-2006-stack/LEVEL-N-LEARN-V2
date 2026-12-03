import authService from '../../services/authService.js';

const RETURN_KEY = 'levelnlearn_return_to';

/** Remember where to go after sign-in (only same-site paths are accepted back). */
export function saveReturnTo(path) {
  try { sessionStorage.setItem(RETURN_KEY, path); } catch { /* storage unavailable */ }
}

/** Read and clear the saved path; null if none or not a safe in-app path. */
export function takeReturnTo() {
  try {
    const v = sessionStorage.getItem(RETURN_KEY);
    sessionStorage.removeItem(RETURN_KEY);
    return v && /^\/[A-Za-z0-9/_-]*$/.test(v) ? v : null;
  } catch { return null; }
}

/** JSON fetch against the homework API. Resolves { ok, status, data } and never throws. */
export async function hwFetch(path, { method = 'GET', body } = {}) {
  const token = authService.getCurrentUser()?.token;
  try {
    const res = await fetch(path, {
      method,
      headers: {
        ...(body ? { 'Content-Type': 'application/json' } : {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = await res.json().catch(() => ({}));
    return { ok: res.ok && data.success !== false, status: res.status, data };
  } catch {
    return { ok: false, status: 0, data: { error: 'Could not reach the server. Check your connection and try again.', code: 'NETWORK' } };
  }
}

export const MIGRATION_NOTE = 'Homework needs a one-time database update before it can be used. Ask the site admin to apply the pending migration.';

export function friendlyError(res) {
  if (res?.data?.code === 'MIGRATION_PENDING') return MIGRATION_NOTE;
  return res?.data?.error || 'Something went wrong. Please try again.';
}

export function formatDue(iso) {
  if (!iso) return 'No deadline';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'No deadline';
  return d.toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
}
