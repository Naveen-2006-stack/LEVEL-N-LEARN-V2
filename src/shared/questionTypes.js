// Shared by the browser and the Fastify server. Pure functions only: no imports.
//
// Question shape used everywhere (API, editor, game engine, homework, practice):
//   {
//     id, question_text, options: string[], correct_option: number,
//     difficulty_tier, image_url,
//     question_type: 'mcq' | 'true_false' | 'multi_select' | 'type_answer' | 'ordering',
//     correct_options: number[] | null,   // multi_select: every correct index; ordering: option indexes in the right order
//     accepted_answers: string[] | null,  // type_answer: accepted spellings (case/space-insensitive)
//     tags: string[],
//   }
//
// Storage: there are no new question columns. The extra fields live in the
// existing questions.options JSONB envelope:
//   { choices: [...], image_url, type, correct_options, accepted_answers, tags }
// A plain JSON array in options means a legacy MCQ with no extras.
//
// Answer shapes sent by players:
//   mcq / true_false: number (option index)
//   multi_select:     number[] (chosen indexes, any order)
//   type_answer:      string
//   ordering:         number[] (option indexes in the order the player arranged them)

export const QUESTION_TYPES = ['mcq', 'true_false', 'multi_select', 'type_answer', 'ordering'];

export const QUESTION_TYPE_LABELS = {
  mcq: 'Multiple choice',
  true_false: 'True or false',
  multi_select: 'Select all that apply',
  type_answer: 'Type the answer',
  ordering: 'Put in order',
};

const isInt = (n) => Number.isInteger(n);
const cleanStr = (s) => String(s ?? '').trim();
export const normalizeText = (s) =>
  cleanStr(s).toLowerCase().normalize('NFKC').replace(/\s+/g, ' ').replace(/[.!?]+$/, '');

function uniqInts(arr) {
  return Array.from(new Set((Array.isArray(arr) ? arr : []).map(Number).filter(isInt)));
}

function cleanTags(tags) {
  if (!Array.isArray(tags)) return [];
  return Array.from(new Set(tags.map((t) => cleanStr(t).toLowerCase()).filter(Boolean))).slice(0, 20);
}

/** Read a DB row (options may be an array or the envelope) into the shared question shape. */
export function decodeQuestionRow(row) {
  let opts = row?.options;
  let env = {};
  if (opts && typeof opts === 'object' && !Array.isArray(opts)) {
    env = opts;
    opts = opts.choices || opts.options || [];
  }
  const type = QUESTION_TYPES.includes(env.type) ? env.type : (row?.question_type && QUESTION_TYPES.includes(row.question_type) ? row.question_type : 'mcq');
  return {
    ...row,
    options: Array.isArray(opts) ? opts : [],
    correct_option: Number(row?.correct_option ?? 0),
    image_url: env.image_url || row?.image_url || null,
    question_type: type,
    correct_options: Array.isArray(env.correct_options) ? env.correct_options.map(Number) : (Array.isArray(row?.correct_options) ? row.correct_options.map(Number) : null),
    accepted_answers: Array.isArray(env.accepted_answers) ? env.accepted_answers.map(String) : (Array.isArray(row?.accepted_answers) ? row.accepted_answers.map(String) : null),
    tags: cleanTags(env.tags || row?.tags),
    position: Number.isInteger(env.pos) ? env.pos : null,
  };
}

/** Stable sort of decoded questions by authored position (rows without one keep their order, after positioned ones). */
export function sortByPosition(list) {
  return (list || [])
    .map((q, i) => ({ q, i }))
    .sort((a, b) => {
      const pa = Number.isInteger(a.q?.position) ? a.q.position : 1e9 + a.i;
      const pb = Number.isInteger(b.q?.position) ? b.q.position : 1e9 + b.i;
      return pa - pb;
    })
    .map(({ q }) => q);
}

/** Build the value to write into questions.options. Plain array when there is nothing extra (keeps old readers working). */
export function encodeOptionsEnvelope(q, position) {
  const type = q.question_type || 'mcq';
  const hasPos = Number.isInteger(position);
  const hasExtras = hasPos || q.image_url || type !== 'mcq' || (q.tags && q.tags.length);
  if (!hasExtras) return q.options;
  const env = { choices: q.options };
  // Authored order: rows inserted in one statement share created_at, so order lives here.
  if (hasPos) env.pos = position;
  if (q.image_url) env.image_url = q.image_url;
  if (type !== 'mcq') env.type = type;
  if (q.correct_options) env.correct_options = q.correct_options;
  if (q.accepted_answers) env.accepted_answers = q.accepted_answers;
  if (q.tags && q.tags.length) env.tags = q.tags;
  return env;
}

