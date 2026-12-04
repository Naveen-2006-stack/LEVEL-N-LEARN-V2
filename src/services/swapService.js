import crypto from 'crypto';
import { redis } from '../config/redis.js';
import { verifyAuthToken } from '../utils/cryptoUtils.js';

/**
 * Question Swap: a live room that starts blank. Each player writes one
 * multiple-choice question in the lobby and marks the correct answer. When the
 * host starts, every question is shuffled into the room's question list and
 * played live. A player never sees or answers the question they wrote, and the
 * host only sees who has written (never what) until the game starts.
 *
 * Storage: Redis hash room:<pin>:swap_questions, field = playerId, value = JSON
 * question. The author is kept server-side only (author_id on the compiled
 * question); it is never sent to any client. Nothing is saved to the host's
 * quiz library.
 */
export const SWAP_MODE = 'swap';
export const SWAP_MIN_QUESTIONS = 2;
export const SWAP_LIMITS = { text: 300, option: 120, minOptions: 2, maxOptions: 4 };
const SWAP_TIME_LIMIT_SECONDS = 20;
const TTL = 86400;

const swapKey = (pin) => `room:${pin}:swap_questions`;

function badRequest(message) {
  const err = new Error(message);
  err.statusCode = 400;
  return err;
}

function conflict(message, code) {
  const err = new Error(message);
  err.statusCode = 409;
  if (code) err.code = code;
  return err;
}

const clean = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();

/** Validate and normalise a player's question. Throws a 400 error on bad input. */
export function validateSwapQuestion({ questionText, options, correctOption }) {
  const text = clean(questionText);
  if (!text) throw badRequest('Write a question first');
  if (text.length > SWAP_LIMITS.text) throw badRequest(`Keep the question under ${SWAP_LIMITS.text} characters`);
  if (!Array.isArray(options)) throw badRequest('Add at least 2 answers');
  const opts = options.map(clean);
  const correct = Number(correctOption);
  if (!Number.isInteger(correct) || correct < 0 || correct >= opts.length) throw badRequest('Mark which answer is correct');
  if (!opts[correct]) throw badRequest('The correct answer cannot be empty');
  // Drop blank answer rows, keeping the correct one's new position.
  const kept = [];
  let keptCorrect = -1;
  opts.forEach((o, i) => {
    if (!o) return;
    if (i === correct) keptCorrect = kept.length;
    kept.push(o);
  });
  if (kept.length < SWAP_LIMITS.minOptions) throw badRequest('Add at least 2 answers');
  if (kept.length > SWAP_LIMITS.maxOptions) throw badRequest(`Use at most ${SWAP_LIMITS.maxOptions} answers`);
  if (kept.some((o) => o.length > SWAP_LIMITS.option)) throw badRequest(`Keep each answer under ${SWAP_LIMITS.option} characters`);
  const lower = kept.map((o) => o.toLowerCase());
  if (new Set(lower).size !== lower.length) throw badRequest('Two answers are the same');
  return { question_text: text, options: kept, correct_option: keptCorrect };
}

