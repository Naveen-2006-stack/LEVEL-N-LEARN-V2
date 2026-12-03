// Admin API + admin-account safety checks against an in-memory fake of the
// Supabase table client. Run: node tests/unit/admin-api.test.mjs
process.env.NODE_ENV = 'production';
process.env.VERCEL = '1';
process.env.JWT_SECRET = 'test-secret-for-admin-api-checks-only';
process.env.SUPABASE_URL = 'https://fake-project.supabase.co';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'fake-service-role-key';
process.env.APP_URL = 'https://example.test';

const assert = (await import('node:assert/strict')).default;
const http = await import('node:http');
const { supabase } = await import('../../src/config/supabase.js');
const { hashPassword, signAuthToken } = await import('../../src/utils/cryptoUtils.js');

// ---- tiny fake PostgREST table client -------------------------------------
const tables = { users: [], feedback: [], quizzes: [], game_sessions: [], session_results: [], password_reset_tokens: [] };
function builder(table) {
  const st = { filters: [], op: 'select', head: false, count: false, single: null, limit: null, range: null, payload: null, orFilter: null };
  const rows = () => tables[table].filter((r) => st.filters.every((f) => f(r)) && (!st.orFilter || st.orFilter(r)));
  const exec = () => {
    let data; let count;
    if (st.op === 'insert') {
      data = st.payload.map((r) => ({ id: crypto.randomUUID(), created_at: new Date().toISOString(), ...r }));
      tables[table].push(...data);
    } else if (st.op === 'update') {
      data = rows(); data.forEach((r) => Object.assign(r, st.payload));
    } else {
      data = rows(); count = data.length;
      if (st.range) data = data.slice(st.range[0], st.range[1] + 1);
      if (st.limit != null) data = data.slice(0, st.limit);
    }
    data = data.map((r) => ({ ...r }));
    if (st.head) return { data: null, count, error: null };
    if (st.single === 'maybe') return { data: data[0] || null, error: null, count };
    if (st.single === 'one') return data.length === 1 ? { data: data[0], error: null } : { data: null, error: { message: 'not single' } };
    return { data, error: null, count };
  };
  const b = {
    select(_c, opts = {}) { if (st.op === 'select') { st.head = !!opts.head; st.count = !!opts.count; } return b; },
    insert(p) { st.op = 'insert'; st.payload = p; return b; },
    update(p) { st.op = 'update'; st.payload = p; return b; },
    upsert(p) { st.op = 'insert'; st.payload = p; return b; },
    eq(c, v) { st.filters.push((r) => r[c] === v); return b; },
    neq(c, v) { st.filters.push((r) => r[c] !== v); return b; },
    is(c, v) { st.filters.push((r) => (r[c] ?? null) === v); return b; },
    not(c, _op, v) { st.filters.push((r) => (r[c] ?? null) !== v); return b; },
    or(expr) {
      const parts = expr.split(',').map((p) => p.split('.ilike.'));
      st.orFilter = (r) => parts.some(([c, pat]) => String(r[c] || '').toLowerCase().includes(pat.replace(/%/g, '').toLowerCase()));
      return b;
    },
    order() { return b; },
    limit(n) { st.limit = n; return b; },
    range(a, z) { st.range = [a, z]; return b; },
    maybeSingle() { st.single = 'maybe'; return b; },
    single() { st.single = 'one'; return b; },
    then(res, rej) { try { res(exec()); } catch (e) { rej(e); } },
  };
  return b;
}
supabase.from = (t) => builder(t);

const pw = (p) => { const { hash, salt } = hashPassword(p); return { password_hash: hash, salt }; };
const admin = { id: crypto.randomUUID(), username: 'quizsrm', email: 'quizsrm@gmail.com', full_name: 'Admin', role: 'super_admin', is_verified: true, created_at: '2026-01-01', ...pw('admin-pass-123') };
const stray = { id: crypto.randomUUID(), username: 'strayadmin', email: null, full_name: null, role: 'super_admin', password_hash: null, salt: null, is_verified: true, created_at: '2026-01-02' };
const student = { id: crypto.randomUUID(), username: 'ab1234', email: 'ab1234@srmist.edu.in', full_name: 'Student', role: 'user', is_verified: true, created_at: '2026-01-03', ...pw('student-pass') };
const legacy = { id: crypto.randomUUID(), username: 'cd5678', email: null, full_name: 'Legacy', role: 'user', is_verified: true, created_at: '2026-01-04', ...pw('legacy-pass') };
tables.users.push(admin, stray, student, legacy);
tables.feedback.push({ id: crypto.randomUUID(), user_email: 'x@srmist.edu.in', message: 'hi', status: 'unread', created_at: '2026-01-01' });

