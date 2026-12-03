import { redis } from '../config/redis.js';
import { TEAMS, TEAM_MIN, TEAM_MAX, isValidAvatar, defaultAvatar, validateNickname, defaultNickname, cleanNickname } from '../shared/avatars.js';

/**
 * Lobby identity + teams, kept in Redis next to the existing room keys:
 *   room:<pin>:profiles  playerId -> JSON { nickname, avatar, team, identity }
 *   room:<pin>:settings  field -> value (teams = team count as string, '0'/absent = off)
 * `identity` (email/username) never leaves the server: it is only used to flush results.
 */
const TTL = 86400;
const profilesKey = (pin) => `room:${pin}:profiles`;
const settingsKey = (pin) => `room:${pin}:settings`;

const parse = (raw) => { try { return JSON.parse(raw) || {}; } catch { return {}; } };
const badRequest = (msg, status = 400) => { const e = new Error(msg); e.statusCode = status; return e; };

export const lobbyIdentityService = {
  async getTeamCount(pin) {
    const n = parseInt(await redis.hget(settingsKey(pin), 'teams') || '0', 10);
    return n >= TEAM_MIN && n <= TEAM_MAX ? n : 0;
  },

  async getProfiles(pin) {
    const raw = await redis.hgetall(profilesKey(pin));
    const out = {};
    for (const [pid, v] of Object.entries(raw || {})) out[pid] = parse(v);
    return out;
  },

  /** Public view (no identity): playerId -> { nickname, avatar, team } */
  async getPublicProfiles(pin) {
    const profiles = await this.getProfiles(pin);
    const out = {};
    for (const [pid, p] of Object.entries(profiles)) out[pid] = { nickname: p.nickname, avatar: p.avatar, team: p.team || null };
    return out;
  },

  /** Throws a 400-style error on an explicitly invalid nickname/avatar. */
  validateInput({ nickname, avatar }) {
    const out = { nickname: null, avatar: null };
    if (nickname !== undefined && nickname !== null && String(nickname).trim() !== '') {
      const v = validateNickname(nickname);
      if (!v.ok) throw badRequest(v.error);
      out.nickname = v.value;
    }
    if (avatar !== undefined && avatar !== null && avatar !== '') {
      if (!isValidAvatar(avatar)) throw badRequest('Unknown avatar');
      out.avatar = avatar;
    }
    return out;
  },

  /** Unique-per-room nickname: "Sam", "Sam 2", "Sam 3"... (case-insensitive). */
  async uniqueNickname(pin, wanted, exceptPlayerId) {
    const profiles = await this.getProfiles(pin);
    const taken = new Set(Object.entries(profiles).filter(([pid]) => pid !== exceptPlayerId).map(([, p]) => String(p.nickname || '').toLowerCase()));
    const base = cleanNickname(wanted) || 'Player';
    if (!taken.has(base.toLowerCase())) return base;
    for (let n = 2; n < 500; n++) {
      const suffix = ` ${n}`;
      const cand = Array.from(base).slice(0, 20 - suffix.length).join('').trim() + suffix;
      if (!taken.has(cand.toLowerCase())) return cand;
    }
    return `${base.slice(0, 12)} ${Date.now() % 1000}`;
  },

  /**
   * Create or refresh a player's profile. Called on join (new or rejoin).
   * On rejoin with no new nickname/avatar the existing profile is kept.
   */
  async upsertProfile(pin, playerId, { nickname, avatar, identity, fullName }) {
    const existing = parse(await redis.hget(profilesKey(pin), playerId));
    let nick = existing.nickname;
    if (nickname && nickname !== existing.nickname) nick = await this.uniqueNickname(pin, nickname, playerId);
    else if (!nick) nick = await this.uniqueNickname(pin, defaultNickname({ fullName, email: identity, username: identity }), playerId);
    const av = avatar || existing.avatar || defaultAvatar(playerId);

    let team = existing.team || null;
    if (!team) {
      const count = await this.getTeamCount(pin);
      if (count) team = await this._smallestTeam(pin, count);
    }
    const profile = { nickname: nick, avatar: av, team, identity: identity || existing.identity || '', joinedAt: existing.joinedAt || Date.now() };
    await redis.hset(profilesKey(pin), playerId, JSON.stringify(profile));
    await redis.expire(profilesKey(pin), TTL);
    return profile;
  },

  async _smallestTeam(pin, count) {
    const profiles = await this.getProfiles(pin);
    const sizes = Object.fromEntries(TEAMS.slice(0, count).map((t) => [t.id, 0]));
    for (const p of Object.values(profiles)) if (p.team in sizes) sizes[p.team]++;
    return Object.entries(sizes).sort((a, b) => a[1] - b[1])[0][0];
  },

  /** Host: enable (2-6) or disable (0) teams; auto-assign round-robin. */
  async setTeams(pin, count) {
    const n = Number(count);
    if (!Number.isInteger(n) || (n !== 0 && (n < TEAM_MIN || n > TEAM_MAX))) {
      throw badRequest(`Team count must be ${TEAM_MIN}-${TEAM_MAX}, or 0 to turn teams off`);
    }
    await redis.hset(settingsKey(pin), 'teams', String(n));
    await redis.expire(settingsKey(pin), TTL);
    const profiles = await this.getProfiles(pin);
    let i = 0;
    // Join order (Redis hash iteration order is not guaranteed).
    const ordered = Object.entries(profiles).sort(([, a], [, b]) => (a.joinedAt || 0) - (b.joinedAt || 0));
    for (const [pid, p] of ordered) {
      p.team = n ? TEAMS[i++ % n].id : null;
      await redis.hset(profilesKey(pin), pid, JSON.stringify(p));
    }
    return n;
  },

  async moveToTeam(pin, playerId, teamId) {
    const count = await this.getTeamCount(pin);
    if (!count) throw badRequest('Teams are not enabled');
    if (!TEAMS.slice(0, count).some((t) => t.id === teamId)) throw badRequest('Unknown team');
    const raw = await redis.hget(profilesKey(pin), playerId);
    if (!raw) throw badRequest('Player not in room', 404);
    const p = parse(raw);
    p.team = teamId;
    await redis.hset(profilesKey(pin), playerId, JSON.stringify(p));
  },

  /** Decorate leaderboard rows and compute the team board (average score per team). */
  async decorate(pin, leaderboard) {
    const profiles = await this.getProfiles(pin);
    const count = await this.getTeamCount(pin);
    const rows = leaderboard.map((r) => {
      const p = profiles[r.playerId] || {};
      return {
        ...r,
        identity: undefined, // never expose the raw email
        nickname: p.nickname || r.username,
        avatar: p.avatar || null,
        team: count ? (p.team || null) : null,
      };
    });
    return { rows, teamBoard: count ? this.teamBoard(rows, count) : [] };
  },

  teamBoard(rows, count) {
    const board = TEAMS.slice(0, count).map((t) => ({ id: t.id, name: t.name, color: t.color, members: 0, totalScore: 0, averageScore: 0 }));
    const byId = Object.fromEntries(board.map((t) => [t.id, t]));
    for (const r of rows) if (r.team && byId[r.team]) { byId[r.team].members++; byId[r.team].totalScore += r.score; }
    for (const t of board) t.averageScore = t.members ? Math.round(t.totalScore / t.members) : 0;
    return board.sort((a, b) => b.averageScore - a.averageScore || b.members - a.members);
  },

  /** Public lobby snapshot: playerId -> nickname, profiles (no identity), team setting. */
  async snapshot(pin) {
    const profiles = await this.getPublicProfiles(pin);
    const players = Object.fromEntries(Object.entries(profiles).map(([pid, p]) => [pid, p.nickname]));
    return { players, profiles, teamCount: await this.getTeamCount(pin) };
  },

  async _assertHost(pin, hostId) {
    const meta = await redis.hgetall(`room:${pin}:meta`);
    if (!meta || !hostId || meta.host_id !== hostId) throw new Error('Unauthorized or invalid room');
  },

  async hostSetTeams(pin, hostId, count) {
    await this._assertHost(pin, hostId);
    await this.setTeams(pin, count);
    return this.snapshot(pin);
  },

  async hostMovePlayer(pin, hostId, playerId, teamId) {
    await this._assertHost(pin, hostId);
    await this.moveToTeam(pin, playerId, teamId);
    return this.snapshot(pin);
  },

  async clear(pin) {
    await redis.del(profilesKey(pin), settingsKey(pin));
  },
};
