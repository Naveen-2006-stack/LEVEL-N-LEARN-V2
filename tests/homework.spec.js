import { test, expect } from '@playwright/test';

/**
 * Self-paced homework API. Auth/validation checks always run; the parts that need
 * the assignments tables (draft migration) or a real Supabase skip gracefully.
 */
const API = process.env.HW_API_BASE || 'http://localhost:4000';
const CODE_RE = /^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{8}$/;

async function login(request, email, password) {
  const res = await request.post(`${API}/api/auth/srmist-login`, { data: { email, password }, timeout: 60000 });
  const body = await res.json();
  return body?.data;
}

test.describe('Homework API', () => {
  test.setTimeout(120000);

  test('requires sign-in', async ({ request }) => {
    for (const [method, path] of [['get', '/api/assignments'], ['get', '/api/hw/ABCD2345'], ['post', '/api/hw/ABCD2345/start']]) {
      const res = await request[method](`${API}${path}`);
      expect(res.status()).toBe(401);
    }
  });

  test('validates input', async ({ request }) => {
    const host = await login(request, 'hostuser@srmist.edu.in', 'password123');
    const headers = { Authorization: `Bearer ${host.token}` };
    const bad = await request.post(`${API}/api/assignments`, { headers, data: { quizId: 'q_demo1', dueAt: 'not-a-date' } });
    expect(bad.status()).toBe(400);
    const bad2 = await request.post(`${API}/api/assignments`, { headers, data: { quizId: 'q_demo1', settings: { showAnswersAfter: 'whenever' } } });
    expect(bad2.status()).toBe(400);
  });

  test('assign, play, score server-side, one attempt', async ({ request }) => {
    const host = await login(request, 'hostuser@srmist.edu.in', 'password123');
    const student = await login(request, 'examinee@srmist.edu.in', 'pass123');
    const H = { Authorization: `Bearer ${host.token}` };
    const S = { Authorization: `Bearer ${student.token}` };

    const quizzes = await (await request.get(`${API}/api/quizzes`)).json();
    const mine = (quizzes.quizzes || []).find((q) => q.creator_id === host.id);
    test.skip(!mine, 'host owns no persisted quiz in this environment');

    const created = await request.post(`${API}/api/assignments`, { headers: H, data: { quizId: mine.id, settings: { shuffle: true, showAnswersAfter: 'submit' } } });
    test.skip([500, 503].includes(created.status()), 'homework tables not available (migration pending or no database)');
    expect(created.status()).toBe(201);
    const { code, url, id } = await created.json();
    expect(code).toMatch(CODE_RE);
    expect(url).toContain(`/hw/${code}`);

    // Non-owner cannot see results
    expect((await request.get(`${API}/api/assignments/${id}/results`, { headers: S })).status()).toBe(403);

    const info = await (await request.get(`${API}/api/hw/${code}`, { headers: S })).json();
    expect(info.questionCount).toBeGreaterThan(0);
    expect(info.questions).toBeUndefined();

    const start = await (await request.post(`${API}/api/hw/${code}/start`, { headers: S })).json();
    expect(start.questions.length).toBe(info.questionCount);
    for (const q of start.questions) expect(q.correct_option).toBeUndefined();

    const a1 = await (await request.post(`${API}/api/hw/${code}/answer`, { headers: S, data: { questionIndex: 0, answer: 0 } })).json();
    expect(typeof a1.isCorrect).toBe('boolean');
    const again = await request.post(`${API}/api/hw/${code}/answer`, { headers: S, data: { questionIndex: 0, answer: 1 } });
    expect(again.status()).toBe(409);

    const fin = await (await request.post(`${API}/api/hw/${code}/finish`, { headers: S })).json();
    expect(fin.score).toBe(fin.correct * 1000);
    const late = await request.post(`${API}/api/hw/${code}/answer`, { headers: S, data: { questionIndex: 1, answer: 0 } });
    expect(late.status()).toBe(409);

    const results = await (await request.get(`${API}/api/assignments/${id}/results`, { headers: H })).json();
    expect(results.students.length).toBe(1);

    expect((await request.delete(`${API}/api/assignments/${id}`, { headers: H })).status()).toBe(200);
  });
});
