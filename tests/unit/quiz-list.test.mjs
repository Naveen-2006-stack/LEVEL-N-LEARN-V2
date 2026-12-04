// The dashboard quiz list must show only the caller's own quizzes (plus ones
// shared with them), never other users' quizzes. Runs against an in-memory
// fake of the Supabase table client. Run: node tests/unit/quiz-list.test.mjs
process.env.NODE_ENV = 'production';
process.env.VERCEL = '1';
process.env.JWT_SECRET = 'test-secret-for-quiz-list-checks-only';
process.env.SUPABASE_URL = 'https://fake-project.supabase.co';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'fake-service-role-key';
process.env.APP_URL = 'https://example.test';

const assert = (await import('node:assert/strict')).default;
const http = await import('node:http');
const { supabase } = await import('../../src/config/supabase.js');
const { signAuthToken } = await import('../../src/utils/cryptoUtils.js');

const tables = { users: [], quizzes: [], quiz_shares: [] };
function builder(table) {
  const st = { filters: [], range: null };
  const exec = () => {
    let data = (tables[table] || []).filter((r) => st.filters.every((f) => f(r)));
    const count = data.length;
    if (st.range) data = data.slice(st.range[0], st.range[1] + 1);
    return { data: data.map((r) => ({ ...r, questions: [{ count: 1 }] })), error: null, count };
  };
  const b = {
    select() { return b; },
    eq(c, v) { st.filters.push((r) => r[c] === v); return b; },
    in(c, vs) { st.filters.push((r) => vs.includes(r[c])); return b; },
    order() { return b; },
    range(a, z) { st.range = [a, z]; return b; },
    then(res, rej) { try { res(exec()); } catch (e) { rej(e); } },
  };
  return b;
}
supabase.from = (t) => builder(t);

const alice = { id: crypto.randomUUID(), username: 'alice', role: 'user' };
const bob = { id: crypto.randomUUID(), username: 'bob', role: 'user' };
const admin = { id: crypto.randomUUID(), username: 'admin', role: 'super_admin' };
const fresh = { id: crypto.randomUUID(), username: 'fresh', role: 'user' };
tables.users.push(alice, bob, admin, fresh);
const aliceQuiz = { id: crypto.randomUUID(), title: 'Alice quiz', creator_id: alice.id };
const bobQuiz = { id: crypto.randomUUID(), title: 'Bob quiz', creator_id: bob.id };
const sharedQuiz = { id: crypto.randomUUID(), title: 'Bob shared quiz', creator_id: bob.id };
const orphanQuiz = { id: crypto.randomUUID(), title: 'Seed quiz', creator_id: null };
tables.quizzes.push(aliceQuiz, bobQuiz, sharedQuiz, orphanQuiz);
tables.quiz_shares.push({ quiz_id: sharedQuiz.id, user_id: alice.id, role: 'viewer' });

const handler = (await import('../../src/server.js')).default;
const srv = http.createServer((req, res) => handler(req, res));
await new Promise((r) => srv.listen(0, r));
const base = `http://127.0.0.1:${srv.address().port}`;
const list = async (u) => {
  const res = await fetch(`${base}/api/quizzes?limit=100`, {
    headers: u ? { authorization: `Bearer ${signAuthToken({ userId: u.id, username: u.username, role: u.role })}` } : {},
  });
  const json = await res.json();
  assert.equal(res.status, 200);
  return json.quizzes.map((q) => q.title).sort();
};

let passed = 0;
const test = async (name, fn) => { await fn(); passed += 1; console.log(`ok - ${name}`); };
try {
  await test('a new account starts with an empty library', async () => {
    assert.deepEqual(await list(fresh), []);
  });
  await test('a user sees only their own quizzes plus ones shared with them', async () => {
    assert.deepEqual(await list(alice), ['Alice quiz', 'Bob shared quiz']);
    assert.deepEqual(await list(bob), ['Bob quiz', 'Bob shared quiz']);
  });
  await test('admins are not shown everyone else\'s quizzes either', async () => {
    assert.deepEqual(await list(admin), []);
  });
  await test('anonymous callers get no quizzes', async () => {
    assert.deepEqual(await list(null), []);
  });
  console.log(`\n${passed} checks passed`);
} finally {
  srv.close();
  setTimeout(() => process.exit(process.exitCode || 0), 50);
}
