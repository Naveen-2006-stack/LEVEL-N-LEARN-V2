import authService from '../../services/authService.js';

/** GET a progress endpoint with the caller's Bearer token. Resolves { ok, status, data }. */
export async function progressGet(path, signal) {
  const user = authService.getCurrentUser();
  const res = await fetch(`/api${path}`, { signal, headers: { Authorization: `Bearer ${user?.token || ''}` } });
  let data = {};
  try { data = await res.json(); } catch { /* non-JSON body */ }
  return { ok: res.ok && data.success !== false, status: res.status, data };
}

/** Last few semesters as picker options, newest first. Keys look like 2026-H2. */
export function semesterOptions(currentKey, count = 4) {
  const m = /^(\d{4})-H([12])$/.exec(currentKey || '');
  if (!m) return [];
  let y = Number(m[1]);
  let h = Number(m[2]);
  const out = [];
  for (let i = 0; i < count; i += 1) {
    out.push({ key: `${y}-H${h}`, label: `${h === 2 ? 'Jul-Dec' : 'Jan-Jun'} ${y}` });
    if (h === 1) { h = 2; y -= 1; } else { h = 1; }
  }
  return out;
}
