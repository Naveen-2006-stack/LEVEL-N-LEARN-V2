import { redis } from '../config/redis.js';
import { supabase } from '../config/supabase.js';
import { quizService } from './quizService.js';
import { decodeQuestionRow, describeAnswer, describeCorrectAnswer, isAnswerCorrect, normalizeText } from '../shared/questionTypes.js';

/**
 * Session reports + practice review.
 *
 * Live answers are logged in Redis (room:<pin>:answers) while the game runs, then
 * bulk-flushed to public.session_answers at teardown. If the table/column is not
 * migrated yet everything degrades: a bounded in-memory snapshot keeps reports
 * working for this process, and DB readers return MIGRATION_PENDING.
 */

const MIGRATION_CODES = new Set(['42703', '42P01', 'PGRST204', 'PGRST205']);
export const isMigrationError = (err) => !!err && (MIGRATION_CODES.has(err.code) || /does not exist|schema cache/i.test(err.message || ''));

const warned = new Set();
const warnOnce = (key, msg) => { if (!warned.has(key)) { warned.add(key); console.warn(`[Reports] ${msg}`); } };

/** sessionId -> snapshot of a finished session (bounded). */
const memory = new Map();
const MEMORY_LIMIT = 100;

const answersKey = (pin) => `room:${pin}:answers`;

/** Make any stored question look like the shared shape (idempotent). */
export function shapeQuestion(q) {
  if (!q) return q;
  if (q.question_type || Array.isArray(q.options)) {
    return {
      ...q,
      options: Array.isArray(q.options) ? q.options : [],
      question_type: q.question_type || 'mcq',
      correct_options: q.correct_options ?? null,
      accepted_answers: q.accepted_answers ?? null,
      tags: q.tags || [],
    };
  }
  return decodeQuestionRow(q);
}

