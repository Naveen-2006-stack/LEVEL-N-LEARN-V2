#!/usr/bin/env node
/**
 * Load test: one live room with N simulated students (default 300).
 *
 *   node scripts/load/room-300.js [--players 300] [--questions 5] [--url http://localhost:4000]
 *        [--join-window 20] [--answer-min 200] [--answer-max 6000] [--concurrency 100]
 *        [--json out.json] [--i-know-this-is-prod]
 *
 * Host credentials come from env: LOAD_HOST_EMAIL / LOAD_HOST_PASSWORD (or LOAD_HOST_TOKEN).
 * With none set and a localhost target, a dev host token is minted with the repo's
 * signing secret (so run it with the same JWT_SECRET/.env as the server). No dependencies: Node >= 20 fetch.
 */
import { writeFileSync } from 'node:fs';

const argv = process.argv.slice(2);
const flag = (n) => argv.includes(`--${n}`);
const opt = (n, d) => { const i = argv.indexOf(`--${n}`); return i >= 0 && argv[i + 1] ? argv[i + 1] : d; };

const BASE = opt('url', process.env.LOAD_URL || 'http://localhost:4000').replace(/\/+$/, '');
const PLAYERS = parseInt(opt('players', '300'), 10);
const QUESTIONS = parseInt(opt('questions', '5'), 10);
const JOIN_WINDOW_S = parseFloat(opt('join-window', '20'));
const ANS_MIN = parseInt(opt('answer-min', '200'), 10);
const ANS_MAX = parseInt(opt('answer-max', '6000'), 10);
const CONC = parseInt(opt('concurrency', '100'), 10);
const JSON_OUT = opt('json', '');

const host = new URL(BASE).hostname;
const isLocal = ['localhost', '127.0.0.1', '::1', '[::1]'].includes(host);
if (!isLocal && !flag('i-know-this-is-prod')) {
  console.error(`Refusing to load-test non-local target ${BASE}. Pass --i-know-this-is-prod if you really mean it.`);
  process.exit(2);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const rand = (a, b) => a + Math.random() * (b - a);
const stats = new Map(); // endpoint -> { lat: [], ok, errs: {status: n} }

async function call(endpoint, path, { method = 'POST', body, token } = {}) {
  const s = stats.get(endpoint) || { lat: [], ok: 0, errs: {} };
  stats.set(endpoint, s);
  const t0 = performance.now();
  let status = 0;
  let json = null;
  try {
    const res = await fetch(BASE + path, {
      method,
      headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(30000),
    });
    status = res.status;
    json = await res.json().catch(() => null);
  } catch (e) {
    status = e.name === 'TimeoutError' ? 'timeout' : 'neterr';
  }
  s.lat.push(performance.now() - t0);
  if (typeof status === 'number' && status < 400) s.ok++;
  else s.errs[status] = (s.errs[status] || 0) + 1;
  return { status, json };
}

async function pool(items, limit, fn) {
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (i < items.length) { const k = i++; await fn(items[k], k); }
  }));
}

const pct = (sorted, p) => (sorted.length ? sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)] : 0);

async function hostLogin() {
  if (process.env.LOAD_HOST_TOKEN) return process.env.LOAD_HOST_TOKEN;
  let email = process.env.LOAD_HOST_EMAIL;
  let password = process.env.LOAD_HOST_PASSWORD;
  if (!email || !password) {
    // Local dev convenience: mint a host token with the same signing secret the
    // dev server derives (registration needs a reachable Supabase). Only for
    // localhost targets; production-like servers must use LOAD_HOST_* creds.
    if (!isLocal) throw new Error('Set LOAD_HOST_EMAIL/LOAD_HOST_PASSWORD (or LOAD_HOST_TOKEN) for non-local targets.');
    const { signAuthToken } = await import('../../src/utils/cryptoUtils.js');
    console.log('No host credentials in env: minting a local dev host token.');
    return signAuthToken({ userId: '00000000-0000-4000-8000-00000000load', username: 'loadhost', role: 'user' });
  }
  const r = await call('setup:login', '/api/auth/srmist-login', { body: { email, password } });
  const token = r.json?.data?.token || r.json?.token;
  if (!token) throw new Error(`Host login failed (${r.status}): ${JSON.stringify(r.json)}`);
  return token;
}