/**
 * Validate and normalise a question for any type. Throws Error with a user-facing message.
 * Returns the shared shape (without id). correct_option is always a valid index so legacy
 * code paths keep working.
 */
export function normalizeQuestion(q, idx = 0) {
  const n = idx + 1;
  if (!q || typeof q !== 'object') throw new Error(`Question ${n} is invalid`);
  const text = cleanStr(q.question_text);
  if (!text) throw new Error(`Question ${n} text is required`);
  const type = QUESTION_TYPES.includes(q.question_type) ? q.question_type : 'mcq';
  const tier = ['easy', 'medium', 'hard'].includes(String(q.difficulty_tier || '').toLowerCase())
    ? String(q.difficulty_tier).toLowerCase() : 'medium';
  const image = typeof q.image_url === 'string' && q.image_url.trim() ? q.image_url.trim() : null;
  const base = { question_text: text, difficulty_tier: tier, image_url: image, question_type: type, tags: cleanTags(q.tags), correct_options: null, accepted_answers: null };

  if (type === 'true_false') {
    const c = Number(q.correct_option);
    if (c !== 0 && c !== 1) throw new Error(`Question ${n}: pick True or False as the answer`);
    return { ...base, options: ['True', 'False'], correct_option: c };
  }

  if (type === 'type_answer') {
    const accepted = Array.from(new Set((Array.isArray(q.accepted_answers) ? q.accepted_answers : []).map(cleanStr).filter(Boolean))).slice(0, 10);
    if (!accepted.length) throw new Error(`Question ${n}: add at least one accepted answer`);
    // options mirrors the accepted answers so legacy readers have something to show.
    return { ...base, options: accepted, correct_option: 0, accepted_answers: accepted };
  }

  const options = (Array.isArray(q.options) ? q.options : []).map(cleanStr);
  if (options.length < 2) throw new Error(`Question ${n} must have at least 2 options`);
  if (options.length > 8) throw new Error(`Question ${n} can have at most 8 options`);
  if (options.some((o) => !o)) throw new Error(`Question ${n} contains empty options`);

  if (type === 'multi_select') {
    const correct = uniqInts(q.correct_options).filter((i) => i >= 0 && i < options.length).sort((a, b) => a - b);
    if (!correct.length) throw new Error(`Question ${n}: mark at least one correct option`);
    return { ...base, options, correct_option: correct[0], correct_options: correct };
  }

  if (type === 'ordering') {
    // Options are authored in the correct order; correct_options is that order.
    const order = options.map((_, i) => i);
    return { ...base, options, correct_option: 0, correct_options: order };
  }

  const c = Number(q.correct_option);
  if (!isInt(c) || c < 0 || c >= options.length) throw new Error(`Question ${n} has an invalid correct answer index`);
  return { ...base, options, correct_option: c };
}

/** Is a player's answer right? Works on the shared shape. Never throws. */
export function isAnswerCorrect(q, answer) {
  try {
    const type = q?.question_type || 'mcq';
    if (type === 'mcq' || type === 'true_false') return Number(answer) === Number(q.correct_option);
    if (type === 'type_answer') {
      const accepted = (q.accepted_answers && q.accepted_answers.length ? q.accepted_answers : q.options || []).map(normalizeText);
      return accepted.includes(normalizeText(answer));
    }
    if (type === 'multi_select') {
      const want = uniqInts(q.correct_options).sort((a, b) => a - b);
      const got = uniqInts(answer).sort((a, b) => a - b);
      return want.length === got.length && want.every((v, i) => v === got[i]);
    }
    if (type === 'ordering') {
      const want = Array.isArray(q.correct_options) && q.correct_options.length ? q.correct_options.map(Number) : (q.options || []).map((_, i) => i);
      const got = Array.isArray(answer) ? answer.map(Number) : [];
      return want.length === got.length && want.every((v, i) => v === got[i]);
    }
  } catch { /* fall through */ }
  return false;
}