export const reportService = {
  _memory: memory,

  /* ------------------------------ engine side ------------------------------ */

  /** Log one scored answer for the room. Never throws (must not affect gameplay). */
  async recordAnswer(roomPin, { playerId, questionIndex, answer, isCorrect, responseTimeMs, points }) {
    try {
      let questionId = null;
      try {
        const qStr = await redis.get(`room:${roomPin}:questions`);
        questionId = qStr ? (JSON.parse(qStr)[questionIndex]?.id ?? null) : null;
      } catch { /* question id is optional */ }
      await redis.rpush(answersKey(roomPin), JSON.stringify({
        playerId,
        questionIndex: Number(questionIndex),
        questionId,
        answer: answer === undefined ? null : answer,
        isCorrect: !!isCorrect,
        responseTimeMs: Number.isFinite(Number(responseTimeMs)) ? Math.round(Number(responseTimeMs)) : null,
        points: Number(points) || 0,
      }));
      await redis.expire(answersKey(roomPin), 86400);
    } catch (e) {
      warnOnce('record', `could not log answer: ${e.message}`);
    }
  },

  /** Read the room's logged answers and per-player correct counts (before Redis is cleared). */
  async collectForTeardown(roomPin) {
    let answers = [];
    try {
      answers = (await redis.lrange(answersKey(roomPin), 0, -1)).map((s) => JSON.parse(s));
    } catch { /* none */ }
    const correctByPlayer = {};
    for (const a of answers) if (a.isCorrect) correctByPlayer[a.playerId] = (correctByPlayer[a.playerId] || 0) + 1;
    let questions = [];
    try {
      const qStr = await redis.get(`room:${roomPin}:questions`);
      if (qStr) questions = JSON.parse(qStr);
    } catch { /* none */ }
    return { answers, correctByPlayer, questions, userIds: {} };
  },

  /**
   * Upsert session_results, retrying without new columns if they are not migrated.
   */
  async upsertResults(rows) {
    let { error } = await supabase.from('session_results').upsert(rows, { onConflict: 'session_id, player_id' });
    if (error && isMigrationError(error)) {
      warnOnce('results', 'session_results new columns missing (migration pending); saving without it');
      const stripped = rows.map(({ correct_count, nickname, avatar, team, ...rest }) => rest);
      ({ error } = await supabase.from('session_results').upsert(stripped, { onConflict: 'session_id, player_id' }));
    }
    return { error };
  },

  /** Persist the answer log and keep an in-memory snapshot. Never throws. */
  async flush(roomPin, ctx, { sessionId, meta, leaderboard }) {
    // question-swap: which question each player wrote (account id -> question index). Kept
    // server-side only, so reports don't count a sat-out question as missed.
    const ownByUser = {};
    if (meta?.mode === 'swap') {
      (ctx.questions || []).forEach((q, i) => {
        const uid = q?.author_id ? ctx.userIds[q.author_id] : null;
        if (uid) ownByUser[uid] = i;
      });
      try {
        await supabase.from('game_sessions').update({ settings: { mode: 'swap', own: ownByUser } }).eq('id', sessionId);
      } catch { /* best effort: reports then fall back to plain totals */ }
    }
    try {
      const rows = [];
      const mapped = [];
      for (const a of ctx.answers) {
        const userId = ctx.userIds[a.playerId];
        if (!userId) continue;
        const row = {
          session_id: sessionId,
          player_id: userId,
          question_index: a.questionIndex,
          question_id: a.questionId && /^[0-9a-f-]{36}$/i.test(a.questionId) ? a.questionId : null,
          answer: a.answer,
          is_correct: a.isCorrect,
          response_time_ms: a.responseTimeMs,
          points: a.points,
        };
        rows.push(row);
        mapped.push({ ...row, question_id: a.questionId });
      }

      memory.set(sessionId, {
        session: {
          id: sessionId,
          host_id: meta.host_id,
          quiz_id: meta.quiz_id || null,
          room_pin: roomPin,
          start_time: meta.created_at ? new Date(Number(meta.created_at)).toISOString() : null,
          end_time: new Date().toISOString(),
          status: 'completed',
        },
        quizTitle: meta.mode === 'swap' ? 'Question Swap' : null, // question-swap
        ownByUser, // question-swap (never sent to clients)
        questions: (ctx.questions || []).map(({ author_id, ...q }) => q), // question-swap: authors stay private
        answers: mapped,
        results: leaderboard.map((p) => ({
          player_id: ctx.userIds[p.playerId] || null,
          nickname: p.username,
          final_score: p.score,
          correct_count: ctx.correctByPlayer[p.playerId] || 0,
          violation_logs: p.violationLogs || [],
        })),
      });
      while (memory.size > MEMORY_LIMIT) memory.delete(memory.keys().next().value);
      // Resolve the title lazily and cheaply (best effort).
      if (meta.quiz_id) {
        quizService.getQuizById(meta.quiz_id).then((q) => {
          const snap = memory.get(sessionId);
          if (snap && q?.title) snap.quizTitle = q.title;
        }).catch(() => {});
      }

      if (rows.length > 0) {
        const { error } = await supabase.from('session_answers').upsert(rows, { onConflict: 'session_id,player_id,question_index' });
        if (error) {
          if (isMigrationError(error)) warnOnce('answers', 'session_answers table missing (migration pending); answers kept in memory only');
          else console.error(`[Reports] session_answers insert failed: ${error.message}`);
        }
      }
    } catch (e) {
      warnOnce('flush', `flush failed: ${e.message}`);
    }
    try { await redis.del(answersKey(roomPin)); } catch { /* ignore */ }
  },

  /* ------------------------------ readers ------------------------------ */

  /** Load a session row (memory first, then DB). Returns { snap | session, ... } or null. */
  async loadSession(sessionId) {
    if (memory.has(sessionId)) return { source: 'memory', ...memory.get(sessionId) };
    if (!/^[0-9a-f-]{36}$/i.test(String(sessionId))) return null;
    try {
      const { data, error } = await supabase.from('game_sessions').select('*').eq('id', sessionId).maybeSingle();
      if (error || !data) return null;
      return { source: 'db', session: data };
    } catch { return null; }
  },

  async _questionsFor(loaded) {
    if (loaded.questions?.length) return loaded.questions.map(shapeQuestion);
    if (loaded.session.quiz_id) {
      try {
        const quiz = await quizService.getQuizById(loaded.session.quiz_id);
        loaded.quizTitle = loaded.quizTitle || quiz.title;
        return (quiz.questions || []).map(shapeQuestion);
      } catch { /* fall through */ }
    }
    return [];
  },

  async _quizTitle(loaded) {
    if (loaded.quizTitle) return loaded.quizTitle;
    if (loaded.session?.settings?.mode === 'swap') return 'Question Swap'; // question-swap
    if (loaded.session.quiz_id) {
      try { return (await quizService.getQuizById(loaded.session.quiz_id)).title; } catch { /* none */ }
    }
    return 'Live quiz';
  },

  /** Answers for a session. Returns { answers, pending }. */
  async _answers(loaded, { playerId } = {}) {
    if (loaded.source === 'memory') {
      const all = loaded.answers || [];
      return { answers: playerId ? all.filter((a) => a.player_id === playerId) : all, pending: false };
    }
    let q = supabase.from('session_answers').select('*').eq('session_id', loaded.session.id);
    if (playerId) q = q.eq('player_id', playerId);
    const { data, error } = await q;
    if (error) {
      if (isMigrationError(error)) return { answers: [], pending: true };
      throw new Error(error.message);
    }
    return { answers: data || [], pending: false };
  },

  async _results(loaded) {
    if (loaded.source === 'memory') {
      return loaded.results.map((r) => ({ ...r, name: r.nickname }));
    }
    const { data, error } = await supabase.from('session_results').select('*').eq('session_id', loaded.session.id);
    if (error) throw new Error(error.message);
    const ids = [...new Set((data || []).map((r) => r.player_id).filter(Boolean))];
    const names = {};
    if (ids.length) {
      const { data: users } = await supabase.from('users').select('id, username, full_name').in('id', ids);
      for (const u of users || []) names[u.id] = u.full_name || u.username;
    }
    return (data || []).map((r) => ({ ...r, name: names[r.player_id] || null }));
  },

  /** GET /sessions: the host's past sessions. */
  async listForHost(hostId, limit = 50) {
    const out = new Map();
    for (const [id, snap] of memory) {
      if (snap.session.host_id !== hostId) continue;
      const scores = snap.results.map((r) => r.final_score || 0);
      out.set(id, {
        id, quizTitle: snap.quizTitle || 'Live quiz', date: snap.session.end_time || snap.session.start_time,
        status: 'completed', roomPin: snap.session.room_pin, players: snap.results.length,
        avgScore: scores.length ? Math.round(scores.reduce((a, b) => a + b, 0) / scores.length) : 0,
      });
    }
    try {
      const { data: sessions, error } = await supabase.from('game_sessions').select('*')
        .eq('host_id', hostId).order('start_time', { ascending: false }).limit(limit);
      if (!error && sessions?.length) {
        const ids = sessions.map((s) => s.id);
        const quizIds = [...new Set(sessions.map((s) => s.quiz_id).filter(Boolean))];
        const titles = {};
        if (quizIds.length) {
          const { data: quizzes } = await supabase.from('quizzes').select('id, title').in('id', quizIds);
          for (const q of quizzes || []) titles[q.id] = q.title;
        }
        const { data: results } = await supabase.from('session_results').select('session_id, final_score').in('session_id', ids);
        const agg = {};
        for (const r of results || []) {
          const a = agg[r.session_id] || (agg[r.session_id] = { n: 0, sum: 0 });
          a.n += 1; a.sum += r.final_score || 0;
        }
        for (const s of sessions) {
          if (out.has(s.id)) continue;
          const a = agg[s.id] || { n: 0, sum: 0 };
          out.set(s.id, {
            id: s.id, quizTitle: titles[s.quiz_id] || (s.quiz_id ? 'Quiz' : s.settings?.mode === 'swap' ? 'Question Swap' : 'Demo quiz'),
            date: s.end_time || s.start_time, status: s.status, roomPin: s.room_pin,
            players: a.n, avgScore: a.n ? Math.round(a.sum / a.n) : 0,
          });
        }
      }
    } catch { /* DB unavailable: memory only */ }
    return [...out.values()].sort((a, b) => String(b.date).localeCompare(String(a.date))).slice(0, limit);
  },

  /** GET /sessions/:id/report */
  async buildReport(loaded) {
    const questions = await this._questionsFor(loaded);
    const results = await this._results(loaded);
    const { answers, pending } = await this._answers(loaded);
    const title = await this._quizTitle(loaded);
    return buildReport({ session: loaded.session, title, questions, results, answers, pending, ownByUser: ownMapOf(loaded) });
  },

  /** GET /sessions/:id/my-review */
  async buildReview(loaded, userId) {
    const { answers, pending } = await this._answers(loaded, { playerId: userId });
    if (pending) return { pending: true };
    let played = answers.length > 0;
    if (!played) {
      const results = await this._results(loaded).catch(() => []);
      played = results.some((r) => r.player_id === userId);
    }
    if (!played) return { played: false };
    const questions = await this._questionsFor(loaded);
    const byIndex = new Map(answers.map((a) => [Number(a.question_index), a]));
    const ownIdx = ownMapOf(loaded)[userId]; // question-swap: the question this player wrote (sat out)
    const items = questions.map((q, i) => {
      if (i === ownIdx) return null;
      const a = byIndex.get(i);
      return {
        index: i,
        question: q,
        answered: !!a,
        answer: a ? a.answer : null,
        isCorrect: a ? !!a.is_correct : false,
        yourAnswer: a ? describeAnswer(q, a.answer) : 'No answer',
        correctAnswer: describeCorrectAnswer(q),
      };
    });
    return {
      played: true,
      quizTitle: await this._quizTitle(loaded),
      questions: items.filter(Boolean),
      missedIndexes: items.filter((x) => x && !x.isCorrect).map((x) => x.index),
    };
  },
};

