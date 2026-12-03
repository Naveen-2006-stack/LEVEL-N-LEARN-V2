import { test, expect } from '@playwright/test';

const API = `http://localhost:${process.env.API_PORT || 4000}/api`;

async function startRoom(request) {
  const login = await (await request.post(`${API}/auth/srmist-login`, {
    data: { email: 'hostuser@srmist.edu.in', password: 'password123' },
  })).json();
  const token = login.data.token;
  const session = await (await request.post(`${API}/sessions`, { data: { token, quizId: 'q_demo1' } })).json();
  return { token, roomPin: session.data.roomPin };
}

const join = (request, data) => request.post(`${API}/game/join`, { data });

test.describe('Lobby identity and teams (API)', () => {
  test('join with nickname/avatar, unique nicknames, leaderboard never shows raw email', async ({ request }) => {
    const { token, roomPin } = await startRoom(request);

    const a = await (await join(request, { roomPin, username: 'alice.smith@srmist.edu.in', nickname: '  <b>Ace</b>  ', avatar: 'fox' })).json();
    expect(a.success).toBe(true);
    expect(a.data.profiles[a.data.playerId]).toMatchObject({ nickname: 'Ace', avatar: 'fox' });

    // Same nickname -> numbered; no nickname -> email local part (not the full email)
    const b = await (await join(request, { roomPin, username: 'bob@srmist.edu.in', nickname: 'ace', avatar: 'owl' })).json();
    expect(b.data.profiles[b.data.playerId].nickname).toBe('ace 2');
    const c = await (await join(request, { roomPin, username: 'carol@srmist.edu.in' })).json();
    expect(c.data.profiles[c.data.playerId].nickname).toBe('carol');
    expect(typeof c.data.profiles[c.data.playerId].avatar).toBe('string');

    // Validation: too short, blocked word, unknown avatar
    expect((await join(request, { roomPin, username: 'x@srmist.edu.in', nickname: 'a' })).status()).toBe(400);
    expect((await join(request, { roomPin, username: 'x@srmist.edu.in', nickname: 'fuck you' })).status()).toBe(400);
    expect((await join(request, { roomPin, username: 'x@srmist.edu.in', nickname: 'Valid', avatar: 'nope' })).status()).toBe(400);

    // Rejoin keeps identity
    const again = await (await join(request, {
      roomPin, username: 'alice.smith@srmist.edu.in', rejoinPlayerId: a.data.playerId, rejoinToken: a.data.playerToken,
    })).json();
    expect(again.data.playerId).toBe(a.data.playerId);
    expect(again.data.profiles[a.data.playerId]).toMatchObject({ nickname: 'Ace', avatar: 'fox' });

    // Probe does not register anyone
    const probe = await (await join(request, { roomPin, username: 'dave@srmist.edu.in', probe: true })).json();
    expect(probe.data.needsIdentity).toBe(true);

    await request.post(`${API}/game/host-action`, { data: { roomPin, actionType: 'start_game', token } });
    const sub = await (await request.post(`${API}/game/submit`, {
      data: { roomPin, playerToken: a.data.playerToken, questionIndex: 0, selectedOption: 1, responseTimeMs: 1000 },
    })).json();
    expect(sub.success).toBe(true);

    // Leaderboard shows nickname/avatar and never the raw email
    const lb = await (await request.get(`${API}/game/leaderboard`, { params: { roomPin, playerToken: a.data.playerToken } })).json();
    const raw = JSON.stringify(lb);
    expect(raw).not.toContain('@srmist.edu.in');
    const me = lb.data.leaderboard.find((r) => r.playerId === a.data.playerId);
    expect(me).toMatchObject({ nickname: 'Ace', username: 'Ace', avatar: 'fox' });
    expect(lb.data.leaderboard.map((r) => r.nickname)).toContain('ace 2');
    expect((await request.get(`${API}/game/leaderboard`, { params: { roomPin } })).status()).toBe(401);
  });

  test('teams: host sets teams, moves a player, team board averages scores', async ({ request }) => {
    const { token, roomPin } = await startRoom(request);
    const players = [];
    for (const [i, n] of ['Ann', 'Ben', 'Cat'].entries()) {
      players.push(await (await join(request, { roomPin, username: `p${i}@srmist.edu.in`, nickname: n, avatar: 'panda' })).json());
    }

    // Non-host cannot set teams
    const forged = await request.post(`${API}/game/host-action`, { data: { roomPin, actionType: 'set_teams', teamCount: 2 } });
    expect(forged.status()).toBe(401);
    const bad = await request.post(`${API}/game/host-action`, { data: { roomPin, actionType: 'set_teams', teamCount: 9, token } });
    expect(bad.ok()).toBeFalsy();

    const set = await (await request.post(`${API}/game/host-action`, { data: { roomPin, actionType: 'set_teams', teamCount: 2, token } })).json();
    expect(set.data.teamCount).toBe(2);
    const teams = players.map((p) => set.data.profiles[p.data.playerId].team);
    expect(teams).toEqual(['team-1', 'team-2', 'team-1']);

    // Move Cat to team 2, so team-1 = Ann (alone), team-2 = Ben + Cat
    const moved = await (await request.post(`${API}/game/host-action`, {
      data: { roomPin, actionType: 'move_player', playerId: players[2].data.playerId, team: 'team-2', token },
    })).json();
    expect(moved.data.profiles[players[2].data.playerId].team).toBe('team-2');

    await request.post(`${API}/game/host-action`, { data: { roomPin, actionType: 'start_game', token } });
    // Ann answers correctly (demo q1: option 1), Ben and Cat do not answer
    const ans = await (await request.post(`${API}/game/submit`, {
      data: { roomPin, playerToken: players[0].data.playerToken, questionIndex: 0, selectedOption: 1, responseTimeMs: 1000 },
    })).json();
    expect(ans.pointsAwarded).toBeGreaterThan(0);

    const lb = await (await request.get(`${API}/game/leaderboard`, { params: { roomPin, token } })).json();
    const board = Object.fromEntries(lb.data.teamBoard.map((t) => [t.id, t]));
    expect(board['team-1']).toMatchObject({ members: 1, averageScore: ans.newTotalScore });
    expect(board['team-2']).toMatchObject({ members: 2, averageScore: 0 });
    expect(lb.data.teamBoard[0].id).toBe('team-1');
    expect(lb.data.leaderboard.find((r) => r.nickname === 'Cat').team).toBe('team-2');
  });
});
