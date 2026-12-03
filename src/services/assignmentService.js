import crypto from 'crypto';
import { supabase } from '../config/supabase.js';
import { quizService } from './quizService.js';
import { hmacSeed } from '../utils/cryptoUtils.js';
import { canAccessQuiz } from './quizAccess.js';
import { isAdminAccount } from '../utils/adminCheck.js';
import {
  decodeQuestionRow, isAnswerCorrect, isAnswerShapeValid, stripAnswerKey, describeCorrectAnswer,
  orderingPermutation, mapShownToOriginal, sortByPosition,
} from '../shared/questionTypes.js';

/**
 * Self-paced homework. The server is the only judge: answers are scored here and
 * stored on the attempt row; the client never receives an answer key until the
 * assignment settings allow it.
 */

export const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no 0/O/1/I
export const CODE_LENGTH = 8;
export const POINTS_PER_CORRECT = 1000;
const SHOW_MODES = ['submit', 'due', 'never'];

export class AssignmentError extends Error {
  constructor(status, message, code) {
    super(message);
    this.statusCode = status;
    this.code = code || 'ASSIGNMENT_ERROR';
  }
}

const MIGRATION_CODES = new Set(['42703', '42P01', 'PGRST204', 'PGRST205']);
function dbFail(error, what) {
  if (error && (MIGRATION_CODES.has(error.code) || /relation .* does not exist|schema cache/i.test(error.message || ''))) {
    return new AssignmentError(503, 'This feature needs a database update', 'MIGRATION_PENDING');
  }
  return new AssignmentError(500, `${what}: ${error?.message || 'database error'}`, 'DB_ERROR');
}

export function generateCode() {
  let out = '';
  for (let i = 0; i < CODE_LENGTH; i += 1) out += CODE_ALPHABET[crypto.randomInt(CODE_ALPHABET.length)];
  return out;
}

export function normalizeCode(raw) {
  return String(raw || '').trim().toUpperCase();
}

export function cleanSettings(raw = {}) {
  const s = raw && typeof raw === 'object' ? raw : {};
  return {
    shuffle: s.shuffle === true,
    showAnswersAfter: SHOW_MODES.includes(s.showAnswersAfter) ? s.showAnswersAfter : 'submit',
  };
}

const isPastDue = (a) => !!a.due_at && new Date(a.due_at).getTime() <= Date.now();

/** Whether correct answers may be shown to a student right now. */
function mayReveal(a) {
  const mode = cleanSettings(a.settings).showAnswersAfter;
  if (mode === 'submit') return true;
  if (mode === 'due') return !!a.due_at && isPastDue(a);
  return false;
}

