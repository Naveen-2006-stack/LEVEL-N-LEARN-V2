import { test, expect } from '@playwright/test';

// API-level tests for the question bank, duplicate and quiz sharing.
// They skip (not fail) when the backend cannot persist quizzes (no Supabase) or
// when the sharing migration has not been applied (MIGRATION_PENDING).
const API = process.env.BANK_API_URL || 'http://localhost:4000/api';

async function login(request, email, password) {
  const res = await request.post(`${API}/auth/srmist-login`, { data: { email, password } });
  const body = await res.json();
  return body.data.token;
}
const auth = (t) => ({ Authorization: `Bearer ${t}` });

test.describe.serial('Question bank, duplicate and sharing', () => {
  let owner; let coHost; let outsider; let quizId; let coHostId;

  test.beforeAll(async ({ request }) => {
    owner = await login(request, 'hostuser@srmist.edu.in', 'password123');
    coHost = await login(request, 'scholar@srmist.edu.in', 'pass123');
    outsider = await login(request, 'proctor@srmist.edu.in', 'pass123');
  });

  test('requires authentication', async ({ request }) => {
    expect((await request.get(`${API}/question-bank`)).status()).toBe(401);
    expect((await request.post(`${API}/quizzes/x/duplicate`)).status()).toBe(401);
    expect((await request.get(`${API}/quizzes/x/shares`)).status()).toBe(401);
  });

  test('creates a quiz with course and tags and searches the bank', async ({ request }) => {
    const res = await request.post(`${API}/quizzes`, {
      headers: auth(owner),
      data: {
        title: `Bank OS ${Date.now()}`,
        course: 'CS101',
        tags: ['Unit1', 'os'],
        questions: [{ question_text: 'What is demand paging?', options: ['Lazy load', 'Eager load'], correct_option: 0, tags: ['Memory'] }],
      },
    });
    const body = await res.json();
    test.skip(!body.success, 'backend cannot persist quizzes in this environment');
    quizId = body.data.id;

    const bank = await (await request.get(`${API}/question-bank?q=demand&tag=memory`, { headers: auth(owner) })).json();
    expect(bank.success).toBe(true);
    expect(bank.questions.some((q) => q.quiz_id === quizId)).toBe(true);

    const none = await (await request.get(`${API}/question-bank?q=demand&course=NOPE`, { headers: auth(owner) })).json();
    expect(none.questions.some((q) => q.quiz_id === quizId)).toBe(false);

    // Someone with no access does not see it.
    const other = await (await request.get(`${API}/question-bank?q=demand`, { headers: auth(outsider) })).json();
    expect(other.questions.some((q) => q.quiz_id === quizId)).toBe(false);
  });

  test('owner can duplicate; a stranger cannot', async ({ request }) => {
    test.skip(!quizId, 'no quiz');
    const ok = await request.post(`${API}/quizzes/${quizId}/duplicate`, { headers: auth(owner) });
    expect(ok.status()).toBe(201);
    expect((await ok.json()).data.title).toMatch(/\(copy\)$/);
    expect((await request.post(`${API}/quizzes/${quizId}/duplicate`, { headers: auth(outsider) })).status()).toBe(403);
  });

  test('sharing: owner only, validated targets, co-host gets edit but not delete', async ({ request }) => {
    test.skip(!quizId, 'no quiz');
    const probe = await request.get(`${API}/quizzes/${quizId}/shares`, { headers: auth(owner) });
    const probeBody = await probe.json();
    test.skip(probeBody.code === 'MIGRATION_PENDING' || !probe.ok(), 'quiz_shares table not available');

    // Non-owner cannot manage shares
    expect((await request.post(`${API}/quizzes/${quizId}/shares`, { headers: auth(outsider), data: { email: 'scholar@srmist.edu.in', role: 'cohost' } })).status()).toBe(403);
    // Bad targets
    expect((await request.post(`${API}/quizzes/${quizId}/shares`, { headers: auth(owner), data: { email: 'someone@gmail.com', role: 'cohost' } })).status()).toBe(403);
    expect((await request.post(`${API}/quizzes/${quizId}/shares`, { headers: auth(owner), data: { email: 'nobody-here@srmist.edu.in', role: 'cohost' } })).status()).toBe(404);
    expect((await request.post(`${API}/quizzes/${quizId}/shares`, { headers: auth(owner), data: { email: 'scholar@srmist.edu.in', role: 'admin' } })).status()).toBe(400);

    // Before sharing: no edit
    expect((await request.put(`${API}/quizzes/${quizId}`, { headers: auth(coHost), data: { tags: ['x'] } })).status()).toBe(403);

    const add = await request.post(`${API}/quizzes/${quizId}/shares`, { headers: auth(owner), data: { email: 'scholar@srmist.edu.in', role: 'cohost' } });
    expect(add.status()).toBe(201);
    coHostId = (await add.json()).share.user_id;

    const list = await (await request.get(`${API}/quizzes/${quizId}/shares`, { headers: auth(owner) })).json();
    expect(list.shares.map((s) => s.user_id)).toContain(coHostId);

    // Shared quiz shows in the co-host's list with shared_role and the answer key is visible
    const mine = await (await request.get(`${API}/quizzes?limit=100`, { headers: auth(coHost) })).json();
    expect(mine.quizzes.find((q) => q.id === quizId)?.shared_role).toBe('cohost');
    const got = await (await request.get(`${API}/quizzes/${quizId}`, { headers: auth(coHost) })).json();
    expect(got.data.questions[0].correct_option).toBe(0);

    // Co-host can edit and duplicate, cannot delete or manage shares
    expect((await request.put(`${API}/quizzes/${quizId}`, { headers: auth(coHost), data: { tags: ['edited'] } })).status()).toBe(200);
    expect((await request.post(`${API}/quizzes/${quizId}/duplicate`, { headers: auth(coHost) })).status()).toBe(201);
    expect((await request.delete(`${API}/quizzes/${quizId}`, { headers: auth(coHost) })).status()).toBe(403);
    expect((await request.get(`${API}/quizzes/${quizId}/shares`, { headers: auth(coHost) })).status()).toBe(403);

    // Revoke
    expect((await request.delete(`${API}/quizzes/${quizId}/shares/${coHostId}`, { headers: auth(owner) })).status()).toBe(200);
    expect((await request.put(`${API}/quizzes/${quizId}`, { headers: auth(coHost), data: { tags: ['x'] } })).status()).toBe(403);
  });

  test('owner can delete', async ({ request }) => {
    test.skip(!quizId, 'no quiz');
    expect((await request.delete(`${API}/quizzes/${quizId}`, { headers: auth(owner) })).status()).toBe(200);
  });
});
