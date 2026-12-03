import { redis } from '../config/redis.js';

/**
 * Fallback record store used when Supabase rejects a write (e.g. RLS blocks the
 * insert) or is unreachable. It used to be JSON files under `.data/`, which
 * Vercel discards between invocations. Records now live in a Redis hash
 * (`lnl:fallback:<namespace>`), so every serverless instance sees the same data,
 * with a per-instance in-memory Map in front of it.
 *
 * Without Redis (local dev with no Redis running) the `redis` proxy routes to
 * its in-memory mock, so this degrades to a plain in-process cache. Redis errors
 * are logged and never thrown: the in-memory copy keeps serving.
 */
const PREFIX = 'lnl:fallback:';

function warn(ns, action, err) {
  console.warn(`[FallbackStore:${ns}] ${action} failed: ${err?.message || err}`);
}

function parse(ns, raw) {
  if (raw === null || raw === undefined) return undefined;
  try {
    return JSON.parse(raw);
  } catch (e) {
    warn(ns, 'parse', e);
    return undefined;
  }
}

export function createFallbackStore(namespace) {
  const hashKey = `${PREFIX}${namespace}`;
  const local = new Map();

  return {
    /** Synchronous local-only seed (not persisted). Used for built-in fixtures. */
    seed(id, value) {
      local.set(id, value);
    },

    /** Read-through lookup: local Map first, then the shared Redis hash. */
    async get(id) {
      if (id === undefined || id === null) return undefined;
      const key = String(id);
      if (local.has(key)) return local.get(key);
      try {
        const value = parse(namespace, await redis.hget(hashKey, key));
        if (value !== undefined) local.set(key, value);
        return value;
      } catch (e) {
        warn(namespace, 'get', e);
        return undefined;
      }
    },

    async has(id) {
      return (await this.get(id)) !== undefined;
    },

    /** Writes locally and to Redis. Resolves even if Redis is down. */
    async set(id, value) {
      const key = String(id);
      local.set(key, value);
      try {
        await redis.hset(hashKey, key, JSON.stringify(value));
      } catch (e) {
        warn(namespace, 'set', e);
      }
      return value;
    },

    async delete(id) {
      const key = String(id);
      const existed = local.delete(key);
      try {
        const removed = await redis.hdel(hashKey, key);
        return existed || removed > 0;
      } catch (e) {
        warn(namespace, 'delete', e);
        return existed;
      }
    },

    /** All values, merging the shared Redis hash over the local Map. */
    async values() {
      try {
        const all = (await redis.hgetall(hashKey)) || {};
        for (const [key, raw] of Object.entries(all)) {
          const value = parse(namespace, raw);
          if (value !== undefined) local.set(key, value);
        }
      } catch (e) {
        warn(namespace, 'list', e);
      }
      return Array.from(local.values());
    },
  };
}
