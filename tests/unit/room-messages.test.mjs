// Live-room messages: the server signs them and the browser verifier drops
// anything forged, tampered with, replayed or meant for another room. Also
// checks the per-room player cap. Uses the in-memory Redis fallback.
// Run: node tests/unit/room-messages.test.mjs
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'test-secret-for-room-message-checks-only';
process.env.ROOM_MAX_PLAYERS = '3';
delete process.env.REDIS_URL;

const assert = (await import('node:assert/strict')).default;
const crypto = await import('node:crypto');
const { signRoomMessage, verifyRoomMessage, broadcastPublicKey, envelopeSigningInput } = await import('../../src/utils/broadcastSigning.js');
const { createRoomMessageVerifier } = await import('../../src/lib/roomMessages.js');

let passed = 0;
async function test(name, fn) {
  await fn();
  passed += 1;
  console.log(`ok - ${name}`);
}

const PIN = '123456';
const collect = async (verifier, messages) => {
  const got = [];
  for (const m of messages) await verifier.handle({ type: 'broadcast', event: m?.event, payload: m }, (x) => got.push(x));
  return got;
};
const joined = (v, serverTime = Date.now()) => v.setJoinInfo({ broadcastKey: broadcastPublicKey(), serverTime });

await test('the server signature checks out on the server and in the browser verifier', async () => {
  const env = signRoomMessage(PIN, 'game_over', { reason: 'host', finalLeaderboard: [{ id: 'a', score: 3 }] });
  assert.equal(verifyRoomMessage(env), true);
  const v = createRoomMessageVerifier(PIN);
  joined(v);
  const got = await collect(v, [env]);
  assert.deepEqual(got, [{ event: 'game_over', payload: { reason: 'host', finalLeaderboard: [{ id: 'a', score: 3 }] } }]);
});

await test('the key is the same on every instance (derived from JWT_SECRET)', async () => {
  const again = await import(`../../src/utils/broadcastSigning.js?second=${Date.now()}`);
  assert.deepEqual(again.broadcastPublicKey(), broadcastPublicKey());
});

await test('unsigned, tampered and wrongly-keyed messages are dropped', async () => {
  const v = createRoomMessageVerifier(PIN);
  joined(v);
  const good = signRoomMessage(PIN, 'leaderboard_update', { leaderboard: [] });
  const tampered = { ...good, n: 'fresh-nonce-1', p: JSON.stringify({ leaderboard: [{ id: 'me', score: 9999 }] }) };
  const unsigned = { v: 1, pin: PIN, event: 'game_over', ts: Date.now(), n: 'x1', p: '{}' };
  const plainOld = { reason: 'fake' }; // the pre-signing message shape
  // Signed with some other key, as an attacker would.
  const { privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const forged = { v: 1, pin: PIN, event: 'game_over', ts: Date.now(), n: 'x2', p: '{}' };
  forged.s = crypto.sign('sha256', Buffer.from(envelopeSigningInput(forged)), { key: privateKey, dsaEncoding: 'ieee-p1363' }).toString('base64url');
  const got = await collect(v, [tampered, unsigned, plainOld, forged]);
  assert.deepEqual(got, []);
  assert.equal(verifyRoomMessage(tampered), false);
  assert.equal(verifyRoomMessage(forged), false);
});

await test('a message for another room is dropped', async () => {
  const v = createRoomMessageVerifier(PIN);
  joined(v);
  assert.deepEqual(await collect(v, [signRoomMessage('654321', 'game_over', {})]), []);
});

await test('replays are dropped: messages from before this join, and duplicates', async () => {
  const early = signRoomMessage(PIN, 'question_active', { currentQuestionIndex: 0 });
  const late = createRoomMessageVerifier(PIN);
  joined(late, early.ts + 60_000); // this browser joined a minute after it was sent
  assert.deepEqual(await collect(late, [early]), []);

  const v = createRoomMessageVerifier(PIN);
  joined(v);
  const now = signRoomMessage(PIN, 'question_active', { currentQuestionIndex: 1 });
  const noTime = { ...now, n: 'other-nonce', ts: undefined };
  const got = await collect(v, [now, now, noTime]);
  assert.deepEqual(got.map((g) => g.payload.currentQuestionIndex), [1]);
});

await test('nothing is accepted before the join reply arrives', async () => {
  const v = createRoomMessageVerifier(PIN);
  assert.deepEqual(await collect(v, [signRoomMessage(PIN, 'game_over', {})]), []);
});

await test('messages are delivered in arrival order', async () => {
  const v = createRoomMessageVerifier(PIN);
  joined(v);
  const msgs = [0, 1, 2, 3, 4].map((i) => signRoomMessage(PIN, 'leaderboard_update', { i }));
  const got = await collect(v, msgs);
  assert.deepEqual(got.map((g) => g.payload.i), [0, 1, 2, 3, 4]);
});

await test('a room stops taking new players at the cap, but known players can rejoin', async () => {
  const { redis } = await import('../../src/config/redis.js');
  const { gameEngineService, MAX_PLAYERS_PER_ROOM } = await import('../../src/services/gameEngineService.js');
  assert.equal(MAX_PLAYERS_PER_ROOM, 3);
  const pin = '777001';
  await redis.hset(`room:${pin}:meta`, { host_id: 'host-1', status: 'lobby' });
  const first = await gameEngineService.joinPlayer(pin, { username: 'p1', nickname: 'P1' });
  await gameEngineService.joinPlayer(pin, { username: 'p2', nickname: 'P2' });
  await gameEngineService.joinPlayer(pin, { username: 'p3', nickname: 'P3' });
  await assert.rejects(
    () => gameEngineService.joinPlayer(pin, { username: 'p4', nickname: 'P4' }),
    (e) => e.code === 'ROOM_FULL'
  );
  const back = await gameEngineService.joinPlayer(pin, { username: 'p1', nickname: 'P1', rejoinPlayerId: first.playerId, rejoinToken: first.playerToken });
  assert.equal(back.playerId, first.playerId);
  const host = await gameEngineService.joinPlayer(pin, { userId: 'host-1', username: 'host' });
  assert.ok(host);
});

console.log(`${passed} checks passed`);
process.exit(0);
