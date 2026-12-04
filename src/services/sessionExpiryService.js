/**
 * Idle live-session expiry.
 *
 * A live quiz room that has had no host or participant activity for longer than
 * IDLE_LIMIT_MS is ended automatically: results so far are saved exactly as if
 * the host had pressed "End", everyone in the room gets `game_over`, and the
 * game_sessions row stops showing as active.
 *
 * Three layers, because Vercel has no long-running process:
 *  1. Every real action (join, host action, answer) first calls
 *     `checkAndTouch`. A room that went idle is ended right there instead of
 *     resuming, so nobody can ever play on in a room idle for over an hour.
 *  2. `sweep` walks the active game_sessions rows and ends idle rooms nobody is
 *     touching. It runs from GET /api/cron/expire-idle-sessions (Vercel Cron, or
 *     any external scheduler with CRON_SECRET) and, throttled, when a host
 *     creates a new session.
 *  3. Redis keys already carry a 24h TTL as the last-resort cleanup.
 *
 * Passive reads (leaderboard GET, host-stats polling) do NOT count as activity,
 * so a projector tab left open does not keep a dead room alive forever.
 */
import { redis, getLiveRedisClient } from '../config/redis.js';
import { supabase } from '../config/supabase.js';
import { gameEngineService, inMemorySessions } from './gameEngineService.js';
import { broadcastToRoom } from '../utils/roomBroadcast.js';

export const IDLE_LIMIT_MS = 60 * 60 * 1000; // 1 hour
const REDIS_KEY_TTL_MS = 24 * 60 * 60 * 1000; // matches the 86400s room key TTL
const SWEEP_MIN_INTERVAL_MS = 5 * 60 * 1000;
const SWEEP_BATCH = 200;
const LAST_SWEEP_KEY = 'sessions:idle_sweep_at';

export const IDLE_END_MESSAGE = 'This quiz ended automatically after 1 hour of inactivity.';

let lastLocalSweep = 0;

function lastActivity(meta) {
  const t = Number(meta?.last_activity_at || meta?.created_at || 0);
  return Number.isFinite(t) ? t : 0;
}

function isIdle(meta, now) {
  if (!meta || !meta.session_id) return false;
  if (meta.status === 'completed' || meta.status === 'ended') return false;
  const last = lastActivity(meta);
  return last > 0 && now - last > IDLE_LIMIT_MS;
}

export const sessionExpiryService = {
  isIdle,

  /**
   * Ends one room that has gone idle. Safe under concurrency: only the caller
   * that wins the `idle_ending` claim tears it down. Returns true if this call
   * ended the room.
   */
  async endIdleRoom(roomPin) {
    const metaKey = `room:${roomPin}:meta`;
    const claimed = await redis.hsetnx(metaKey, 'idle_ending', String(Date.now()));
    if (!claimed) return false;
    try {
      const result = await gameEngineService.teardownSession(roomPin, null, { system: true });
      await broadcastToRoom(roomPin, 'game_over', {
        message: IDLE_END_MESSAGE,
        reason: 'idle_timeout',
        finalLeaderboard: result.finalLeaderboard,
        teamBoard: result.teamBoard,
      });
      console.log(`[Idle Expiry] Ended room ${roomPin} after ${IDLE_LIMIT_MS / 60000} min without activity`);
      return true;
    } catch (e) {
      console.warn(`[Idle Expiry] Could not end room ${roomPin}: ${e.message}`);
      try { await redis.hdel(metaKey, 'idle_ending'); } catch { /* room already gone */ }
      return false;
    }
  },

  /**
   * Call before handling a real host/participant action.
   * Returns 'expired' if the room had gone idle (and is now ended), otherwise
   * records the activity and returns 'ok'. A missing room returns 'missing' and
   * is left to the normal "room does not exist" handling.
   */
  async checkAndTouch(roomPin, { touch = true, now = Date.now() } = {}) {
    if (!roomPin) return 'missing';
    const metaKey = `room:${roomPin}:meta`;
    const meta = await redis.hgetall(metaKey);
    if (!meta || !meta.session_id) return 'missing';
    if (meta.idle_ending) return 'expired';
    if (isIdle(meta, now)) {
      await this.endIdleRoom(roomPin);
      return 'expired';
    }
    if (touch) await redis.hset(metaKey, 'last_activity_at', String(now));
    return 'ok';
  },

  /**
   * Ends every idle room it can find. Returns counts for logging/cron output.
   */
  async sweep({ now = Date.now() } = {}) {
    const summary = { checked: 0, ended: 0, abandoned: 0 };
    const cutoff = new Date(now - IDLE_LIMIT_MS).toISOString();
    const liveRedis = Boolean(getLiveRedisClient());
    const seen = new Set();

    try {
      const { data: rows, error } = await supabase
        .from('game_sessions')
        .select('id, room_pin, start_time')
        .eq('status', 'active')
        .lt('start_time', cutoff)
        .order('start_time', { ascending: true })
        .limit(SWEEP_BATCH);
      if (error) throw error;

      for (const row of rows || []) {
        summary.checked++;
        seen.add(row.room_pin);
        const meta = await redis.hgetall(`room:${row.room_pin}:meta`);
        const sameSession = meta && meta.session_id === row.id;

        if (sameSession) {
          if (isIdle(meta, now) && (await this.endIdleRoom(row.room_pin))) summary.ended++;
          continue;
        }

        // The room's live state is gone (Redis TTL, crash, PIN reused), so the
        // row can never be ended by its host. Without shared Redis another
        // serverless instance might still hold it, so wait out the full key TTL.
        const startedAt = Date.parse(row.start_time) || 0;
        if (liveRedis || now - startedAt > REDIS_KEY_TTL_MS) {
          const { error: upErr } = await supabase
            .from('game_sessions')
            .update({ status: 'abandoned', end_time: new Date(now).toISOString() })
            .eq('id', row.id)
            .eq('status', 'active');
          if (!upErr) summary.abandoned++;
        }
      }
    } catch (e) {
      console.warn(`[Idle Expiry] DB sweep failed: ${e.message}`);
    }

    // Rooms whose DB insert failed only exist in Redis + this instance's registry.
    for (const [pin, mem] of inMemorySessions) {
      if (seen.has(pin) || mem.status === 'completed' || mem.status === 'ended') continue;
      const meta = await redis.hgetall(`room:${pin}:meta`);
      if (isIdle(meta, now)) {
        summary.checked++;
        if (await this.endIdleRoom(pin)) summary.ended++;
      }
    }

    return summary;
  },

  /** Runs `sweep` at most once per SWEEP_MIN_INTERVAL_MS across instances (best effort). */
  async maybeSweep({ now = Date.now() } = {}) {
    if (now - lastLocalSweep < SWEEP_MIN_INTERVAL_MS) return null;
    lastLocalSweep = now;
    try {
      const last = Number(await redis.get(LAST_SWEEP_KEY)) || 0;
      if (now - last < SWEEP_MIN_INTERVAL_MS) return null;
      await redis.set(LAST_SWEEP_KEY, String(now), 'EX', 3600);
    } catch { /* still sweep */ }
    return this.sweep({ now });
  },
};
