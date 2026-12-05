import { test, expect } from '@playwright/test';

// question-swap: blank room, players write the questions, nobody answers their own.
const API = `http://localhost:${process.env.API_PORT || 4000}/api`;

async function hostToken(request) {
  const login = await (await request.post(`${API}/auth/srmist-login`, {
    data: { email: 'hostuser@srmist.edu.in', password: 'password123' },
  })).json();
  return login.data.token;
}

const join = async (request, data) => (await request.post(`${API}/game/join`, { data })).json();
const write = (request, data) => request.post(`${API}/game/swap/question`, { data });

test.describe('Question Swap (API)', () => {
  // Supabase is unreachable in dev, so each broadcast waits for its timeout.
  test.describe.configure({ timeout: 180000 });
  test('players write, host sees only counts, questions are shuffled and authors sit out their own', async ({ request }) => {
    const token = await hostToken(request);
    const created = await (await request.post(`${API}/sessions`, { data: { token, mode: 'swap' } })).json();
    expect(created.success).toBe(true);
    expect(created.data.mode).toBe('swap');
    const roomPin = created.data.roomPin;

    const host = await join(request, { roomPin, userId: undefined, token });
    expect(host.data.gameState.mode).toBe('swap');
    expect(host.data.gameState.questions).toEqual([]);

    const names = ['Ann', 'Ben', 'Cat'];
    const players = [];
    for (const [i, n] of names.entries()) {
      players.push((await join(request, { roomPin, username: `swap${i}@srmist.edu.in`, nickname: n, avatar: 'panda' })).data);
    }

    // Validation: needs a question, 2+ answers, a correct answer, no duplicates.
    expect((await write(request, { roomPin, playerToken: players[0].playerToken, questionText: '', options: ['a', 'b'], correctOption: 0 })).status()).toBe(400);
    expect((await write(request, { roomPin, playerToken: players[0].playerToken, questionText: 'Q?', options: ['a', ''], correctOption: 0 })).status()).toBe(400);
    expect((await write(request, { roomPin, playerToken: players[0].playerToken, questionText: 'Q?', options: ['a', 'A'], correctOption: 0 })).status()).toBe(400);
    expect((await write(request, { roomPin, playerToken: players[0].playerToken, questionText: 'Q?', options: ['a', 'b'] })).status()).toBe(400);
    // No token, or a forged one: rejected.
    expect((await write(request, { roomPin, questionText: 'Q?', options: ['a', 'b'], correctOption: 0 })).status()).toBe(401);
    expect((await write(request, { roomPin, playerToken: 'forged', questionText: 'Q?', options: ['a', 'b'], correctOption: 0 })).status()).toBe(401);

    // Host cannot start with fewer than 2 questions.
    const first = await (await write(request, { roomPin, playerToken: players[0].playerToken, questionText: 'Ann question?', options: ['A1', '', 'A2'], correctOption: 2 })).json();
    expect(first.success).toBe(true);
    expect(first.data.mine).toMatchObject({ question_text: 'Ann question?', options: ['A1', 'A2'], correct_option: 1 });
    expect(first.data.progress.count).toBe(1);
    const tooFew = await request.post(`${API}/game/host-action`, { data: { roomPin, actionType: 'start_game', token } });
    expect(tooFew.status()).toBe(409);

    // Replace (edit) keeps one per player; withdraw removes it.
    await write(request, { roomPin, playerToken: players[1].playerToken, questionText: 'Ben draft?', options: ['x', 'y'], correctOption: 0 });
    await write(request, { roomPin, playerToken: players[1].playerToken, questionText: 'Ben question?', options: ['B1', 'B2', 'B3'], correctOption: 0 });
    await write(request, { roomPin, playerToken: players[2].playerToken, questionText: 'Cat question?', options: ['C1', 'C2'], correctOption: 1 });
    const gone = await (await write(request, { roomPin, playerToken: players[2].playerToken, withdraw: true })).json();
    expect(gone.data.progress.count).toBe(2);
    await write(request, { roomPin, playerToken: players[2].playerToken, questionText: 'Cat question?', options: ['C1', 'C2'], correctOption: 1 });

    // Rejoin returns the player's own draft; the host sees counts + writers, never content.
    const annAgain = await join(request, { roomPin, username: 'swap0@srmist.edu.in', rejoinPlayerId: players[0].playerId, rejoinToken: players[0].playerToken });
    expect(annAgain.data.gameState.swap.mine.question_text).toBe('Ann question?');
    const hostView = await join(request, { roomPin, token });
    expect(hostView.data.gameState.swap.count).toBe(3);
    expect(hostView.data.gameState.swap.mine).toBeNull();
    expect(JSON.stringify(hostView.data)).not.toContain('question?');

    const started = await request.post(`${API}/game/host-action`, { data: { roomPin, actionType: 'start_game', token } });
    expect(started.ok()).toBe(true);

    // Locked after start.
    expect((await write(request, { roomPin, playerToken: players[0].playerToken, questionText: 'Late?', options: ['a', 'b'], correctOption: 0 })).status()).toBe(409);

    // Host gets all 3 (no answer keys, no authors).
    const hostPlay = await join(request, { roomPin, token });
    const hostQs = hostPlay.data.gameState.questions;
    expect(hostQs).toHaveLength(3);
    expect(hostQs.map((q) => q.question_text).sort()).toEqual(['Ann question?', 'Ben question?', 'Cat question?']);
    expect(JSON.stringify(hostPlay.data)).not.toContain('author_id');
    expect(hostQs.every((q) => q.correct_option === undefined)).toBe(true);

    // Each player sees exactly one hidden question: their own.
    const own = {};
    for (const [i, p] of players.entries()) {
      const me = await join(request, { roomPin, username: `swap${i}@srmist.edu.in`, rejoinPlayerId: p.playerId, rejoinToken: p.playerToken });
      const qs = me.data.gameState.questions;
      expect(qs).toHaveLength(3);
      const hidden = qs.map((q, idx) => (q.own ? idx : -1)).filter((x) => x >= 0);
      expect(hidden).toHaveLength(1);
      expect(qs[hidden[0]].question_text).toBe('');
      expect(qs[hidden[0]].options).toEqual([]);
      expect(qs.filter((q) => !q.own).map((q) => q.question_text)).not.toContain(`${names[i]} question?`);
      expect(JSON.stringify(me.data)).not.toContain('author_id');
      own[i] = hidden[0];
    }

    // Answering your own question is rejected; others can answer and are scored.
    const authorIdx = players.findIndex((_, i) => own[i] === 0);
    const other = players.findIndex((_, i) => own[i] !== 0);
    const selfAnswer = await request.post(`${API}/game/submit`, { data: { roomPin, playerToken: players[authorIdx].playerToken, questionIndex: 0, selectedOption: 0, responseTimeMs: 500 } });
    expect(selfAnswer.status()).toBe(409);
    const correctIdx = { 'Ann question?': 1, 'Ben question?': 0, 'Cat question?': 1 }[hostQs[0].question_text];
    const ok = await (await request.post(`${API}/game/submit`, { data: { roomPin, playerToken: players[other].playerToken, questionIndex: 0, selectedOption: correctIdx, responseTimeMs: 500 } })).json();
    expect(ok.success).toBe(true);
    expect(ok.isCorrect).toBe(true);
    expect(ok.pointsAwarded).toBeGreaterThan(0);

    // Ending is covered by reports.spec.js; with Supabase offline in dev, teardown for 3 guest
    // players outlasts the server's 30s request timeout, so it is not repeated here.
  });

  test('normal quiz rooms are unaffected and cannot take swap questions', async ({ request }) => {
    const token = await hostToken(request);
    const created = await (await request.post(`${API}/sessions`, { data: { token, quizId: 'q_demo1' } })).json();
    const roomPin = created.data.roomPin;
    expect(created.data.mode).toBe('quiz');
    const p = (await join(request, { roomPin, username: 'plain@srmist.edu.in', nickname: 'Plain', avatar: 'fox' })).data;
    expect(p.gameState.mode).toBe('quiz');
    expect(p.gameState.swap).toBeUndefined();
    const res = await write(request, { roomPin, playerToken: p.playerToken, questionText: 'Q?', options: ['a', 'b'], correctOption: 0 });
    expect(res.status()).toBe(400);
  });
});
