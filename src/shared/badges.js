/**
 * Badge definitions (shared by server and client).
 *
 * Each badge: { id, name, description, icon, rule }.
 *  - `icon` is a plain key; the client maps it to an icon component.
 *  - `rule(ctx)` returns the ISO timestamp the badge was earned, or null.
 *    ctx = { games, homework, streakDays } where games are sorted ascending:
 *      games[i] = { at, day, hour, score, rank, playerCount, correct, total }
 *    (`day` is the Asia/Kolkata calendar day YYYY-MM-DD, `hour` the IST hour;
 *     correct/total are null when the database has no such data).
 *    homework[i] = { at, day }; streakDays = sorted unique active IST days.
 * Rules are pure so they can be unit tested with fixtures.
 */

const nth = (list, n) => (list.length >= n ? list[n - 1].at : null);

/** Whole-day difference between two YYYY-MM-DD keys. */
export function dayDiff(a, b) {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400000);
}

/** Timestamp of the day on which a run of `n` consecutive days is first reached, else null. */
export function streakReachedAt(days, n) {
  let run = 0;
  let prev = null;
  for (const d of days) {
    run = prev && dayDiff(prev, d) === 1 ? run + 1 : 1;
    if (run >= n) return `${d}T00:00:00+05:30`;
    prev = d;
  }
  return null;
}

export const BADGES = [
  { id: 'first_game', name: 'First Steps', description: 'Play your first game.', icon: 'play', rule: ({ games }) => nth(games, 1) },
  { id: 'games_5', name: 'Warming Up', description: 'Play 5 games.', icon: 'flame', rule: ({ games }) => nth(games, 5) },
  { id: 'games_25', name: 'Regular', description: 'Play 25 games.', icon: 'target', rule: ({ games }) => nth(games, 25) },
  { id: 'games_100', name: 'Centurion', description: 'Play 100 games.', icon: 'crown', rule: ({ games }) => nth(games, 100) },
  { id: 'streak_3', name: 'On a Roll', description: 'Be active 3 days in a row.', icon: 'zap', rule: ({ streakDays }) => streakReachedAt(streakDays, 3) },
  { id: 'streak_7', name: 'Week Warrior', description: 'Be active 7 days in a row.', icon: 'calendar', rule: ({ streakDays }) => streakReachedAt(streakDays, 7) },
  { id: 'streak_30', name: 'Unstoppable', description: 'Be active 30 days in a row.', icon: 'mountain', rule: ({ streakDays }) => streakReachedAt(streakDays, 30) },
  {
    id: 'first_podium', name: 'Podium Finish', description: 'Finish in the top 3 of a game with at least 3 players.', icon: 'trophy',
    rule: ({ games }) => games.find((g) => g.rank != null && g.rank <= 3 && g.playerCount >= 3)?.at || null,
  },
  {
    id: 'perfect_game', name: 'Flawless', description: 'Answer every question correctly in a game.', icon: 'star',
    rule: ({ games }) => games.find((g) => g.correct != null && g.total > 0 && g.correct >= g.total)?.at || null,
  },
  {
    id: 'homework_hero', name: 'Homework Hero', description: 'Complete 10 homework assignments.', icon: 'book',
    rule: ({ homework }) => nth(homework, 10),
  },
  {
    id: 'night_owl', name: 'Night Owl', description: 'Play a game between 10 PM and 4 AM (IST).', icon: 'moon',
    rule: ({ games }) => games.find((g) => g.hour >= 22 || g.hour < 4)?.at || null,
  },
  {
    id: 'comeback', name: 'Comeback Kid', description: 'Beat your previous game score by at least 50%.', icon: 'rocket',
    rule: ({ games }) => {
      for (let i = 1; i < games.length; i += 1) {
        if (games[i - 1].score > 0 && games[i].score >= games[i - 1].score * 1.5) return games[i].at;
      }
      return null;
    },
  },
];

export default BADGES;