const handler = (await import('../../src/server.js')).default;
const srv = http.createServer((req, res) => handler(req, res));
await new Promise((r) => srv.listen(0, r));
const base = `http://127.0.0.1:${srv.address().port}`;
const call = async (method, path, { token, body } = {}) => {
  const res = await fetch(base + path, {
    method,
    headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, json: await res.json().catch(() => null) };
};
const tok = (u, role = u.role) => signAuthToken({ userId: u.id, username: u.username, role });

let passed = 0;
const test = async (name, fn) => { await fn(); passed += 1; console.log(`ok - ${name}`); };

try {
  await test('admin endpoints reject anonymous callers', async () => {
    assert.equal((await call('GET', '/api/admin/overview')).status, 401);
  });
  await test('a forged role in a user token does not grant admin', async () => {
    assert.equal((await call('GET', '/api/admin/users', { token: tok(student, 'super_admin') })).status, 403);
  });
  await test('admin gets real overview counts', async () => {
    const r = await call('GET', '/api/admin/overview', { token: tok(admin) });
    assert.equal(r.status, 200);
    assert.equal(r.json.data.users.total, 4);
    assert.equal(r.json.data.users.admins, 2);
    assert.equal(r.json.data.feedback.unread, 1);
  });
  await test('user list never exposes password hashes', async () => {
    const r = await call('GET', '/api/admin/users?search=ab12', { token: tok(admin) });
    assert.equal(r.status, 200);
    assert.equal(r.json.data.total, 1);
    assert.equal(r.json.data.users[0].has_password, true);
    assert.ok(!('password_hash' in r.json.data.users[0]) && !('salt' in r.json.data.users[0]));
  });
  await test('admin cannot change own role', async () => {
    assert.equal((await call('PATCH', `/api/admin/users/${admin.id}/role`, { token: tok(admin), body: { role: 'user' } })).status, 400);
  });
  await test('promote then demote another account', async () => {
    let r = await call('PATCH', `/api/admin/users/${student.id}/role`, { token: tok(admin), body: { role: 'super_admin' } });
    assert.equal(r.status, 200); assert.equal(r.json.data.role, 'super_admin');
    r = await call('PATCH', `/api/admin/users/${admin.id}/role`, { token: tok(student), body: { role: 'user' } });
    assert.equal(r.status, 200);
    // now student is the only usable admin: cannot be demoted, and the old admin token stops working at once
    assert.equal((await call('GET', '/api/admin/overview', { token: tok(admin, 'super_admin') })).status, 403);
    admin.role = 'super_admin';
    r = await call('PATCH', `/api/admin/users/${student.id}/role`, { token: tok(admin), body: { role: 'user' } });
    assert.equal(r.status, 200);
  });
  await test('last admin who can sign in cannot be removed', async () => {
    // Only `admin` has a password among admins; the passwordless stray admin tries to demote it.
    const r = await call('PATCH', `/api/admin/users/${admin.id}/role`, { token: tok(stray), body: { role: 'user' } });
    assert.equal(r.status, 409);
    assert.equal(admin.role, 'super_admin');
  });
  await test('accounts without a password cannot be made admin', async () => {
    const r = await call('PATCH', `/api/admin/users/${legacy.id}/role`, { token: tok(admin), body: { role: 'super_admin' } });
    assert.equal(r.status, 200); // legacy has a password
    await call('PATCH', `/api/admin/users/${legacy.id}/role`, { token: tok(admin), body: { role: 'user' } });
    const nopw = { id: crypto.randomUUID(), username: 'np1', email: 'np1@srmist.edu.in', role: 'user', is_verified: true, created_at: '2026-01-07', password_hash: null, salt: null };
    tables.users.push(nopw);
    assert.equal((await call('PATCH', `/api/admin/users/${nopw.id}/role`, { token: tok(admin), body: { role: 'super_admin' } })).status, 409);
  });
  await test('feedback: users submit, sender comes from the account, admin triages', async () => {
    let r = await call('POST', '/api/feedback', { body: { message: 'hello' } });
    assert.equal(r.status, 401);
    r = await call('POST', '/api/feedback', { token: tok(student), body: { message: '  Great app  ', user_email: 'spoof@x.com' } });
    assert.equal(r.status, 201);
    const row = tables.feedback.find((f) => f.id === r.json.data.id);
    assert.equal(row.user_email, 'ab1234@srmist.edu.in');
    assert.equal(row.message, 'Great app');
    r = await call('PATCH', `/api/admin/feedback/${row.id}`, { token: tok(admin), body: { status: 'resolved' } });
    assert.equal(r.status, 200); assert.equal(r.json.data.status, 'resolved');
    r = await call('GET', '/api/admin/feedback?status=unread', { token: tok(admin) });
    assert.equal(r.json.data.length, 1);
    assert.equal((await call('PATCH', `/api/admin/feedback/${row.id}`, { token: tok(admin), body: { status: 'deleted' } })).status, 400);
  });
  await test('registering the admin email does not create an admin', async () => {
    const r = await call('POST', '/api/auth/srmist-register', { body: { fullName: 'X', email: 'quizsrm@gmail.com', password: 'whatever123' } });
    assert.equal(r.status, 403);
  });
  await test('registering a stray admin NetID yields a normal user', async () => {
    const r = await call('POST', '/api/auth/srmist-register', { body: { fullName: 'Stray', email: 'strayadmin@srmist.edu.in', password: 'whatever123' } });
    assert.equal(r.status, 201);
    const created = tables.users.find((u) => u.email === 'strayadmin@srmist.edu.in');
    assert.equal(created.role, 'user');
    assert.equal(stray.role, 'super_admin'); assert.equal(stray.password_hash, null); // untouched
  });
  await test('seeded admin on a non-campus email can still sign in, role from DB', async () => {
    const r = await call('POST', '/api/auth/srmist-login', { body: { email: 'quizsrm@gmail.com', password: 'admin-pass-123' } });
    assert.equal(r.status, 200); assert.equal(r.json.data.role, 'super_admin');
  });
  await test('non-campus non-admin login is refused', async () => {
    tables.users.push({ id: crypto.randomUUID(), username: 'someone', email: 'someone@gmail.com', role: 'user', is_verified: true, ...pw('pass-12345') });
    const r = await call('POST', '/api/auth/srmist-login', { body: { email: 'someone@gmail.com', password: 'pass-12345' } });
    assert.equal(r.status, 403);
    const f = await call('POST', '/api/auth/forgot-password', { body: { email: 'someone@gmail.com' } });
    assert.equal(f.status, 403);
  });
  await test('campus NetID cannot resolve to the admin row (takeover regression)', async () => {
    const r = await call('POST', '/api/auth/srmist-login', { body: { email: 'quizsrm@srmist.edu.in', password: 'admin-pass-123' } });
    assert.equal(r.status, 401);
    const before = tables.password_reset_tokens.length;
    const f = await call('POST', '/api/auth/forgot-password', { body: { email: 'quizsrm@srmist.edu.in' } });
    assert.ok(f.status < 500, `forgot-password status ${f.status}`);
    assert.equal(tables.password_reset_tokens.length, before, 'no reset token may be created');
  });
  await test('legacy username-only campus accounts still sign in, without a write', async () => {
    const r = await call('POST', '/api/auth/srmist-login', { body: { email: 'cd5678@srmist.edu.in', password: 'legacy-pass' } });
    assert.equal(r.status, 200);
    assert.equal(legacy.email, null);
  });
  await test('known-password fixtures are disabled in production', async () => {
    const r = await call('POST', '/api/auth/srmist-login', { body: { email: 'hostuser@srmist.edu.in', password: 'password123' } });
    assert.equal(r.status, 401);
  });
  console.log(`\n${passed} passed`);
} finally {
  srv.close();
  setTimeout(() => process.exit(process.exitCode || 0), 50);
}
