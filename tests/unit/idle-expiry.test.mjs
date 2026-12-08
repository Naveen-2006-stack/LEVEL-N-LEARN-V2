// Idle live-session expiry (rooms with no activity for > 1 hour end themselves).
// Runs against the in-memory Redis fallback and a fake Supabase table client.
// Run: node tests/unit/idle-expiry.test.mjs
process.env.NODE_ENV = 'test';
process.env.VERCEL = '1';
process.env.JWT_SECRET = 'test-secret-for-idle-expiry-checks-only';
process.env.SUPABASE_URL = 'https://fake-project.supabase.co';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'fake-service-role-key';
process.env.APP_URL = 'https://example.test';
process.env.CRON_SECRET = 'cron-secret-for-tests';
delete process.env.REDIS_URL;

const assert = (await import('node:assert/strict')).default;
const http = await import('node:http');
const { supabase } = await import('../../src/config/supabase.js');
const { redis } = await import('../../src/config/redis.js');
const { signAuthToken } = await import('../../src/utils/cryptoUtils.js');

// ---- fake PostgREST client + realtime -------------------------------------
const tables = { users: [], quizzes: [], questions: [], game_sessions: [], session_results: [], session_answers: [] };
function builder(table) {
  tables[table] ||= [];
  const st = { filters: [], op: 'select', single: null, limit: null, payload: null };
  const rows = () => tables[table].filter((r) => st.filters.every((f) => f(r)));
  const exec = () => {
    let data;
    if (st.op === 'insert') {
      const list = Array.isArray(st.payload) ? st.payload : [st.payload];
      data = list.map((r) => ({ id: crypto.randomUUID(), ...r }));
      tables[table].push(...data);
    } else if (st.op === 'update') {
      data = rows(); data.forEach((r) => Object.assign(r, st.payload));
    } else {
      data = rows();
      if (st.limit != null) data = data.slice(0, st.limit);
    }
    data = data.map((r) => ({ ...r }));
    if (st.single === 'maybe') return { data: data[0] || null, error: null };
    if (st.single === 'one') return data.length === 1 ? { data: data[0], error: null } : { data: null, error: { message: 'not single' } };
    return { data, error: null };
  };
  const b = {
    select() { return b; },
    insert(p) { st.op = 'insert'; st.payload = p; return b; },
    update(p) { st.op = 'update'; st.payload = p; return b; },
    upsert(p) { st.op = 'insert'; st.payload = p; return b; },
    eq(c, v) { st.filters.push((r) => r[c] === v); return b; },
    in(c, v) { st.filters.push((r) => v.includes(r[c])); return b; },
    lt(c, v) { st.filters.push((r) => r[c] < v); return b; },
    ilike() { return b; },
    order() { return b; },
    limit(n) { st.limit = n; return b; },
    maybeSingle() { st.single = 'maybe'; return b; },
    single() { st.single = 'one'; return b; },
    then(res, rej) { try { res(exec()); } catch (e) { rej(e); } },
  };
  return b;
}
supabase.from = (t) => builder(t);
const broadcasts = [];
supabase.channel = (name) => ({ send: async (m) => { broadcasts.push({ room: name, ...m }); return 'ok'; } });
supabase.removeChannel = async () => {};

const { gameEngineService } = await import('../../src/services/gameEngineService.js');
const { sessionExpiryService, IDLE_LIMIT_MS } = await import('../../src/services/sessionExpiryService.js');
const handler = (await import('../../src/server.js')).default;
const srv = http.createServer((req, res) => handler(req, res));
await new Promise((r) => srv.listen(0, r));
const base = `http://127.0.0.1:${srv.address().port}`;
const call = async (method, path, { body, headers = {} } = {}) => {
  const res = await fetch(base + path, {
    method,
    headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...headers },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, json: await res.json().catch(() => null) };
};

const host = { id: crypto.randomUUID(), username: 'hostuser' };
const hostToken = signAuthToken({ userId: host.id, username: host.username, role: 'user' });
const MIN = 60 * 1000;
const newRoom = async () => (await gameEngineService.createSession({ quizId: 'q_demo1', hostId: host.id })).roomPin;
const setLast = (pin, msAgo) => redis.hset(`room:${pin}:meta`, 'last_activity_at', String(Date.now() - msAgo));
const row = (pin) => tables.game_sessions.find((r) => r.room_pin === pin);
const join = (pin, username = `p${Math.random().toString(36).slice(2, 7)}`) =>
  call('POST', '/api/game/join', { body: { roomPin: pin, username, nickname: username, avatar: 'fox' } });

let passed = 0;
const test = async (name, fn) => { await fn(); passed += 1; console.log(`ok - ${name}`); };

