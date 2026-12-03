import { supabase } from '../config/supabase.js';
import { BADGES, dayDiff } from '../shared/badges.js';

/**
 * Progress / XP / streaks / badges / course leaderboards.
 * Nothing is stored: everything is computed from session_results (+ game_sessions
 * dates, + assignment_attempts when that table exists, + quizzes.course).
 *
 * XP = floor(final_score / 10) + 50 per game played + 25 per completed homework.
 * Days are Asia/Kolkata calendar days. Semesters: H1 = Jan-Jun, H2 = Jul-Dec.
 */

export const XP_PER_GAME = 50;
export const XP_PER_HOMEWORK = 25;
const IST_OFFSET_MS = 5.5 * 3600 * 1000;
const MAX_GAME_ROWS = 1000;
const MAX_BOARD_ROWS = 5000;
const MISSING_CODES = new Set(['42703', '42P01', 'PGRST204', 'PGRST205', 'PGRST200']);

export const isMissingSchema = (error) => !!error && (MISSING_CODES.has(error.code) || /does not exist|schema cache/i.test(error.message || ''));

// ---- Pure helpers (unit tested) ------------------------------------------

/** IST calendar day key (YYYY-MM-DD) and hour for an instant. */
export function istParts(input) {
  const t = new Date(input).getTime();
  const shifted = new Date(t + IST_OFFSET_MS);
  return { day: shifted.toISOString().slice(0, 10), hour: shifted.getUTCHours() };
}

export const gameXp = (finalScore) => Math.max(0, Math.floor((Number(finalScore) || 0) / 10)) + XP_PER_GAME;
export const totalXp = (games, homework = []) =>
  games.reduce((n, g) => n + gameXp(g.score), 0) + homework.length * XP_PER_HOMEWORK;

/** XP needed to REACH a level (level 1 = 0, 2 = 100, 3 = 300, 4 = 600 ...). */
export const xpForLevel = (level) => 50 * level * (level - 1);

export function levelFromXp(xp) {
  const x = Math.max(0, Math.floor(Number(xp) || 0));
  let level = Math.max(1, Math.floor((1 + Math.sqrt(1 + x / 12.5)) / 2));
  while (xpForLevel(level + 1) <= x) level += 1;
  while (level > 1 && xpForLevel(level) > x) level -= 1;
  return level;
}

export function levelInfo(xp) {
  const x = Math.max(0, Math.floor(Number(xp) || 0));
  const level = levelFromXp(x);
  const floor = xpForLevel(level);
  const next = xpForLevel(level + 1);
  return { level, xp: x, levelStartXp: floor, nextLevelXp: next, xpIntoLevel: x - floor, xpForNext: next - floor };
}

/** Semester key for an instant, e.g. 2026-H2 (Jul-Dec). */
export function semesterKey(input = new Date()) {
  const { day } = istParts(input);
  return `${day.slice(0, 4)}-${Number(day.slice(5, 7)) >= 7 ? 'H2' : 'H1'}`;
}

/** { key, start, end (exclusive), label } for a key like 2026-H2; null if malformed. */
export function semesterRange(key) {
  const m = /^(\d{4})-H([12])$/.exec(key || '');
  if (!m) return null;
  const y = Number(m[1]);
  const h2 = m[2] === '2';
  const start = new Date(`${y}-${h2 ? '07' : '01'}-01T00:00:00+05:30`);
  const end = h2 ? new Date(`${y + 1}-01-01T00:00:00+05:30`) : new Date(`${y}-07-01T00:00:00+05:30`);
  return { key, start, end, label: `${h2 ? 'Jul-Dec' : 'Jan-Jun'} ${y}` };
}

/** Current streak (alive if the last active day is today or yesterday) and best streak. */
export function computeStreaks(days, today) {
  const uniq = [...new Set(days)].sort();
  let best = 0;
  let run = 0;
  uniq.forEach((d, i) => {
    run = i > 0 && dayDiff(uniq[i - 1], d) === 1 ? run + 1 : 1;
    if (run > best) best = run;
  });
  let current = 0;
  if (uniq.length) {
    const gap = dayDiff(uniq[uniq.length - 1], today);
    if (gap === 0 || gap === 1) current = run;
  }
  return { current, best, activeToday: uniq.includes(today), days: uniq };
}

/** Rank = 1 + number of players with a strictly higher score in that session. */
export function rankInSession(score, sessionScores) {
  return 1 + sessionScores.filter((s) => s > score).length;
}

