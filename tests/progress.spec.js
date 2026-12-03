import { test, expect } from '@playwright/test';
import {
  gameXp, totalXp, levelFromXp, xpForLevel, levelInfo, computeStreaks, istParts, semesterKey, semesterRange,
  buildProgress, rankPlayers, rankInSession,
} from '../src/services/progressService.js';
import { BADGES, streakReachedAt } from '../src/shared/badges.js';
import { signAuthToken } from '../src/utils/cryptoUtils.js';

const API = process.env.API_URL || 'http://localhost:4000';

const game = (iso, score, extra = {}) => {
  const { day, hour } = istParts(iso);
  return { at: new Date(iso).toISOString(), day, hour, score, rank: null, playerCount: 0, correct: null, total: null, ...extra };
};

test.describe('progress: pure functions', () => {
  test('XP: score/10 + 50 per game + 25 per homework', () => {
    expect(gameXp(0)).toBe(50);
    expect(gameXp(1234)).toBe(173);
    expect(totalXp([{ score: 100 }, { score: 0 }], [{}, {}])).toBe(60 + 50 + 50);
  });

  test('level curve is monotonic with exact thresholds', () => {
    expect([1, 2, 3, 4].map(xpForLevel)).toEqual([0, 100, 300, 600]);
    expect(levelFromXp(0)).toBe(1);
    expect(levelFromXp(99)).toBe(1);
    expect(levelFromXp(100)).toBe(2);
    expect(levelFromXp(299)).toBe(2);
    expect(levelFromXp(300)).toBe(3);
    expect(levelFromXp(-5)).toBe(1);
    let prev = 1;
    for (let xp = 0; xp < 20000; xp += 7) { const l = levelFromXp(xp); expect(l).toBeGreaterThanOrEqual(prev); prev = l; }
    expect(levelInfo(150)).toMatchObject({ level: 2, levelStartXp: 100, nextLevelXp: 300, xpIntoLevel: 50, xpForNext: 200 });
  });

  test('IST day/hour and semester windows', () => {
    expect(istParts('2026-12-01T19:00:00Z')).toEqual({ day: '2026-12-02', hour: 0 });
    expect(semesterKey('2026-12-03T10:00:00Z')).toBe('2026-H2');
    expect(semesterKey('2026-03-03T10:00:00Z')).toBe('2026-H1');
    expect(semesterKey('2026-06-30T19:00:00Z')).toBe('2026-H2'); // already 1 July in IST
    const r = semesterRange('2026-H2');
    expect(r.start.toISOString()).toBe('2026-06-30T18:30:00.000Z');
    expect(r.end.toISOString()).toBe('2026-12-31T18:30:00.000Z');
    expect(semesterRange('bogus')).toBeNull();
  });

  test('streaks: current alive until a day is missed, best across gaps', () => {
    const days = ['2026-11-01', '2026-11-02', '2026-11-03', '2026-11-10', '2026-11-11'];
    expect(computeStreaks(days, '2026-11-11')).toMatchObject({ current: 2, best: 3, activeToday: true });
    expect(computeStreaks(days, '2026-11-12')).toMatchObject({ current: 2, best: 3, activeToday: false });
    expect(computeStreaks(days, '2026-11-13').current).toBe(0);
    expect(computeStreaks([], '2026-11-13')).toMatchObject({ current: 0, best: 0 });
    expect(computeStreaks(['2026-11-01', '2026-11-01'], '2026-11-01')).toMatchObject({ current: 1, best: 1 });
    expect(streakReachedAt(days, 3)).toBe('2026-11-03T00:00:00+05:30');
    expect(streakReachedAt(days, 4)).toBeNull();
  });

  test('ranking: ties share a rank, podium needs 3+ players', () => {
    expect(rankInSession(300, [500, 300, 300, 100])).toBe(2);
    const ranked = rankPlayers([
      { player_id: 'a', final_score: 100 }, { player_id: 'b', final_score: 100 }, { player_id: 'c', final_score: 0 },
    ]);
    expect(ranked.map((p) => [p.playerId, p.rank])).toEqual([['a', 1], ['b', 1], ['c', 3]]);
  });

  test('badges: 12 defined, earned from fixtures with dates', () => {
    expect(BADGES).toHaveLength(12);
    expect(new Set(BADGES.map((b) => b.id)).size).toBe(12);
    const games = [
      game('2026-11-01T17:00:00Z', 200, { rank: 1, playerCount: 4, correct: 5, total: 5 }), // 22:30 IST, perfect, podium
      game('2026-11-02T08:00:00Z', 100, { rank: 4, playerCount: 4 }),
      game('2026-11-03T08:00:00Z', 160),
      game('2026-11-04T08:00:00Z', 400),
      game('2026-11-05T08:00:00Z', 10),
    ];
    const hw = Array.from({ length: 10 }, (_, i) => ({ at: `2026-11-0${(i % 5) + 1}T05:00:00.000Z`, day: `2026-11-0${(i % 5) + 1}` }));
    const p = buildProgress({ games, homework: hw, now: new Date('2026-11-05T10:00:00Z') });
    const by = Object.fromEntries(p.badges.map((b) => [b.id, b]));
    for (const id of ['first_game', 'games_5', 'streak_3', 'first_podium', 'perfect_game', 'homework_hero', 'night_owl', 'comeback']) {
      expect(by[id].earned, id).toBe(true);
      expect(by[id].earnedAt, id).toBeTruthy();
    }
    for (const id of ['games_25', 'games_100', 'streak_7', 'streak_30']) expect(by[id].earned, id).toBe(false);
    expect(by.comeback.earnedAt).toBe(games[2].at); // 100 -> 160 is the first +50% jump
    expect(p.streak).toMatchObject({ current: 5, best: 5, activeToday: true });
    expect(p.xp).toBe(totalXp(games, hw));
  });

  test('perfect_game stays locked without correct_count data', () => {
    const p = buildProgress({ games: [game('2026-11-01T08:00:00Z', 100)], now: new Date('2026-11-01T09:00:00Z') });
    expect(p.badges.find((b) => b.id === 'perfect_game').earned).toBe(false);
    expect(p.badges.find((b) => b.id === 'night_owl').earned).toBe(false);
  });
});

test.describe('progress: API smoke', () => {
  test('all endpoints reject unauthenticated callers', async ({ request }) => {
    for (const path of ['/api/me/progress', '/api/courses', '/api/courses/CS101/leaderboard']) {
      const res = await request.get(`${API}${path}`);
      expect(res.status(), path).toBe(401);
    }
  });

  test('bad semester is a 400, not a crash', async ({ request }) => {
    const token = signAuthToken({ userId: '00000000-0000-4000-8000-000000000001', email: 'smoke@srmist.edu.in' });
    const res = await request.get(`${API}/api/me/progress?semester=nope`, { headers: { Authorization: `Bearer ${token}` } });
    expect(res.status()).toBe(400);
  });

  test('authenticated progress responds with a well-formed body', async ({ request }) => {
    const token = signAuthToken({ userId: '00000000-0000-4000-8000-000000000001', email: 'smoke@srmist.edu.in' });
    const res = await request.get(`${API}/api/me/progress`, { headers: { Authorization: `Bearer ${token}` } });
    const body = await res.json();
    if (res.status() === 200) {
      expect(body.success).toBe(true);
      expect(body.badges).toHaveLength(12);
      expect(body.level).toBeGreaterThanOrEqual(1);
      expect(body.streak).toHaveProperty('best');
    } else {
      // Database unreachable in this environment: error must be a clean JSON error.
      expect(body.success).toBe(false);
      expect(typeof body.code).toBe('string');
    }
  });
});