try {
  await test('limit is one hour', async () => assert.equal(IDLE_LIMIT_MS, 60 * MIN));

  await test('a room with recent activity keeps working and records the activity', async () => {
    const pin = await newRoom();
    await setLast(pin, 59 * MIN);
    const r = await join(pin);
    assert.equal(r.status, 200, JSON.stringify(r.json));
    const last = Number((await redis.hgetall(`room:${pin}:meta`)).last_activity_at);
    assert.ok(Date.now() - last < 5000);
  });

  await test('joining a room idle for over an hour ends it instead (410) and tells the room', async () => {
    const pin = await newRoom();
    await join(pin, 'alice');
    await setLast(pin, 61 * MIN);
    const r = await join(pin, 'bob');
    assert.equal(r.status, 410);
    assert.equal(r.json.code, 'QUIZ_ENDED');
    assert.match(r.json.error, /1 hour of inactivity/);
    assert.equal(row(pin).status, 'completed');
    assert.ok(row(pin).end_time);
    assert.equal(await redis.exists(`room:${pin}:meta`), 0);
    const over = broadcasts.find((b) => b.room === `room:${pin}` && b.event === 'game_over');
    assert.equal(JSON.parse(over?.payload.p || 'null')?.reason, 'idle_timeout');
    assert.ok(tables.session_results.some((s) => s.session_id === row(pin).id), 'results so far are saved');
  });

  await test('host actions and PIN checks on an idle room are refused', async () => {
    const pin = await newRoom();
    await setLast(pin, 2 * IDLE_LIMIT_MS);
    const r = await call('POST', '/api/game/host-action', { body: { roomPin: pin, actionType: 'start_game', token: hostToken } });
    assert.equal(r.status, 410);
    const pin2 = await newRoom();
    await setLast(pin2, 2 * IDLE_LIMIT_MS);
    const v = await call('POST', '/api/sessions/validate-pin', { body: { pin: pin2 } });
    assert.equal(v.status, 410);
    assert.equal(row(pin2).status, 'completed');
  });

  await test('host-stats polling does not count as activity', async () => {
    const pin = await newRoom();
    await setLast(pin, 30 * MIN);
    const before = (await redis.hgetall(`room:${pin}:meta`)).last_activity_at;
    await call('POST', '/api/game/host-stats', { body: { roomPin: pin, token: hostToken } });
    assert.equal((await redis.hgetall(`room:${pin}:meta`)).last_activity_at, before);
  });

  await test('sweep ends idle rooms nobody touches and leaves active ones alone', async () => {
    const idle = await newRoom();
    const busy = await newRoom();
    await setLast(idle, 90 * MIN);
    await setLast(busy, 10 * MIN);
    // the DB filter only looks at sessions started over an hour ago
    for (const p of [idle, busy]) row(p).start_time = new Date(Date.now() - 3 * IDLE_LIMIT_MS).toISOString();
    // a row whose live room vanished long ago, and one that may still live on another instance
    const oldGhost = { id: crypto.randomUUID(), room_pin: '111111', status: 'active', start_time: new Date(Date.now() - 48 * IDLE_LIMIT_MS).toISOString() };
    const youngGhost = { id: crypto.randomUUID(), room_pin: '222222', status: 'active', start_time: new Date(Date.now() - 2 * IDLE_LIMIT_MS).toISOString() };
    tables.game_sessions.push(oldGhost, youngGhost);

    const summary = await sessionExpiryService.sweep();
    assert.ok(summary.ended >= 1);
    assert.equal(row(idle).status, 'completed');
    assert.equal(row(busy).status, 'active');
    assert.equal((await join(busy)).status, 200);
    assert.equal(oldGhost.status, 'abandoned');
    assert.equal(youngGhost.status, 'active', 'without shared Redis, do not abandon rows that may be live elsewhere');
    const v = await call('POST', '/api/sessions/validate-pin', { body: { pin: '111111' } });
    assert.equal(v.status, 410, 'abandoned rows are reported as ended');
  });

  await test('two concurrent expiries end the room once', async () => {
    const pin = await newRoom();
    await setLast(pin, 2 * IDLE_LIMIT_MS);
    const results = await Promise.all([sessionExpiryService.endIdleRoom(pin), sessionExpiryService.endIdleRoom(pin)]);
    assert.equal(results.filter(Boolean).length, 1);
  });

  await test('cron endpoint needs CRON_SECRET and runs the sweep', async () => {
    assert.equal((await call('GET', '/api/cron/expire-idle-sessions')).status, 401);
    assert.equal((await call('GET', '/api/cron/expire-idle-sessions', { headers: { authorization: 'Bearer wrong' } })).status, 401);
    const pin = await newRoom();
    await setLast(pin, 2 * IDLE_LIMIT_MS);
    row(pin).start_time = new Date(Date.now() - 2 * IDLE_LIMIT_MS).toISOString();
    const r = await call('GET', '/api/cron/expire-idle-sessions', { headers: { authorization: 'Bearer cron-secret-for-tests' } });
    assert.equal(r.status, 200);
    assert.ok(r.json.data.ended >= 1);
    assert.equal(row(pin).status, 'completed');
  });

  await test('the host can still end a live room normally', async () => {
    const pin = await newRoom();
    const r = await call('POST', '/api/game/end', { body: { roomPin: pin, token: hostToken } });
    assert.equal(r.status, 200, JSON.stringify(r.json));
  });

  console.log(`\n${passed} idle-expiry checks passed`);
} finally {
  srv.close();
  setTimeout(() => process.exit(process.exitCode || 0), 50).unref();
}
