// Verifies the Redis-backed fallback store used by quizService (replaces the
// old .data/*.json disk cache). Runs against REDIS_URL if reachable, otherwise
// against the in-memory mock. Usage: node scripts/test-fallback-store.js
import assert from 'assert';
import { redis, redisReady, closeRedis, getLiveRedisClient } from '../src/config/redis.js';
import { createFallbackStore } from '../src/services/fallbackStore.js';

const live = await redisReady;
console.log(`Engine: ${live ? 'live Redis' : 'in-memory mock'}`);

const ns = `selftest_${Date.now()}`;
const a = createFallbackStore(ns);
const b = createFallbackStore(ns); // simulates a second serverless instance

await a.set('q1', { id: 'q1', title: 'Hello' });
assert.deepStrictEqual(await b.get('q1'), { id: 'q1', title: 'Hello' }, 'read-through across instances');
assert.strictEqual(await b.has('missing'), false);

await a.set('q2', { id: 'q2' });
const vals = await b.values();
assert.strictEqual(vals.length, 2, 'values() merges the shared hash');

a.seed('local', { id: 'local' });
assert.ok(await a.get('local'), 'seed is readable locally');
assert.strictEqual(await b.get('local'), undefined, 'seed is not persisted');

assert.strictEqual(await a.delete('q1'), true);
const c = createFallbackStore(ns);
assert.strictEqual(await c.get('q1'), undefined, 'delete removes from shared hash');

await redis.del(`lnl:fallback:${ns}`);
if (live) assert.ok(getLiveRedisClient(), 'live client exposed when connected');
console.log('fallback store: all checks passed');
await closeRedis();
process.exit(0);
