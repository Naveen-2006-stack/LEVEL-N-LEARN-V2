/**
 * Lobby identity shared by server and client: avatars, nicknames, team palette.
 * Pure functions, no imports, so it runs in Node and in the browser bundle.
 */

export const AVATARS = [
  { id: 'fox', emoji: '\u{1F98A}', label: 'Fox' },
  { id: 'owl', emoji: '\u{1F989}', label: 'Owl' },
  { id: 'panda', emoji: '\u{1F43C}', label: 'Panda' },
  { id: 'tiger', emoji: '\u{1F42F}', label: 'Tiger' },
  { id: 'frog', emoji: '\u{1F438}', label: 'Frog' },
  { id: 'octopus', emoji: '\u{1F419}', label: 'Octopus' },
  { id: 'penguin', emoji: '\u{1F427}', label: 'Penguin' },
  { id: 'koala', emoji: '\u{1F428}', label: 'Koala' },
  { id: 'unicorn', emoji: '\u{1F984}', label: 'Unicorn' },
  { id: 'robot', emoji: '\u{1F916}', label: 'Robot' },
  { id: 'rocket', emoji: '\u{1F680}', label: 'Rocket' },
  { id: 'comet', emoji: '☄️', label: 'Comet' },
];

const AVATAR_BY_ID = new Map(AVATARS.map((a) => [a.id, a]));
export const isValidAvatar = (id) => typeof id === 'string' && AVATAR_BY_ID.has(id);
export const avatarEmoji = (id) => AVATAR_BY_ID.get(id)?.emoji || null;
export const avatarLabel = (id) => AVATAR_BY_ID.get(id)?.label || '';

// Deterministic fallback so every player always has an avatar.
export function defaultAvatar(seed = '') {
  let h = 0;
  for (const ch of String(seed)) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return AVATARS[h % AVATARS.length].id;
}

/* ---------- nicknames ---------- */
export const NICKNAME_MIN = 2;
export const NICKNAME_MAX = 20;
// Deliberately small ("profanity-light"); extend as needed.
const BLOCKLIST = ['fuck', 'shit', 'bitch', 'cunt', 'asshole', 'dick', 'nigg', 'faggot', 'slut', 'whore', 'rape', 'nazi'];

export function containsBlockedWord(text) {
  const flat = String(text || '').toLowerCase().replace(/[^a-z]/g, '');
  return BLOCKLIST.some((w) => flat.includes(w));
}

/** Strip control chars and HTML, collapse whitespace, clamp length. Returns '' if unusable. */
export function cleanNickname(raw) {
  if (typeof raw !== 'string') return '';
  let s = raw
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001F\u007F-\u009F\u200B-\u200F\u2028-\u202E\u2066-\u2069\uFEFF]/g, '')
    .replace(/<[^>]*>?/g, '')
    .replace(/[<>&"`]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  s = Array.from(s).slice(0, NICKNAME_MAX).join('').trim();
  return s;
}

/** { ok, value, error } for a user-supplied nickname. */
export function validateNickname(raw) {
  const value = cleanNickname(raw);
  if (value.length < NICKNAME_MIN) return { ok: false, value, error: `Nickname must be ${NICKNAME_MIN}-${NICKNAME_MAX} characters.` };
  if (containsBlockedWord(value)) return { ok: false, value, error: 'Please pick a friendlier nickname.' };
  return { ok: true, value, error: '' };
}

/** Default: first name from full_name, else the email local part. Never the full email. */
export function defaultNickname({ fullName, email, username } = {}) {
  const fromName = cleanNickname(String(fullName || '').trim().split(/\s+/)[0] || '');
  if (fromName.length >= NICKNAME_MIN && !containsBlockedWord(fromName)) return fromName;
  const local = cleanNickname(String(email || username || '').split('@')[0].replace(/[._-]+/g, ' ').trim().split(' ')[0] || '');
  if (local.length >= NICKNAME_MIN && !containsBlockedWord(local)) return local;
  return 'Player';
}

/* ---------- teams ---------- */
export const TEAM_MIN = 2;
export const TEAM_MAX = 6;
export const TEAMS = [
  { id: 'team-1', name: 'Yellow', color: 'var(--av-1)' },
  { id: 'team-2', name: 'Pink', color: 'var(--av-2)' },
  { id: 'team-3', name: 'Amber', color: 'var(--av-3)' },
  { id: 'team-4', name: 'Sky', color: 'var(--av-4)' },
  { id: 'team-5', name: 'Mint', color: 'var(--av-5)' },
  { id: 'team-6', name: 'Violet', color: 'var(--av-6)' },
];
export const teamById = (id) => TEAMS.find((t) => t.id === id) || null;