export function evaluateBadges(ctx) {
  return BADGES.map((b) => {
    const earnedAt = b.rule(ctx);
    return { id: b.id, name: b.name, description: b.description, icon: b.icon, earned: !!earnedAt, earnedAt: earnedAt || null };
  });
}

/** Whole progress payload from normalised games/homework. `now` is injectable for tests. */
export function buildProgress({ games, homework = [], now = new Date() }) {
  const sortedGames = [...games].sort((a, b) => new Date(a.at) - new Date(b.at));
  const sortedHw = [...homework].sort((a, b) => new Date(a.at) - new Date(b.at));
  const today = istParts(now).day;
  const streak = computeStreaks([...sortedGames, ...sortedHw].map((e) => e.day), today);
  const xp = totalXp(sortedGames, sortedHw);
  return {
    ...levelInfo(xp),
    gamesPlayed: sortedGames.length,
    homeworkCompleted: sortedHw.length,
    streak: { current: streak.current, best: streak.best, activeToday: streak.activeToday },
    badges: evaluateBadges({ games: sortedGames, homework: sortedHw, streakDays: streak.days }),
  };
}

/** Aggregate result rows into XP-ranked players (ties share a rank). */
export function rankPlayers(rows) {
  const by = new Map();
  for (const r of rows) {
    const cur = by.get(r.player_id) || { playerId: r.player_id, xp: 0, games: 0, nickname: null };
    if (!cur.nickname && r.nickname) cur.nickname = String(r.nickname).slice(0, 60);
    cur.xp += gameXp(r.final_score);
    cur.games += 1;
    by.set(r.player_id, cur);
  }
  const list = [...by.values()].sort((a, b) => b.xp - a.xp || b.games - a.games);
  let rank = 0;
  list.forEach((p, i) => {
    if (i === 0 || p.xp !== list[i - 1].xp) rank = i + 1;
    p.rank = rank;
  });
  return list;
}

// ---- Data access ---------------------------------------------------------

const num = (v) => (v === null || v === undefined || v === '' || Number.isNaN(Number(v)) ? null : Number(v));

function normaliseGame(row, sessionScores) {
  const gs = row.game_sessions || {};
  const at = gs.end_time || gs.start_time || row.created_at;
  const { day, hour } = istParts(at);
  const score = Number(row.final_score) || 0;
  const scores = sessionScores || [];
  return {
    sessionId: row.session_id,
    at: new Date(at).toISOString(),
    day,
    hour,
    score,
    rank: scores.length ? rankInSession(score, scores) : null,
    playerCount: scores.length,
    correct: num(row.correct_count),
    total: num(gs.quizzes?.questions?.[0]?.count),
    quizTitle: gs.quizzes?.title || null,
    course: gs.quizzes?.course || null,
  };
}

/** Completed homework for a user; silently empty if assignment_attempts is missing or shaped differently. */
async function loadHomework(userId, range) {
  for (const col of ['player_id', 'user_id']) {
    try {
      const { data, error } = await supabase.from('assignment_attempts').select('*').eq(col, userId).limit(500);
      if (error) { if (isMissingSchema(error)) continue; return []; }
      return (data || [])
        .map((r) => ({ at: r.completed_at || r.submitted_at || (['completed', 'submitted'].includes(r.status) ? r.updated_at || r.created_at : null) }))
        .filter((r) => r.at && new Date(r.at) >= range.start && new Date(r.at) < range.end)
        .map((r) => ({ at: new Date(r.at).toISOString(), day: istParts(r.at).day }));
    } catch { return []; }
  }
  return [];
}

function sessionResultsQuery(userId, range, quizCols) {
  return supabase
    .from('session_results')
    .select(`*, game_sessions!inner(start_time, end_time, quiz_id, quizzes(${quizCols}))`)
    .eq('player_id', userId)
    .gte('game_sessions.start_time', range.start.toISOString())
    .lt('game_sessions.start_time', range.end.toISOString())
    .order('created_at', { ascending: false })
    .limit(MAX_GAME_ROWS);
}