/** Pure aggregation, exported for tests. */
/** question-swap: account id -> index of the question that player wrote (server-side only). */
function ownMapOf(loaded) {
  const m = loaded?.ownByUser || loaded?.session?.settings?.own;
  return m && typeof m === 'object' ? m : {};
}

export function buildReport({ session, title, questions, results, answers, pending, ownByUser = {} }) {
  const total = questions.length;
  const byQ = new Map();
  for (const a of answers) {
    const i = Number(a.question_index);
    if (!byQ.has(i)) byQ.set(i, []);
    byQ.get(i).push(a);
  }
  const qStats = questions.map((q, i) => {
    const list = byQ.get(i) || [];
    const correct = list.filter((a) => a.is_correct).length;
    const times = list.map((a) => a.response_time_ms).filter((t) => Number.isFinite(t));
    return {
      index: i,
      id: q.id || null,
      text: q.question_text,
      type: q.question_type,
      correctAnswer: describeCorrectAnswer(q),
      attempts: list.length,
      correctCount: correct,
      accuracy: list.length ? Math.round((correct / list.length) * 100) : null,
      avgTimeMs: times.length ? Math.round(times.reduce((x, y) => x + y, 0) / times.length) : null,
      distribution: distributionFor(q, list),
    };
  });
  const mostMissed = qStats
    .filter((q) => q.attempts > 0 && q.accuracy < 100)
    .sort((a, b) => a.accuracy - b.accuracy || b.attempts - a.attempts)
    .slice(0, 5);

  const perPlayer = new Map();
  for (const a of answers) {
    const p = perPlayer.get(a.player_id) || { n: 0, c: 0, t: 0, tn: 0 };
    p.n += 1; if (a.is_correct) p.c += 1;
    if (Number.isFinite(a.response_time_ms)) { p.t += a.response_time_ms; p.tn += 1; }
    perPlayer.set(a.player_id, p);
  }
  const students = results.map((r) => {
    const p = perPlayer.get(r.player_id);
    const correctCount = p ? p.c : (Number.isFinite(r.correct_count) ? r.correct_count : null);
    // question-swap: a player's own question was never theirs to answer
    const myTotal = Number.isInteger(ownByUser[r.player_id]) ? Math.max(0, total - 1) : total;
    return {
      playerId: r.player_id,
      name: r.nickname || r.name || 'Player',
      realName: r.name || null,
      score: r.final_score || 0,
      correctCount,
      total: myTotal,
      accuracy: correctCount !== null && myTotal ? Math.round((correctCount / myTotal) * 100) : null,
      avgTimeMs: p && p.tn ? Math.round(p.t / p.tn) : null,
      violations: Array.isArray(r.violation_logs) ? r.violation_logs.length : 0,
    };
  }).sort((a, b) => b.score - a.score);

  const scores = students.map((s) => s.score);
  return {
    session: {
      id: session.id, quizTitle: title, roomPin: session.room_pin, status: session.status,
      startTime: session.start_time, endTime: session.end_time,
      players: students.length,
      avgScore: scores.length ? Math.round(scores.reduce((a, b) => a + b, 0) / scores.length) : 0,
      totalQuestions: total,
    },
    answersAvailable: !pending,
    questions: qStats,
    mostMissed,
    students,
  };
}