async function main() {
  console.log(`Load test -> ${BASE}  players=${PLAYERS} questions=${QUESTIONS} join-window=${JOIN_WINDOW_S}s answer-jitter=${ANS_MIN}-${ANS_MAX}ms`);
  const hostToken = await hostLogin();

  const questions = Array.from({ length: QUESTIONS }, (_, i) => ({
    question_text: `Load question ${i + 1}?`, options: ['A', 'B', 'C', 'D'], correct_option: i % 4,
  }));
  const q = await call('setup:create-quiz', '/api/quizzes', { token: hostToken, body: { title: `Load ${Date.now()}`, questions } });
  let quizId = q.json?.data?.id;
  let QN = QUESTIONS;
  if (!quizId) {
    if (!isLocal) throw new Error(`Quiz creation failed (${q.status}): ${JSON.stringify(q.json)}`);
    // Local dev without a reachable database: the server ships a 2-question demo quiz.
    console.warn(`Quiz creation failed (${q.status}); falling back to built-in demo quiz q_demo1 (2 questions).`);
    quizId = 'q_demo1';
    QN = Math.min(QN, 2);
  }
  const s = await call('setup:create-room', '/api/sessions', { token: hostToken, body: { quizId } });
  const pin = s.json?.data?.roomPin || s.json?.data?.room_pin || s.json?.data?.pin;
  if (!pin) throw new Error(`Room creation failed (${s.status}): ${JSON.stringify(s.json)}`);
  console.log(`Room ${pin} created. Joining ${PLAYERS} players...`);

  // Join, staggered across the join window (students do not click at the same instant).
  const players = [];
  await pool(Array.from({ length: PLAYERS }, (_, i) => i), CONC, async (i) => {
    await sleep(rand(0, JOIN_WINDOW_S * 1000));
    await call('validate-pin', '/api/sessions/validate-pin', { body: { pin } });
    const r = await call('join', '/api/game/join', { body: { roomPin: pin, username: `load_${i}` } });
    if (r.json?.data?.playerToken) players.push({ i, token: r.json.data.playerToken });
  });
  console.log(`Joined ${players.length}/${PLAYERS}. Starting game...`);
  if (!players.length) throw new Error('Nobody joined; aborting.');

  const hostAct = (actionType) => call(`host:${actionType}`, '/api/game/host-action', { body: { roomPin: pin, actionType, token: hostToken } });
  await hostAct('start_game');
  for (let qi = 0; qi < QN; qi++) {
    if (qi > 0) await hostAct('next_question');
    const qStart = Date.now();
    await Promise.all(players.map(async (p) => {
      await sleep(rand(ANS_MIN, ANS_MAX));
      await call('submit', '/api/game/submit', {
        body: { roomPin: pin, playerToken: p.token, questionIndex: qi, selectedOption: Math.floor(rand(0, 4)), responseTimeMs: Date.now() - qStart },
      });
    }));
  }
  await call('host:end', '/api/game/end', { body: { roomPin: pin, token: hostToken } });
  console.log('Done.\n');

  const rows = [];
  for (const [endpoint, st] of stats) {
    if (endpoint.startsWith('setup:')) continue;
    const l = [...st.lat].sort((a, b) => a - b);
    const total = l.length;
    const errs = Object.values(st.errs).reduce((a, b) => a + b, 0);
    rows.push({
      endpoint, requests: total, ok: st.ok, errors: errs, errorRate: total ? +((errs / total) * 100).toFixed(2) : 0,
      errorsByStatus: st.errs, p50: +pct(l, 50).toFixed(1), p95: +pct(l, 95).toFixed(1), p99: +pct(l, 99).toFixed(1), max: +(l.at(-1) || 0).toFixed(1),
    });
  }
  const pad = (v, n) => String(v).padEnd(n);
  console.log(pad('endpoint', 16) + pad('reqs', 7) + pad('err%', 8) + pad('p50ms', 9) + pad('p95ms', 9) + pad('p99ms', 9) + pad('maxms', 9) + 'errors');
  for (const r of rows) console.log(pad(r.endpoint, 16) + pad(r.requests, 7) + pad(r.errorRate, 8) + pad(r.p50, 9) + pad(r.p95, 9) + pad(r.p99, 9) + pad(r.max, 9) + JSON.stringify(r.errorsByStatus));
  const summary = { target: BASE, players: PLAYERS, joined: players.length, questions: QN, endpoints: rows };
  console.log('\nJSON summary:\n' + JSON.stringify(summary, null, 2));
  if (JSON_OUT) writeFileSync(JSON_OUT, JSON.stringify(summary, null, 2));
  process.exit(rows.some((r) => r.errors > 0) ? 1 : 0);
}

main().catch((e) => { console.error('Load test failed:', e.message); process.exit(1); });
