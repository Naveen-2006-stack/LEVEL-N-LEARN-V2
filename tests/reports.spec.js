import { test, expect } from '@playwright/test';

// API-level spec for session reports (host) and practice review (player).
const API = (process.env.API_URL || 'http://localhost:4000') + '/api';

async function login(request, email) {
  const res = await request.post(`${API}/auth/srmist-login`, { data: { email, password: 'pass123' } });
  const json = await res.json();
  expect(json.success).toBeTruthy();
  return json.data;
}
const auth = (u) => ({ Authorization: `Bearer ${u.token}` });

test.describe('Session reports and practice review API', () => {
  test('requires a signed-in host and rejects unknown sessions', async ({ request }) => {
    expect((await request.get(`${API}/sessions`)).status()).toBe(401);
    expect((await request.get(`${API}/sessions/00000000-0000-4000-8000-000000000000/report`)).status()).toBe(401);
    expect((await request.get(`${API}/sessions/00000000-0000-4000-8000-000000000000/my-review`)).status()).toBe(401);

    const host = await login(request, 'proctor@srmist.edu.in');
    const res = await request.get(`${API}/sessions/00000000-0000-4000-8000-000000000000/report`, { headers: auth(host) });
    expect(res.status()).toBe(404);
    const list = await request.get(`${API}/sessions`, { headers: auth(host) });
    expect(list.status()).toBe(200);
    expect(Array.isArray((await list.json()).data)).toBe(true);
  });

  test('full game produces a host report and a player review', async ({ request }) => {
    test.setTimeout(90000);
    const host = await login(request, 'proctor@srmist.edu.in');
    const student = await login(request, 'standardstudent@srmist.edu.in');
    const other = await login(request, 'player2@srmist.edu.in').catch(() => null);

    const created = await request.post(`${API}/sessions`, { data: { token: host.token, quizId: 'q_001' } });
    expect(created.status()).toBe(201);
    const { roomPin, sessionId } = (await created.json()).data;

    const joinRes = await request.post(`${API}/game/join`, {
      data: { roomPin, username: student.email, userId: student.id, token: student.token },
    });
    const join = (await joinRes.json()).data;
    expect(join.gameState.sessionId).toBe(sessionId);

    const hostAct = (actionType) => request.post(`${API}/game/host-action`, { data: { roomPin, token: host.token, actionType } });
    expect((await hostAct('start_game')).ok()).toBeTruthy();

    // Question 0 right (option 1), question 1 wrong.
    const submit = (questionIndex, selectedOption) => request.post(`${API}/game/submit`, {
      data: { roomPin, playerToken: join.playerToken, questionIndex, selectedOption, responseTimeMs: 1500 },
    });
    expect((await (await submit(0, 1)).json()).isCorrect).toBe(true);
    expect((await hostAct('next_question')).ok()).toBeTruthy();
    expect((await (await submit(1, 0)).json()).isCorrect).toBe(false);

    // Review is not available while the game is live.
    const early = await request.get(`${API}/sessions/${sessionId}/my-review`, { headers: auth(student) });
    expect([404, 409]).toContain(early.status());

    const ended = await request.post(`${API}/game/end`, { data: { roomPin, token: host.token } });
    expect(ended.ok()).toBeTruthy();

    // Host report
    const rep = await request.get(`${API}/sessions/${sessionId}/report`, { headers: auth(host) });
    expect(rep.status()).toBe(200);
    const body = await rep.json();
    if (body.code !== 'MIGRATION_PENDING') {
      expect(body.data.questions).toHaveLength(2);
      expect(body.data.questions[0].accuracy).toBe(100);
      expect(body.data.questions[1].accuracy).toBe(0);
      expect(body.data.mostMissed[0].index).toBe(1);
      const row = body.data.students.find((s) => s.correctCount === 1);
      expect(row).toBeTruthy();
      expect(row.total).toBe(2);
    }
    expect(body.data.students.length).toBe(1);

    // Other users cannot read it
    const stranger = await request.get(`${API}/sessions/${sessionId}/report`, { headers: auth(student) });
    expect(stranger.status()).toBe(403);

    // Player review: answer keys plus own answers
    const review = await request.get(`${API}/sessions/${sessionId}/my-review`, { headers: auth(student) });
    if (review.status() === 503) {
      expect((await review.json()).code).toBe('MIGRATION_PENDING');
    } else {
      expect(review.status()).toBe(200);
      const r = (await review.json()).data;
      expect(r.missedIndexes).toEqual([1]);
      expect(r.questions[1].question.correct_option).toBe(2);
      expect(r.questions[1].answer).toBe(0);
    }

    // Someone who never played is refused
    if (other) {
      const no = await request.get(`${API}/sessions/${sessionId}/my-review`, { headers: auth(other) });
      expect([403, 503]).toContain(no.status());
    }

    // Host's past sessions list includes it
    const list = await (await request.get(`${API}/sessions`, { headers: auth(host) })).json();
    expect(list.data.find((s) => s.id === sessionId)?.players).toBe(1);
  });
});