function distributionFor(q, list) {
  const type = q.question_type || 'mcq';
  if (type === 'type_answer') {
    const counts = new Map();
    for (const a of list) {
      const key = a.answer == null || a.answer === '' ? '(no answer)' : normalizeText(a.answer);
      counts.set(key, (counts.get(key) || 0) + 1);
    }
    return [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8)
      .map(([label, count]) => ({ label, count, correct: isAnswerCorrect(q, label) }));
  }
  if (type === 'ordering') {
    const right = list.filter((a) => a.is_correct).length;
    return [
      { label: 'Correct order', count: right, correct: true },
      { label: 'Wrong order', count: list.length - right, correct: false },
    ];
  }
  const opts = q.options || [];
  const counts = opts.map(() => 0);
  let none = 0;
  for (const a of list) {
    const picks = Array.isArray(a.answer) ? a.answer : (a.answer === null || a.answer === undefined || Number(a.answer) < 0 ? [] : [a.answer]);
    if (!picks.length) none += 1;
    for (const p of picks) if (counts[Number(p)] !== undefined) counts[Number(p)] += 1;
  }
  const correctSet = new Set(type === 'multi_select' ? (q.correct_options || []) : [Number(q.correct_option)]);
  const dist = opts.map((label, i) => ({ label, count: counts[i], correct: correctSet.has(i) }));
  if (none) dist.push({ label: 'No answer', count: none, correct: false });
  return dist;
}