/** Unbiased in-place Fisher-Yates shuffle using the crypto RNG. */
export function secureShuffle(list) {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) {
    const j = crypto.randomInt(i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

export const swapService = {
  isSwap(meta) {
    return meta?.mode === SWAP_MODE;
  },

  /** Player identity from a signed join token for this room (same rules as the game engine). */
  async _player(roomPin, playerToken) {
    const decoded = verifyAuthToken(playerToken);
    if (!decoded || decoded.type !== 'player' || decoded.roomPin !== roomPin || !decoded.playerId) {
      throw new Error('Unauthorized: invalid or missing player session token');
    }
    const registered = await redis.hexists(`room:${roomPin}:players`, decoded.playerId);
    if (!registered) throw new Error('Unauthorized: player has not joined this room');
    return decoded.playerId;
  },

  async _lobbyMeta(roomPin) {
    const meta = await redis.hgetall(`room:${roomPin}:meta`);
    if (!meta || !meta.host_id) {
      const err = new Error(`Room ${roomPin} does not exist or has expired`);
      err.statusCode = 404;
      throw err;
    }
    if (!this.isSwap(meta)) throw badRequest('This room is not a Question Swap room');
    if (meta.status !== 'lobby') throw conflict('The game has started, so questions are locked', 'SWAP_LOCKED');
    return meta;
  },

  /** The host may have started between our check and our write: then the change may not count, so say so. */
  async _stillLobby(roomPin) {
    const status = await redis.hget(`room:${roomPin}:meta`, 'status');
    if (status !== 'lobby') throw conflict('The game has started, so questions are locked', 'SWAP_LOCKED');
  },

  /** Public progress: how many questions are in and which players wrote one. Never the content. */
  async progress(roomPin) {
    let all = {};
    try { all = (await redis.hgetall(swapKey(roomPin))) || {}; } catch { /* none */ }
    const writers = Object.keys(all);
    return { count: writers.length, writers, min: SWAP_MIN_QUESTIONS };
  },

  /** The player's own question (for editing in the lobby), or null. */
  async mine(roomPin, playerId) {
    if (!playerId) return null;
    try {
      const raw = await redis.hget(swapKey(roomPin), playerId);
      return raw ? JSON.parse(raw) : null;
    } catch { return null; }
  },

  /** Save or replace the player's question while the room is in the lobby. */
  async submit(roomPin, { playerToken, questionText, options, correctOption }) {
    const playerId = await this._player(roomPin, playerToken);
    await this._lobbyMeta(roomPin);
    const q = validateSwapQuestion({ questionText, options, correctOption });
    await redis.hset(swapKey(roomPin), playerId, JSON.stringify(q));
    await redis.expire(swapKey(roomPin), TTL);
    await this._stillLobby(roomPin);
    return { playerId, question: q, progress: await this.progress(roomPin) };
  },

  /** Remove the player's question while the room is in the lobby. */
  async withdraw(roomPin, { playerToken }) {
    const playerId = await this._player(roomPin, playerToken);
    await this._lobbyMeta(roomPin);
    await redis.hdel(swapKey(roomPin), playerId);
    await this._stillLobby(roomPin);
    return { playerId, progress: await this.progress(roomPin) };
  },

  /** Throws 409 unless enough questions are in to start. */
  async assertReady(roomPin) {
    const { count } = await this.progress(roomPin);
    if (count < SWAP_MIN_QUESTIONS) {
      throw conflict(`Need at least ${SWAP_MIN_QUESTIONS} questions from players before starting (${count} so far)`, 'SWAP_TOO_FEW');
    }
  },

  /**
   * Shuffle every submitted question into the room's question list. Called by
   * startGame after the room is marked active, so no late write can slip in.
   */
  async compile(roomPin) {
    const all = (await redis.hgetall(swapKey(roomPin))) || {};
    const entries = Object.entries(all).map(([authorId, raw]) => {
      try { return { authorId, q: JSON.parse(raw) }; } catch { return null; }
    }).filter(Boolean);
    const questions = secureShuffle(entries).map(({ authorId, q }, i) => ({
      id: `swap_${i + 1}`,
      question_text: q.question_text,
      options: q.options,
      correct_option: q.correct_option,
      question_type: 'mcq',
      time_limit_seconds: SWAP_TIME_LIMIT_SECONDS,
      author_id: authorId, // server-only: never sent to clients
    }));
    await redis.set(`room:${roomPin}:questions`, JSON.stringify(questions));
    await redis.expire(`room:${roomPin}:questions`, TTL);
    return questions;
  },

  /** True when `playerId` wrote the raw (server-side) question. */
  isAuthor(rawQuestion, playerId) {
    return Boolean(playerId && rawQuestion?.author_id && rawQuestion.author_id === playerId);
  },

  /** Lobby info for a join response: progress for everyone, plus the caller's own question. */
  async lobbyState(roomPin, playerId) {
    return { ...(await this.progress(roomPin)), mine: await this.mine(roomPin, playerId) };
  },

  keys(roomPin) {
    return [swapKey(roomPin)];
  },
};