// Deterministic seeded permutation so the same student always sees the same order.
function seededOrder(n, seedStr) {
  const order = Array.from({ length: n }, (_, i) => i);
  let seed = crypto.createHash('sha256').update(String(seedStr)).digest().readUInt32BE(0) || 1;
  const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
  for (let i = n - 1; i > 0; i -= 1) {
    const j = Math.floor(rnd() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  return order;
}

// Serialises answer writes per attempt so a double-click cannot overwrite an answer.
const locks = new Map();
async function withLock(key, fn) {
  const prev = locks.get(key) || Promise.resolve();
  let release;
  const next = new Promise((r) => { release = r; });
  const chain = prev.then(() => next);
  locks.set(key, chain);
  await prev;
  try { return await fn(); } finally {
    release();
    if (locks.get(key) === chain) locks.delete(key);
  }
}

async function loadQuestions(quizId) {
  const { data, error } = await supabase
    .from('questions').select('*').eq('quiz_id', quizId).order('created_at', { ascending: true });
  if (!error && data && data.length) return sortByPosition(data.map(decodeQuestionRow));
  // In-memory / offline quiz fallback
  try {
    const quiz = await quizService.getQuizById(quizId);
    return (quiz?.questions || []).map((q) => decodeQuestionRow(q));
  } catch {
    return [];
  }
}

function orderedQuestions(questions, assignment, attemptId) {
  if (!cleanSettings(assignment.settings).shuffle) return questions;
  return seededOrder(questions.length, attemptId).map((i) => questions[i]);
}

async function getAssignmentByCode(code) {
  const { data, error } = await supabase.from('assignments').select('*').eq('code', normalizeCode(code)).maybeSingle();
  if (error) throw dbFail(error, 'Could not load assignment');
  if (!data) throw new AssignmentError(404, 'Homework not found. Check the link.', 'NOT_FOUND');
  return data;
}

async function getAttempt(assignmentId, playerId) {
  const { data, error } = await supabase
    .from('assignment_attempts').select('*').eq('assignment_id', assignmentId).eq('player_id', playerId).maybeSingle();
  if (error) throw dbFail(error, 'Could not load attempt');
  return data || null;
}

const attemptView = (att) => (att ? {
  started: true,
  completed: !!att.completed_at,
  score: att.completed_at ? att.score : undefined,
  correct: att.completed_at ? att.correct_count : undefined,
  total: att.total,
  answered: Array.isArray(att.answers) ? att.answers.length : 0,
} : { started: false, completed: false });

function recompute(answers) {
  const correct = answers.filter((a) => a.isCorrect).length;
  return { correct_count: correct, score: correct * POINTS_PER_CORRECT };
}

export const assignmentService = {
  async create({ hostId, quizId, title, dueAt, settings }) {
    // Owners and co-hosts may assign (see quizAccess.js).
    const access = await canAccessQuiz(hostId, quizId, 'host');
    if (!access.exists) throw new AssignmentError(404, 'Quiz not found', 'NOT_FOUND');
    if (!access.allowed) throw new AssignmentError(403, 'You can only assign your own or co-hosted quizzes', 'FORBIDDEN');
    const questions = await loadQuestions(quizId);
    if (!questions.length) throw new AssignmentError(400, 'This quiz has no questions', 'EMPTY_QUIZ');
    let fallbackTitle = title;
    if (!fallbackTitle) {
      try { fallbackTitle = (await quizService.getQuizById(quizId))?.title; } catch { /* ignore */ }
    }
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const row = {
        quiz_id: quizId, host_id: hostId, code: generateCode(),
        title: fallbackTitle || 'Homework', due_at: dueAt || null, settings: cleanSettings(settings),
      };
      const { data, error } = await supabase.from('assignments').insert([row]).select('*').single();
      if (!error) return data;
      if (error.code === '23505') continue; // code collision, retry
      throw dbFail(error, 'Could not create assignment');
    }
    throw new AssignmentError(500, 'Could not generate a unique code, try again', 'CODE_COLLISION');
  },

  async listForHost(hostId) {
    const { data, error } = await supabase
      .from('assignments').select('*').eq('host_id', hostId).order('created_at', { ascending: false });
    if (error) throw dbFail(error, 'Could not list assignments');
    const rows = data || [];
    if (!rows.length) return [];
    const { data: attempts, error: aErr } = await supabase
      .from('assignment_attempts').select('assignment_id, completed_at').in('assignment_id', rows.map((r) => r.id));
    if (aErr) throw dbFail(aErr, 'Could not count attempts');
    const counts = {};
    for (const a of attempts || []) {
      const c = counts[a.assignment_id] || (counts[a.assignment_id] = { started: 0, completed: 0 });
      c.started += 1;
      if (a.completed_at) c.completed += 1;
    }
    return rows.map((r) => ({ ...r, attempts_started: counts[r.id]?.started || 0, attempts_completed: counts[r.id]?.completed || 0 }));
  },

  async results(assignmentId, identity) {
    const { data: a, error } = await supabase.from('assignments').select('*').eq('id', assignmentId).maybeSingle();
    if (error) throw dbFail(error, 'Could not load assignment');
    if (!a) throw new AssignmentError(404, 'Assignment not found', 'NOT_FOUND');
    if (a.host_id !== identity.userId && !(await isAdminAccount(identity))) {
      throw new AssignmentError(403, 'Only the host can see these results', 'FORBIDDEN');
    }
    const { data: attempts, error: aErr } = await supabase.from('assignment_attempts').select('*').eq('assignment_id', a.id);
    if (aErr) throw dbFail(aErr, 'Could not load attempts');
    const ids = (attempts || []).map((x) => x.player_id);
    const names = {};
    if (ids.length) {
      const { data: users } = await supabase.from('users').select('id, username, full_name, email').in('id', ids);
      for (const u of users || []) names[u.id] = u.full_name || u.username || u.email || 'Student';
    }
    const questions = await loadQuestions(a.quiz_id);
    const students = (attempts || []).map((x) => ({
      playerId: x.player_id,
      name: names[x.player_id] || 'Student',
      score: x.score,
      correct: x.correct_count,
      total: x.total,
      answered: Array.isArray(x.answers) ? x.answers.length : 0,
      startedAt: x.started_at,
      completedAt: x.completed_at,
    })).sort((p, q) => q.score - p.score || String(p.name).localeCompare(String(q.name)));

    // Per-question accuracy, keyed by question id so shuffled orders still line up.
    const stats = new Map();
    for (const x of attempts || []) {
      for (const ans of Array.isArray(x.answers) ? x.answers : []) {
        const key = ans.questionId || `idx:${ans.questionIndex}`;
        const s = stats.get(key) || { answered: 0, correct: 0 };
        s.answered += 1;
        if (ans.isCorrect) s.correct += 1;
        stats.set(key, s);
      }
    }
    const perQuestion = questions.map((q, i) => {
      const s = stats.get(q.id) || { answered: 0, correct: 0 };
      return {
        questionId: q.id, index: i, text: q.question_text, answered: s.answered, correct: s.correct,
        accuracy: s.answered ? Math.round((s.correct / s.answered) * 100) : null,
      };
    });
    return {
      assignment: { id: a.id, code: a.code, title: a.title, due_at: a.due_at, settings: cleanSettings(a.settings), created_at: a.created_at },
      students, perQuestion,
    };
  },

  async remove(assignmentId, identity) {
    const { data: a, error } = await supabase.from('assignments').select('id, host_id').eq('id', assignmentId).maybeSingle();
    if (error) throw dbFail(error, 'Could not load assignment');
    if (!a) throw new AssignmentError(404, 'Assignment not found', 'NOT_FOUND');
    if (a.host_id !== identity.userId && !(await isAdminAccount(identity))) {
      throw new AssignmentError(403, 'Only the host can delete this assignment', 'FORBIDDEN');
    }
    const { error: dErr } = await supabase.from('assignments').delete().eq('id', a.id);
    if (dErr) throw dbFail(dErr, 'Could not delete assignment');
  },

  // ---------- Student side ----------

  async info(code, userId) {
    const a = await getAssignmentByCode(code);
    const questions = await loadQuestions(a.quiz_id);
    const att = await getAttempt(a.id, userId);
    return {
      title: a.title, dueAt: a.due_at, closed: isPastDue(a), questionCount: questions.length,
      settings: cleanSettings(a.settings), attempt: attemptView(att),
    };
  },

  async start(code, userId) {
    const a = await getAssignmentByCode(code);
    let att = await getAttempt(a.id, userId);
    if (!att && isPastDue(a)) throw new AssignmentError(403, 'This homework is past its due date', 'PAST_DUE');
    const questions = await loadQuestions(a.quiz_id);
    if (!questions.length) throw new AssignmentError(400, 'This homework has no questions', 'EMPTY_QUIZ');
    if (!att) {
      const { data, error } = await supabase.from('assignment_attempts')
        .insert([{ assignment_id: a.id, player_id: userId, total: questions.length, answers: [] }]).select('*').single();
      if (error && error.code === '23505') att = await getAttempt(a.id, userId);
      else if (error) throw dbFail(error, 'Could not start attempt');
      else att = data;
    }
    const ordered = orderedQuestions(questions, a, att.id);
    const answers = Array.isArray(att.answers) ? att.answers : [];
    return {
      title: a.title, dueAt: a.due_at,
      // Ordering options are served pre-shuffled with an HMAC(secret, attempt, index) permutation.
      questions: ordered.slice(0, att.total).map((q, i) => stripAnswerKey(q, { seed: hmacSeed('hw-ordering', att.id, i) })),
      answered: answers.map((x) => ({ questionIndex: x.questionIndex, isCorrect: x.isCorrect })),
      completed: !!att.completed_at,
      attempt: attemptView(att),
    };
  },

  async answer(code, userId, { questionIndex, answer }) {
    const a = await getAssignmentByCode(code);
    const att0 = await getAttempt(a.id, userId);
    if (!att0) throw new AssignmentError(409, 'Start the homework first', 'NOT_STARTED');
    return withLock(att0.id, async () => {
      const att = await getAttempt(a.id, userId);
      if (att.completed_at) throw new AssignmentError(409, 'You already submitted this homework', 'ALREADY_FINISHED');
      if (isPastDue(a)) throw new AssignmentError(403, 'This homework is past its due date', 'PAST_DUE');
      const questions = orderedQuestions(await loadQuestions(a.quiz_id), a, att.id).slice(0, att.total);
      const q = questions[questionIndex];
      if (!q) throw new AssignmentError(400, 'No such question', 'BAD_QUESTION');
      const answers = Array.isArray(att.answers) ? [...att.answers] : [];
      if (answers.some((x) => x.questionIndex === questionIndex)) {
        throw new AssignmentError(409, 'You already answered this question', 'ALREADY_ANSWERED');
      }
      if (!isAnswerShapeValid(q, answer)) throw new AssignmentError(400, 'Invalid answer format', 'BAD_ANSWER');
      let scored = answer;
      if (q.question_type === 'ordering') {
        // Answer is indexes into the shuffled options the student was shown.
        scored = mapShownToOriginal(orderingPermutation(hmacSeed('hw-ordering', att.id, questionIndex), (q.options || []).length), answer) ?? [-1];
      }
      const isCorrect = isAnswerCorrect(q, scored);
      answers.push({ questionIndex, questionId: q.id || null, answer, isCorrect, answeredAt: new Date().toISOString() });
      const { error } = await supabase.from('assignment_attempts')
        .update({ answers, ...recompute(answers) }).eq('id', att.id);
      if (error) throw dbFail(error, 'Could not save answer');
      const out = { isCorrect, answered: answers.length, total: att.total };
      if (mayReveal(a)) out.correctAnswer = describeCorrectAnswer(q);
      return out;
    });
  },

  async finish(code, userId) {
    const a = await getAssignmentByCode(code);
    const att0 = await getAttempt(a.id, userId);
    if (!att0) throw new AssignmentError(409, 'Start the homework first', 'NOT_STARTED');
    return withLock(att0.id, async () => {
      let att = await getAttempt(a.id, userId);
      if (!att.completed_at) {
        const answers = Array.isArray(att.answers) ? att.answers : [];
        const patch = { ...recompute(answers), completed_at: new Date().toISOString() };
        const { data, error } = await supabase.from('assignment_attempts').update(patch).eq('id', att.id).select('*').single();
        if (error) throw dbFail(error, 'Could not submit');
        att = data;
      }
      const out = { score: att.score, correct: att.correct_count, total: att.total, completedAt: att.completed_at };
      if (mayReveal(a)) {
        const questions = orderedQuestions(await loadQuestions(a.quiz_id), a, att.id).slice(0, att.total);
        const byIdx = new Map((att.answers || []).map((x) => [x.questionIndex, x]));
        out.review = questions.map((q, i) => ({
          index: i, text: q.question_text, isCorrect: byIdx.get(i)?.isCorrect === true,
          answered: byIdx.has(i), correctAnswer: describeCorrectAnswer(q),
        }));
      }
      return out;
    });
  },
};

export default assignmentService;
