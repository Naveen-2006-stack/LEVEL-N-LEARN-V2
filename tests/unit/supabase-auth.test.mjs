// Supabase Auth lazy-migration checks (legacy PBKDF2 -> Supabase Auth) against
// in-memory fakes of the Supabase table client, RPCs and auth admin API.
// Run: node tests/unit/supabase-auth.test.mjs
process.env.NODE_ENV = 'production';
process.env.VERCEL = '1';
process.env.JWT_SECRET = 'test-secret-for-supabase-auth-checks-only';
process.env.SUPABASE_URL = 'https://fake-project.supabase.co';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'fake-service-role-key';
process.env.APP_URL = 'https://example.test';
process.env.RATE_LIMIT_AUTH_MAX = '1000';

const assert = (await import('node:assert/strict')).default;
const http = await import('node:http');
const { supabase } = await import('../../src/config/supabase.js');
const { hashPassword, verifyAuthToken } = await import('../../src/utils/cryptoUtils.js');
const { passwordResetService } = await import('../../src/services/passwordResetService.js');

// ---- tiny fake PostgREST table client -------------------------------------
const tables = { users: [], feedback: [], quizzes: [], game_sessions: [], session_results: [], password_reset_tokens: [] };
function builder(table) {
  const st = { filters: [], op: 'select', head: false, count: false, single: null, limit: null, range: null, payload: null, orFilter: null };
  const rows = () => tables[table].filter((r) => st.filters.every((f) => f(r)) && (!st.orFilter || st.orFilter(r)));
  const exec = () => {
    let data; let count;
    if (st.op === 'insert') {
      data = st.payload.map((r) => ({ id: crypto.randomUUID(), created_at: new Date().toISOString(), ...(table === 'users' ? { auth_user_id: null } : {}), ...r })); // column default, as after the migration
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

// ---- fake Supabase Auth (auth.users) ---------------------------------------
const authUsers = new Map(); // id -> { email, password, app_metadata, confirmed }
const knobs = { createFails: false, rpcFails: false };
const calls = { create: 0, del: 0 };
supabase.rpc = async (fn, args) => { 
  if (knobs.rpcFails) return { data: null, error: { message: 'boom' } };
  if (fn === 'auth_check_password') {
    const u = authUsers.get(args.p_user_id);
    return { data: !!u && u.confirmed && u.password === args.p_password, error: null };
  }
  if (fn === 'auth_user_by_email') {
    const hit = [...authUsers.entries()].find(([, u]) => u.email === args.p_email.toLowerCase());
    return { data: hit ? [{ id: hit[0], app_user_id: hit[1].app_metadata?.app_user_id ?? null }] : [], error: null };
  }
  return { data: null, error: { message: `unknown rpc ${fn}` } };
};
supabase.auth.admin.createUser = async ({ email, password, email_confirm, app_metadata }) => {
  calls.create += 1;
  if (knobs.createFails) return { data: { user: null }, error: { message: 'Password should be at least 8 characters', status: 422, code: 'weak_password' } };
  if ([...authUsers.values()].some((u) => u.email === email)) return { data: { user: null }, error: { message: 'A user with this email address has already been registered', status: 422, code: 'email_exists' } };
  const id = crypto.randomUUID();
  authUsers.set(id, { email, password, app_metadata, confirmed: !!email_confirm });
  return { data: { user: { id, email } }, error: null };
};
supabase.auth.admin.updateUserById = async (id, { password }) => {
  const u = authUsers.get(id);
  if (!u) return { data: null, error: { message: 'User not found' } };
  u.password = password;
  return { data: { user: { id } }, error: null };
};
supabase.auth.admin.deleteUser = async (id) => { calls.del += 1; authUsers.delete(id); return { data: {}, error: null }; };

const pw = (p) => { const { hash, salt } = hashPassword(p); return { password_hash: hash, salt }; };
const mk = (o) => ({ id: crypto.randomUUID(), full_name: o.username, role: 'user', is_verified: true, created_at: '2026-01-01', auth_user_id: null, ...o });
const admin = mk({ username: 'quizsrm', email: 'quizsrm@gmail.com', role: 'super_admin', ...pw('admin-pass-123') });
const s1 = mk({ username: 'ab1234', email: 'ab1234@srmist.edu.in', ...pw('student-pass') });
const s2 = mk({ username: 'cd5678', email: null, ...pw('legacy-pass') }); // NetID-only legacy row
const s3 = mk({ username: 'ef9012', email: 'ef9012@srmist.edu.in', ...pw('short1') });
const s4 = mk({ username: 'gh3456', email: 'gh3456@srmist.edu.in', ...pw('stray-pass') });
const s5 = mk({ username: 'ij7890', email: 'ij7890@srmist.edu.in', ...pw('reset-me-1') });
tables.users.push(admin, s1, s2, s3, s4, s5);
// A stray auth user (e.g. an old test sign-up) holding s4's email.
const strayId = crypto.randomUUID();
authUsers.set(strayId, { email: 'gh3456@srmist.edu.in', password: 'attacker', app_metadata: {}, confirmed: false });

const handler = (await import('../../src/server.js')).default;
const signup = (await import('./helpers/signup.mjs')).installSignupDoubles();
const srv = http.createServer((req, res) => handler(req, res));
await new Promise((r) => srv.listen(0, r));
const base = `http://127.0.0.1:${srv.address().port}`;
const post = async (path, body) => {
  const res = await fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  return { status: res.status, body: await res.json().catch(() => ({})) };
};
const login = (email, password) => post('/api/auth/srmist-login', { email, password });
const row = (id) => tables.users.find((u) => u.id === id);

let passed = 0;
const test = async (name, fn) => { await fn(); passed += 1; console.log(`ok - ${name}`); };

try {
  await test('legacy sign-in works and moves the account to Supabase Auth', async () => {
    const r = await login('ab1234@srmist.edu.in', 'student-pass');
    assert.equal(r.status, 200);
    const u = row(s1.id);
    assert.ok(u.auth_user_id, 'linked');
    assert.equal(u.password_hash, 'supabase-auth');
    assert.equal(u.salt, null);
    assert.equal(authUsers.get(u.auth_user_id).password, 'student-pass');
    assert.equal(authUsers.get(u.auth_user_id).app_metadata.app_user_id, s1.id);
    assert.equal(authUsers.get(u.auth_user_id).app_metadata.role, undefined, 'role is never copied to Supabase Auth');
  });

  await test('second sign-in after the move is checked by Supabase Auth', async () => {
    const before = calls.create;
    assert.equal((await login('ab1234@srmist.edu.in', 'student-pass')).status, 200);
    assert.equal(calls.create, before, 'no new auth user');
    assert.equal((await login('ab1234@srmist.edu.in', 'wrong-pass')).status, 401);
  });

  await test('admin keeps a DB-sourced role through the move', async () => {
    const r = await login('quizsrm@gmail.com', 'admin-pass-123');
    assert.equal(r.status, 200);
    assert.equal(r.body.data.role, 'super_admin');
    assert.equal(verifyAuthToken(r.body.data.token).role, 'super_admin');
    assert.ok(row(admin.id).auth_user_id);
    const again = await login('quizsrm@gmail.com', 'admin-pass-123');
    assert.equal(again.status, 200);
    assert.equal(again.body.data.role, 'super_admin');
    row(admin.id).role = 'user'; // demoted in the DB -> no longer admin, and non-campus email refused
    assert.equal((await login('quizsrm@gmail.com', 'admin-pass-123')).status, 403);
    row(admin.id).role = 'super_admin';
  });

  await test('NetID-only legacy row moves over and keeps signing in', async () => {
    assert.equal((await login('cd5678@srmist.edu.in', 'legacy-pass')).status, 200);
    assert.ok(row(s2.id).auth_user_id);
    assert.equal((await login('cd5678@srmist.edu.in', 'legacy-pass')).status, 200);
  });

  await test('a failed move never blocks sign-in (stays on the legacy hash)', async () => {
    knobs.createFails = true;
    assert.equal((await login('ef9012@srmist.edu.in', 'short1')).status, 200);
    assert.equal(row(s3.id).auth_user_id, null);
    assert.equal((await login('ef9012@srmist.edu.in', 'short1')).status, 200);
    knobs.createFails = false;
    assert.equal((await login('ef9012@srmist.edu.in', 'short1')).status, 200);
    assert.ok(row(s3.id).auth_user_id, 'moves over once Supabase Auth accepts it');
  });

  await test('a stray auth user with the same email is replaced, never adopted', async () => {
    assert.equal((await login('gh3456@srmist.edu.in', 'stray-pass')).status, 200);
    const u = row(s4.id);
    assert.ok(u.auth_user_id && u.auth_user_id !== strayId);
    assert.ok(!authUsers.has(strayId));
    assert.equal((await login('gh3456@srmist.edu.in', 'attacker')).status, 401);
  });

  await test('Supabase Auth outage answers 503, not "wrong password"', async () => {
    knobs.rpcFails = true;
    assert.equal((await login('ab1234@srmist.edu.in', 'student-pass')).status, 503);
    knobs.rpcFails = false;
  });

  const resetWith = async (user, newPassword) => {
    const raw = crypto.randomUUID().replace(/-/g, '') + crypto.randomUUID().replace(/-/g, '');
    tables.password_reset_tokens.push({ token_hash: passwordResetService.hashToken(raw), user_id: user.id, email: user.email, expires_at: new Date(Date.now() + 3600e3).toISOString(), used: false, created_at: new Date().toISOString() });
    return post('/api/auth/reset-password', { token: raw, newPassword });
  };

  await test('password reset on an unmoved account moves it with the new password', async () => {
    const r = await resetWith(s5, 'brand-new-pass');
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.ok(row(s5.id).auth_user_id);
    assert.equal((await login('ij7890@srmist.edu.in', 'reset-me-1')).status, 401);
    assert.equal((await login('ij7890@srmist.edu.in', 'brand-new-pass')).status, 200);
  });

  await test('password reset on a moved account changes it in Supabase Auth only', async () => {
    const r = await resetWith(row(s1.id), 'student-pass-2');
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(row(s1.id).password_hash, 'supabase-auth');
    assert.equal((await login('ab1234@srmist.edu.in', 'student-pass')).status, 401);
    assert.equal((await login('ab1234@srmist.edu.in', 'student-pass-2')).status, 200);
    assert.equal((await resetWith(row(s1.id), 'student-pass-2')).status, 400, 'same password refused');
  });

  await test('deleted auth user: sign-in points to Forgot password, and reset recovers', async () => {
    const u = row(s1.id);
    authUsers.delete(u.auth_user_id); u.auth_user_id = null; // ON DELETE SET NULL
    const r = await login('ab1234@srmist.edu.in', 'student-pass-2');
    assert.equal(r.status, 401);
    assert.match(r.body.error, /Forgot password/);
    assert.equal((await resetWith(u, 'student-pass-3')).status, 200);
    assert.equal((await login('ab1234@srmist.edu.in', 'student-pass-3')).status, 200);
  });

  await test('registration needs the emailed code, and the account moves to Supabase Auth on first sign-in', async () => {
    const start = await post('/api/auth/srmist-register', { fullName: 'New Kid', email: 'nk1111@srmist.edu.in', password: 'new-kid-pass' });
    assert.equal(start.status, 202, JSON.stringify(start.body));
    assert.equal(start.body.data.devCode, undefined); // never returned when deployed
    assert.equal(tables.users.find((x) => x.email === 'nk1111@srmist.edu.in'), undefined); // nothing created yet
    assert.equal((await login('nk1111@srmist.edu.in', 'new-kid-pass')).status, 401);

    const { signupId } = start.body.data;
    const code = signup.codeFor('nk1111@srmist.edu.in');
    const wrong = code === '000000' ? '111111' : '000000';
    assert.equal((await post('/api/auth/verify-signup', { signupId: 'someone-elses-id', email: 'nk1111@srmist.edu.in', code })).status, 400);
    assert.equal((await post('/api/auth/verify-signup', { signupId, email: 'nk1111@srmist.edu.in', code: wrong })).status, 400);
    const ok = await post('/api/auth/verify-signup', { signupId, email: 'nk1111@srmist.edu.in', code });
    assert.equal(ok.status, 201, JSON.stringify(ok.body));
    assert.equal((await post('/api/auth/verify-signup', { signupId, email: 'nk1111@srmist.edu.in', code })).status, 400); // single use

    const u = tables.users.find((x) => x.email === 'nk1111@srmist.edu.in');
    assert.equal(u.role, 'user');
    assert.equal((await login('nk1111@srmist.edu.in', 'new-kid-pass')).status, 200);
    assert.ok(row(u.id).auth_user_id); // lazy move on first sign-in
    assert.equal((await post('/api/auth/srmist-register', { fullName: 'X', email: 'nk1111@srmist.edu.in', password: 'other-pass' })).status, 409);
  });

  await test('a second sign-up for the same address cannot take over the first', async () => {
    const victim = await post('/api/auth/srmist-register', { fullName: 'Victim', email: 'vv3333@srmist.edu.in', password: 'victim-pass' });
    assert.equal(victim.status, 202);
    const victimCode = signup.codeFor('vv3333@srmist.edu.in');
    // Within the minute, a second request for the same inbox is refused.
    assert.equal((await post('/api/auth/srmist-register', { fullName: 'Attacker', email: 'vv3333@srmist.edu.in', password: 'attacker-pass' })).status, 429);
    signup.clearCooldowns();
    const attacker = await post('/api/auth/srmist-register', { fullName: 'Attacker', email: 'vv3333@srmist.edu.in', password: 'attacker-pass' });
    assert.equal(attacker.status, 202);
    // The victim's code only works with the victim's own sign-up id.
    assert.equal((await post('/api/auth/verify-signup', { signupId: attacker.body.data.signupId, email: 'vv3333@srmist.edu.in', code: victimCode })).status, 400);
    assert.equal((await post('/api/auth/verify-signup', { signupId: victim.body.data.signupId, email: 'vv3333@srmist.edu.in', code: victimCode })).status, 201);
    assert.equal((await login('vv3333@srmist.edu.in', 'victim-pass')).status, 200);
    assert.equal((await login('vv3333@srmist.edu.in', 'attacker-pass')).status, 401);
  });

  await test('five wrong codes end the sign-up', async () => {
    signup.clearCooldowns();
    const start = await post('/api/auth/srmist-register', { fullName: 'Guess', email: 'gg4444@srmist.edu.in', password: 'guess-pass' });
    const { signupId } = start.body.data;
    const code = signup.codeFor('gg4444@srmist.edu.in');
    const wrong = code === '000000' ? '111111' : '000000';
    for (let i = 0; i < 4; i++) assert.equal((await post('/api/auth/verify-signup', { signupId, code: wrong })).status, 400);
    assert.equal((await post('/api/auth/verify-signup', { signupId, code: wrong })).status, 429);
    assert.equal((await post('/api/auth/verify-signup', { signupId, code })).status, 400); // gone
  });

  await test('before the DB migration (no auth_user_id column) only the legacy path runs', async () => {
    const old = { id: crypto.randomUUID(), username: 'kl2222', email: 'kl2222@srmist.edu.in', role: 'user', is_verified: true, created_at: '2026-01-01', ...pw('old-pass') };
    tables.users.push(old);
    const before = calls.create;
    assert.equal((await login('kl2222@srmist.edu.in', 'old-pass')).status, 200);
    assert.equal(calls.create, before);
    assert.ok(!('auth_user_id' in row(old.id)));
  });

  console.log(`\n${passed} passed`);
} catch (e) {
  console.error(e); process.exitCode = 1;
} finally {
  srv.close();
  setTimeout(() => process.exit(process.exitCode || 0), 50);
}