/** Is this answer value well-formed for the question type (before scoring)? */
export function isAnswerShapeValid(q, answer) {
  const type = q?.question_type || 'mcq';
  const len = (q?.options || []).length;
  if (type === 'mcq' || type === 'true_false') return isInt(Number(answer)) && Number(answer) >= 0 && Number(answer) < len;
  if (type === 'type_answer') return typeof answer === 'string' && answer.length <= 200;
  if (type === 'multi_select' || type === 'ordering') {
    return Array.isArray(answer) && answer.length <= len && answer.every((i) => isInt(Number(i)) && Number(i) >= 0 && Number(i) < len);
  }
  return false;
}

/**
 * Deterministic permutation of 0..n-1 derived from a seed string (xmur3 hash + mulberry32 PRNG).
 * perm[shownPosition] = originalIndex. Never the identity for n > 1.
 * The seed must come from a server secret (HMAC) in live play so clients cannot reverse it.
 */
export function orderingPermutation(seedString, n) {
  const perm = Array.from({ length: n }, (_, i) => i);
  let h = 1779033703 ^ String(seedString).length;
  const str = String(seedString);
  for (let i = 0; i < str.length; i += 1) {
    h = Math.imul(h ^ str.charCodeAt(i), 3432918353);
    h = (h << 13) | (h >>> 19);
  }
  let a = h >>> 0;
  const rnd = () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  for (let i = n - 1; i > 0; i -= 1) {
    const j = Math.floor(rnd() * (i + 1));
    [perm[i], perm[j]] = [perm[j], perm[i]];
  }
  if (n > 1 && perm.every((v, i) => v === i)) perm.push(perm.shift());
  return perm;
}

/** Map an answer expressed as indexes into the SHOWN (shuffled) options back to original indexes. Returns null if malformed. */
export function mapShownToOriginal(perm, shownAnswer) {
  if (!Array.isArray(perm) || !Array.isArray(shownAnswer)) return null;
  const out = [];
  for (const v of shownAnswer) {
    const i = Number(v);
    if (!Number.isInteger(i) || i < 0 || i >= perm.length) return null;
    out.push(perm[i]);
  }
  return out;
}

/**
 * The question as players may see it during a live round: no answer key.
 * Ordering questions are served with `options` already permuted (no display_order); the player answers
 * with indexes into the shown options and the server maps back with orderingPermutation(seed, n).
 * Pass { seed } (server-secret derived) whenever the answer will be scored; without a seed the shuffle is
 * random and meant only for browsing.
 */
export function stripAnswerKey(q, opts = {}) {
  if (!q) return q;
  // eslint-disable-next-line no-unused-vars
  const { correct_option, correct_options, accepted_answers, display_order, ...rest } = q;
  if (q.question_type === 'type_answer') rest.options = [];
  if (q.question_type === 'ordering' && Array.isArray(q.options)) {
    const perm = opts.seed !== undefined && opts.seed !== null
      ? orderingPermutation(opts.seed, q.options.length)
      : orderingPermutation(`${Math.random()}:${Date.now()}`, q.options.length);
    rest.options = perm.map((i) => q.options[i]);
  }
  return rest;
}

/** Human-readable correct answer, for reviews, reports and practice. */
export function describeCorrectAnswer(q) {
  const type = q?.question_type || 'mcq';
  const opts = q?.options || [];
  if (type === 'type_answer') return (q.accepted_answers || opts).join(' / ');
  if (type === 'multi_select') return (q.correct_options || []).map((i) => opts[i]).join(', ');
  if (type === 'ordering') return (q.correct_options || opts.map((_, i) => i)).map((i) => opts[i]).join(' → ');
  return opts[Number(q.correct_option)] ?? '';
}

/** Human-readable version of a player's answer. */
export function describeAnswer(q, answer) {
  const type = q?.question_type || 'mcq';
  const opts = q?.options || [];
  if (answer === null || answer === undefined) return 'No answer';
  if (type === 'type_answer') return String(answer);
  if (Array.isArray(answer)) return answer.map((i) => opts[Number(i)] ?? '?').join(type === 'ordering' ? ' → ' : ', ');
  return opts[Number(answer)] ?? 'No answer';
}