export const progressService = {
  resolveSemester(key) {
    return semesterRange(key || semesterKey());
  },

  async getUserProgress(userId, range) {
    // Select 1: the user's results in the semester with session + quiz info.
    let { data: rows, error } = await sessionResultsQuery(userId, range, 'title, course, questions(count)');
    if (error && isMissingSchema(error)) {
      // quizzes.course not migrated yet: retry without it.
      ({ data: rows, error } = await sessionResultsQuery(userId, range, 'title, questions(count)'));
    }
    if (error && isMissingSchema(error)) ({ data: rows, error } = await sessionResultsQuery(userId, range, 'title'));
    if (error) throw new Error(error.message);

    // Select 2: everyone's score in those sessions, for podium ranking.
    const sessionIds = [...new Set((rows || []).map((r) => r.session_id))].slice(0, 500);
    const scoresBySession = new Map();
    if (sessionIds.length) {
      const { data: all } = await supabase
        .from('session_results')
        .select('session_id, final_score')
        .in('session_id', sessionIds)
        .limit(MAX_BOARD_ROWS);
      for (const r of all || []) {
        if (!scoresBySession.has(r.session_id)) scoresBySession.set(r.session_id, []);
        scoresBySession.get(r.session_id).push(Number(r.final_score) || 0);
      }
    }
    const games = (rows || []).map((r) => normaliseGame(r, scoresBySession.get(r.session_id)));
    const homework = await loadHomework(userId, range);
    const progress = buildProgress({ games, homework });
    const recentGames = [...games].sort((a, b) => new Date(b.at) - new Date(a.at)).slice(0, 10).map((g) => ({
      sessionId: g.sessionId, at: g.at, score: g.score, rank: g.rank, playerCount: g.playerCount,
      xp: gameXp(g.score), quizTitle: g.quizTitle, course: g.course,
    }));
    return { semester: { key: range.key, label: range.label }, ...progress, recentGames };
  },

  /** Distinct course names the user has played or hosts (2 selects). */
  async listCourses(userId) {
    const [played, hosted] = await Promise.all([
      supabase.from('session_results').select('game_sessions!inner(quizzes!inner(course))').eq('player_id', userId).not('game_sessions.quizzes.course', 'is', null).limit(MAX_GAME_ROWS),
      supabase.from('game_sessions').select('quizzes!inner(course)').eq('host_id', userId).not('quizzes.course', 'is', null).limit(MAX_GAME_ROWS),
    ]);
    for (const r of [played, hosted]) {
      if (r.error) {
        if (isMissingSchema(r.error)) return { migrationPending: true, courses: [] };
        throw new Error(r.error.message);
      }
    }
    const set = new Set();
    for (const r of played.data || []) { const c = r.game_sessions?.quizzes?.course; if (c) set.add(String(c).trim()); }
    for (const r of hosted.data || []) { const c = r.quizzes?.course; if (c) set.add(String(c).trim()); }
    return { migrationPending: false, courses: [...set].filter(Boolean).sort((a, b) => a.localeCompare(b)) };
  },

  /** Top 50 by XP in a course for a semester + the caller's own rank. */
  async courseLeaderboard(course, range, userId) {
    const { data: rows, error } = await supabase
      .from('session_results')
      .select('*, game_sessions!inner(start_time, quizzes!inner(course))')
      .eq('game_sessions.quizzes.course', course)
      .gte('game_sessions.start_time', range.start.toISOString())
      .lt('game_sessions.start_time', range.end.toISOString())
      .limit(MAX_BOARD_ROWS);
    if (error) {
      if (isMissingSchema(error)) return { migrationPending: true };
      throw new Error(error.message);
    }
    const ranked = rankPlayers(rows || []);
    const top = ranked.slice(0, 50);
    const meIdx = ranked.findIndex((p) => p.playerId === userId);
    const need = new Set(top.map((p) => p.playerId));
    if (meIdx >= 0) need.add(userId);
    const names = await this._displayNames([...need]);
    const shape = (p) => ({ rank: p.rank, name: p.nickname || names.get(p.playerId) || 'Player', xp: p.xp, games: p.games, level: levelFromXp(p.xp), isMe: p.playerId === userId });
    return {
      migrationPending: false,
      entries: top.map(shape),
      me: meIdx >= 0 ? shape(ranked[meIdx]) : null,
      totalPlayers: ranked.length,
    };
  },

  /** Fallback display names (full_name, else username). Never email. */
  async _displayNames(ids) {
    const map = new Map();
    if (!ids.length) return map;
    const res = await supabase.from('users').select('id, full_name, username').in('id', ids);
    for (const u of res.data || []) map.set(u.id, String(u.full_name || u.username || 'Player').slice(0, 60));
    return map;
  },
};

export default progressService;
