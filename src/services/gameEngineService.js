import crypto from 'crypto';
import { redis } from '../config/redis.js';
import { supabase } from '../config/supabase.js';
import { quizService, normalizeTimeLimit } from './quizService.js';
import { signAuthToken, verifyAuthToken, hmacSeed } from '../utils/cryptoUtils.js';
import { decodeQuestionRow, stripAnswerKey, orderingPermutation, mapShownToOriginal, isAnswerCorrect, isAnswerShapeValid, describeCorrectAnswer } from '../shared/questionTypes.js';
import { reportService } from './reportService.js';
import { lobbyIdentityService } from './lobbyIdentityService.js'; // lobby-identity
import { swapService, SWAP_MODE } from './swapService.js'; // question-swap

// Resilient in-memory session registry for zero-downtime offline/test execution
export const inMemorySessions = new Map();

// Largest number of players one live room accepts (the host is not counted).
// Sized above the 300-student load test; set ROOM_MAX_PLAYERS to change it.
export const MAX_PLAYERS_PER_ROOM = (() => {
  const n = parseInt(process.env.ROOM_MAX_PLAYERS || '', 10);
  return Number.isFinite(n) && n > 0 ? n : 400;
})();

/**
 * Per-player join tokens (Module: Guest Identity Security)
 * Issued once at /game/join and required on every subsequent player action
 * (submitAnswer, violation reports). This is the single source of truth for
 * "who is this player" -- a client-supplied playerId is NEVER trusted for
 * authorization. The token is a cryptographically signed, unguessable secret
 * bound to (roomPin, playerId); knowing another player's playerId (visible
 * in the shared leaderboard) is not sufficient to act as them.
 */
function signPlayerToken(roomPin, playerId) {
  return signAuthToken({ type: 'player', roomPin, playerId });
}

function verifyPlayerToken(token, roomPin) {
  const decoded = verifyAuthToken(token);
  if (!decoded || decoded.type !== 'player' || decoded.roomPin !== roomPin || !decoded.playerId) {
    return null;
  }
  return decoded;
}

// Latency allowance on top of a question's time limit before the server
// rejects an answer as late.
const LATENCY_GRACE_MS = 3000;

export const gameEngineService = {
  /**
   * Round length in ms for question `index` of a room, from the cached
   * questions' time_limit_seconds (default 20s when unknown).
   */
  async _questionWindowMs(roomPin, index) {
    try {
      const qStr = await redis.get(`room:${roomPin}:questions`);
      if (qStr) {
        const q = JSON.parse(qStr)[index];
        if (q) return normalizeTimeLimit(q.time_limit_seconds) * 1000;
      }
    } catch { /* fall through to default */ }
    return normalizeTimeLimit(undefined) * 1000;
  },

  /**
   * Generates a unique 6-digit room PIN.
   */
  generateRoomPin() {
    return Math.floor(100000 + Math.random() * 900000).toString();
  },

  /**
   * Creates a new live game session in Redis (and initializes game_sessions in Supabase).
   */
  async createSession({ quizId, hostId, roomPin, mode }) {
    // question-swap: a blank room whose questions are written by the players.
    const isSwap = mode === SWAP_MODE;
    if (isSwap) quizId = undefined;
    // A host-chosen PIN must never overwrite (hijack) a live room, and a random PIN
    // must not collide with one: retry random PINs, reject taken custom PINs.
    let pin = roomPin;
    if (pin) {
      if (!/^\d{6}$/.test(String(pin))) throw new Error('Room PIN must be a 6-digit number');
      pin = String(pin);
      const existing = await redis.hgetall(`room:${pin}:meta`);
      if (existing && existing.host_id && existing.status !== 'completed' && existing.status !== 'ended') {
        throw new Error('Room PIN is already in use');
      }
    } else {
      for (let attempt = 0; attempt < 10; attempt++) {
        const candidate = this.generateRoomPin();
        if (!(await redis.exists(`room:${candidate}:meta`))) { pin = candidate; break; }
      }
      if (!pin) throw new Error('Could not allocate a free room PIN, please retry');
    }
    let dbSessionId = crypto.randomUUID();
    const isMock = quizId === 'q_demo1' || quizId === 'q_demo2' || quizId === 'q_001' || quizId === 'q_002' || quizId?.startsWith('q_ai_');

    // Attempt to persist the session in Supabase, but degrade to in-memory/Redis UUID
    // on failure or RLS restriction so gameplay and tests remain fully resilient.
    try {
      const { data: dbSession, error: dbErr } = await supabase
        .from('game_sessions')
        .insert([
          {
            quiz_id: isMock ? null : (quizId || null),
            host_id: hostId,
            room_pin: pin,
            status: 'active',
            start_time: new Date().toISOString(),
            ...(isSwap ? { settings: { mode: SWAP_MODE } } : {}), // question-swap
          },
        ])
        .select()
        .single();

      if (dbErr) {
        console.warn(`[Game Engine] DB session create error (${dbErr.message}), continuing with in-memory session UUID: ${dbSessionId}`);
      } else if (dbSession?.id) {
        dbSessionId = dbSession.id;
      }
    } catch (e) {
      console.warn(`[Game Engine] DB session insert exception (${e.message}), continuing with in-memory session UUID: ${dbSessionId}`);
    }

    // Register in in-memory session store (resolved AFTER the DB write above,
    // so it reflects the real dbSessionId rather than the stale placeholder)
    inMemorySessions.set(pin, {
      session_id: dbSessionId,
      quiz_id: quizId || '',
      host_id: hostId,
      status: 'lobby',
      current_question: '0',
      created_at: Date.now().toString(),
    });

    // Set up initial state in Redis
    const metaKey = `room:${pin}:meta`;
    await redis.hset(metaKey, {
      session_id: dbSessionId,
      quiz_id: quizId || '',
      host_id: hostId,
      status: 'lobby',
      current_question: '0',
      created_at: Date.now().toString(),
      ...(isSwap ? { mode: SWAP_MODE } : {}), // question-swap
    });

    // If quizId provided, fetch and cache questions immediately
    if (isMock) {
      const mockQuestions = [
          { id: 'mq_1', question_text: 'What is 2+2?', options: ['3', '4', '5', '6'], correct_option: 1 },
          { id: 'mq_2', question_text: 'Capital of France?', options: ['London', 'Berlin', 'Paris', 'Rome'], correct_option: 2 }
      ];
      await redis.set(`room:${pin}:questions`, JSON.stringify(mockQuestions));
      await redis.expire(`room:${pin}:questions`, 86400);
    } else if (quizId) {
      try {
        const quiz = await quizService.getQuizById(quizId);
        if (quiz && quiz.questions && quiz.questions.length > 0) {
          await redis.set(`room:${pin}:questions`, JSON.stringify(quiz.questions));
          await redis.expire(`room:${pin}:questions`, 86400);
        }
      } catch (e) {
        console.warn(`[Game Engine] Failed to cache questions for quiz ${quizId}:`, e.message);
      }
    }

    // Set 24 hour expiration across all room session keys as a safety fallback
    const sessionKeys = [
      metaKey,
      `room:${pin}:questions`,
      `room:${pin}:players`,
      `room:${pin}:scores`,
      `room:${pin}:streaks`,
      `room:${pin}:action_points`,
      `room:${pin}:account_players`,
      `room:${pin}:crowd_questions`,
      ...swapService.keys(pin), // question-swap
    ];
    for (const key of sessionKeys) {
      await redis.expire(key, 86400);
    }

    return {
      sessionId: dbSessionId,
      roomPin: pin,
      hostId,
      mode: isSwap ? SWAP_MODE : 'quiz',
    };
  },

  /**
   * Module 3: Crowd-Sourced Lobby Engine
   * Validates and pushes a crowd-sourced question into Redis list.
   */
  async submitCrowdQuestion(roomPin, { playerId, questionText, options, correctOption, difficultyTier }) {
    if (!questionText || !Array.isArray(options) || options.length < 2 || correctOption === undefined) {
      throw new Error('Invalid question payload format');
    }

    const questionObj = {
      submitted_by: playerId,
      question_text: questionText,
      options,
      correct_option: Number(correctOption),
      difficulty_tier: difficultyTier || 'medium',
      submitted_at: Date.now(),
    };

    const crowdKey = `room:${roomPin}:crowd_questions`;
    await redis.rpush(crowdKey, JSON.stringify(questionObj));
    await redis.expire(crowdKey, 86400);
    const totalCount = await redis.llen(crowdKey);

    return {
      roomPin,
      totalCrowdQuestions: totalCount,
      submittedQuestion: questionObj,
    };
  },

  /**
   * Module 3: Compile Crowd Quiz (Host Event)
   * Pulls all questions from Redis list, formats unified quiz, and optionally saves to DB.
   */
  async compileCrowdQuiz(roomPin, { hostId, title = 'Crowd-Sourced Live Quiz' }) {
    const crowdKey = `room:${roomPin}:crowd_questions`;
    const rawQuestions = await redis.lrange(crowdKey, 0, -1);

    if (!rawQuestions || rawQuestions.length === 0) {
      throw new Error('No crowd questions have been submitted yet');
    }

    const questions = rawQuestions.map((q) => JSON.parse(q));

    // Save as formal Quiz in Supabase
    const { data: quiz, error: quizErr } = await supabase
      .from('quizzes')
      .insert([
        {
          creator_id: hostId,
          title: `${title} (${roomPin})`,
          description: `Compiled crowd-sourced quiz with ${questions.length} questions`,
        },
      ])
      .select()
      .single();

    if (quizErr) {
      throw new Error(`Failed to persist compiled crowd quiz: ${quizErr.message}`);
    }

    const questionsPayload = questions.map((q) => ({
      quiz_id: quiz.id,
      question_text: q.question_text,
      options: q.options,
      correct_option: q.correct_option,
      difficulty_tier: q.difficulty_tier,
    }));

    const { data: createdQuestions, error: qErr } = await supabase
      .from('questions')
      .insert(questionsPayload)
      .select();

    if (qErr) {
      throw new Error(`Failed to insert compiled questions: ${qErr.message}`);
    }

    // Attach compiled quiz to room meta in Redis
    await redis.hset(`room:${roomPin}:meta`, 'quiz_id', quiz.id);

    // Cache the newly generated questions for the game
    await redis.set(`room:${roomPin}:questions`, JSON.stringify(createdQuestions));

    return {
      quizId: quiz.id,
      title: quiz.title,
      questions: createdQuestions,
    };
  },

  /**
   * Registers player into room lobby in Redis and issues a signed per-player
   * join token. playerId is NEVER accepted from the client -- it is either
   * resumed (via a previously issued token, or a known account->player
   * mapping for logged-in users) or freshly minted server-side, so a client
   * can never choose/guess/squat another player's identity.
   */
  async joinPlayer(roomPin, { username, userId, rejoinPlayerId, rejoinToken, nickname, avatar, probe }) {
    const metaKey = `room:${roomPin}:meta`;
    const exists = await redis.exists(metaKey);
    if (!exists) {
      throw new Error(`Room ${roomPin} does not exist or has expired`);
    }

    const meta = await redis.hgetall(metaKey);
    const isHost = userId === meta.host_id;

    // lobby-identity: validate the optional nickname/avatar up front (400 on bad input);
    // a probe (no registration) lets the client decide whether to show the identity step.
    const identityInput = lobbyIdentityService.validateInput({ nickname, avatar });
    if (probe && !isHost) return { probe: true, isHost: false, roomPin, gameState: { status: meta.status || 'lobby' } };

    const playersKey = `room:${roomPin}:players`;
    const accountPlayersKey = `room:${roomPin}:account_players`;

    let playerId = null;
    let playerToken = null;

    if (!isHost) {
      // 1. Resume an existing player session if a valid, still-registered
      //    join token is presented (browser refresh / reconnect).
      if (rejoinPlayerId && rejoinToken) {
        const decoded = verifyPlayerToken(rejoinToken, roomPin);
        if (decoded && decoded.playerId === rejoinPlayerId) {
          const stillRegistered = await redis.hexists(playersKey, rejoinPlayerId);
          if (stillRegistered) {
            playerId = rejoinPlayerId;
          }
        }
      }

      // 2. Resume via a known authenticated-account mapping (covers reconnects
      //    that lost client-side token storage but still hold their account session).
      if (!playerId && userId) {
        const mapped = await redis.hget(accountPlayersKey, userId);
        if (mapped) {
          const stillRegistered = await redis.hexists(playersKey, mapped);
          if (stillRegistered) {
            playerId = mapped;
          }
        }
      }

      // 3. Otherwise mint a brand-new, server-generated player identity,
      //    unless the room is already full (stops scripted lobby flooding).
      if (!playerId) {
        if ((await redis.hlen(playersKey)) >= MAX_PLAYERS_PER_ROOM) {
          const err = new Error(`This quiz room is full (${MAX_PLAYERS_PER_ROOM} players).`);
          err.code = 'ROOM_FULL';
          throw err;
        }
        playerId = crypto.randomUUID();
        await redis.hset(playersKey, playerId, username || `Player_${playerId.slice(0, 4)}`);
        await redis.hsetnx(`room:${roomPin}:scores`, playerId, 0);
        await redis.hsetnx(`room:${roomPin}:streaks`, playerId, 0);
        await redis.hsetnx(`room:${roomPin}:action_points`, playerId, 0);
        await redis.expire(playersKey, 86400);
        await redis.expire(`room:${roomPin}:scores`, 86400);
        await redis.expire(`room:${roomPin}:streaks`, 86400);
        await redis.expire(`room:${roomPin}:action_points`, 86400);
        if (userId) {
          await redis.hset(accountPlayersKey, userId, playerId);
          await redis.expire(accountPlayersKey, 86400);
        }
      } else if (username) {
        // Keep the display name fresh on rejoin.
        await redis.hset(playersKey, playerId, username);
      }

      playerToken = signPlayerToken(roomPin, playerId);

      // lobby-identity: store nickname/avatar/team (kept on rejoin unless a new one is sent)
      await lobbyIdentityService.upsertProfile(roomPin, playerId, { ...identityInput, identity: username });
    }

    // lobby-identity: public names only (never raw emails) + profiles/teams for the lobby UI
    const lobby = await lobbyIdentityService.snapshot(roomPin);
    const activePlayers = lobby.players;

    // Fetch cached questions (stripped of correct_option for clients)
    let questions = [];
    try {
      const qStr = await redis.get(`room:${roomPin}:questions`);
      if (qStr) {
        // stripAnswerKey removes correct_option / correct_options / accepted_answers; ordering options are
        // served already shuffled with a server-secret permutation.
        const salt = await this._permSalt(roomPin);
        questions = await Promise.all(JSON.parse(qStr).map(async (q, qi) => {
          // question-swap: a player's own question is hidden from them (they sit it out).
          if (!isHost && swapService.isAuthor(q, playerId)) {
            return { id: q.id, own: true, question_text: '', options: [], question_type: 'mcq', time_limit_seconds: normalizeTimeLimit(q.time_limit_seconds) };
          }
          const d = stripAnswerKey(decodeQuestionRow(q), { seed: await this._orderingSeed(roomPin, qi, salt) });
          return {
            id: d.id,
            question_text: d.question_text,
            options: d.options,
            difficulty_tier: d.difficulty_tier,
            image_url: d.image_url || null,
            question_type: d.question_type,
            time_limit_seconds: normalizeTimeLimit(q.time_limit_seconds),
          };
        }));
      }
    } catch (e) {}

    return {
      roomPin,
      playerId,
      playerToken,
      username: playerId ? (lobby.profiles[playerId]?.nickname || username) : username,
      players: activePlayers,
      profiles: lobby.profiles, // lobby-identity
      teamCount: lobby.teamCount, // lobby-identity
      gameState: {
        status: meta.status || 'lobby',
        currentQuestionIndex: parseInt(meta.current_question || '0', 10),
        hostId: meta.host_id,
        sessionId: meta.session_id || null,
        questions,
        // Server-computed time left on the live question, so a player who
        // (re)joins mid-round sees the real countdown, not a fresh one.
        remainingMs: await this._remainingMs(roomPin, meta),
        sound: meta.sound === '1',
        mode: meta.mode || 'quiz', // question-swap
        // question-swap: lobby progress (counts + who wrote, never content) and the caller's own draft
        ...(swapService.isSwap(meta) ? { swap: await swapService.lobbyState(roomPin, isHost ? null : playerId) } : {}),
      }
    };
  },

  async _remainingMs(roomPin, meta) {
    if (!meta || meta.status !== 'active') return null;
    const startedAt = parseInt(meta.question_started_at || '0', 10);
    if (!startedAt) return null;
    const idx = parseInt(meta.current_question || '0', 10);
    const windowMs = await this._questionWindowMs(roomPin, idx);
    return Math.max(0, windowMs - (Date.now() - startedAt));
  },

  /**
   * Host-only: toggle "Sound for everyone" (room setting, stored in meta so late joiners get it).
   */
  async setRoomSound(roomPin, hostId, enabled) {
    const metaKey = `room:${roomPin}:meta`;
    const meta = await redis.hgetall(metaKey);
    if (!meta || meta.host_id !== hostId) {
      throw new Error('Unauthorized or invalid room');
    }
    await redis.hset(metaKey, 'sound', enabled ? '1' : '0');
    return { sound: !!enabled };
  },

  /**
   * Host-only live stats for the current question: AGGREGATE per-option counts only
   * (never who picked what). Counts are bumped in processAnswerSubmission.
   */
  async getHostStats(roomPin, hostId) {
    const meta = await redis.hgetall(`room:${roomPin}:meta`);
    if (!meta || meta.host_id !== hostId) {
      throw new Error('Unauthorized or invalid room');
    }
    const questionIndex = parseInt(meta.current_question || '0', 10);
    const raw = await redis.hgetall(`room:${roomPin}:optcounts:${questionIndex}`) || {};
    let optionCount = 0;
    try {
      const qStr = await redis.get(`room:${roomPin}:questions`);
      if (qStr) optionCount = (JSON.parse(qStr)[questionIndex]?.options || []).length;
    } catch { /* unknown */ }
    if (!optionCount) optionCount = Math.max(0, ...Object.keys(raw).map((k) => parseInt(k, 10) + 1));
    const counts = Array.from({ length: optionCount },(_, i) => parseInt(raw[i] || '0', 10));
    const totalPlayers = await redis.hlen(`room:${roomPin}:players`);
    let answered = counts.reduce((a, b) => a + b, 0);
    try { answered = Math.max(answered, Number(await redis.scard(`room:${roomPin}:answered:${questionIndex}`)) || 0); } catch { /* keep option total */ }
    return { questionIndex, counts, answered, totalPlayers };
  },

  /**
   * Host Action: Start the game
   */
  async startGame(roomPin, hostId) {
    const metaKey = `room:${roomPin}:meta`;
    const meta = await redis.hgetall(metaKey);
    if (!meta || meta.host_id !== hostId) {
      throw new Error('Unauthorized or invalid room');
    }
    
    if (meta.status !== 'lobby') {
      throw new Error('Game already started');
    }

    const playersCount = await redis.hlen(`room:${roomPin}:players`);
    if (playersCount === 0) {
      throw new Error('Cannot start game with zero players in lobby');
    }

    const isSwap = swapService.isSwap(meta); // question-swap
    if (isSwap) await swapService.assertReady(roomPin);

    await redis.hset(metaKey, {
      status: 'active',
      current_question: '0',
      question_started_at: Date.now().toString(),
    });

    // question-swap: lock the lobby (status is active now) then shuffle every question in.
    if (isSwap) {
      const compiled = await swapService.compile(roomPin);
      if (compiled.length === 0) {
        await redis.hset(metaKey, { status: 'lobby' });
        const err = new Error('No questions were written');
        err.statusCode = 409;
        throw err;
      }
      // Restart the clock now that the questions are in place.
      await redis.hset(metaKey, 'question_started_at', Date.now().toString());
    }

    if (inMemorySessions.has(roomPin)) {
      inMemorySessions.set(roomPin, { ...inMemorySessions.get(roomPin), status: 'active', current_question: '0' });
    }

    const timeLimitSeconds = (await this._questionWindowMs(roomPin, 0)) / 1000;
    return { status: 'active', currentQuestionIndex: 0, timeLimitSeconds, resync: isSwap };
  },

  /**
   * Host Action: Move to next question
   */
  async nextQuestion(roomPin, hostId) {
    const metaKey = `room:${roomPin}:meta`;
    const meta = await redis.hgetall(metaKey);
    if (!meta || meta.host_id !== hostId) {
      throw new Error('Unauthorized or invalid room');
    }

    let currentIndex = parseInt(meta.current_question || '0', 10);

    // Bound the index: the host may not advance beyond the last question.
    let totalQuestions = null;
    try {
      const qStr = await redis.get(`room:${roomPin}:questions`);
      if (qStr) totalQuestions = JSON.parse(qStr).length;
    } catch { /* unknown question count: fall through */ }
    if (totalQuestions !== null && currentIndex + 1 >= totalQuestions) {
      const err = new Error('Already on the last question: end the game instead');
      err.statusCode = 409;
      err.code = 'LAST_QUESTION';
      throw err;
    }
    currentIndex++;

    await redis.hset(metaKey, {
      status: 'active',
      current_question: currentIndex.toString(),
      question_started_at: Date.now().toString(),
    });

    // Clear the answers set for the next question to allow new submissions
    await redis.del(`room:${roomPin}:answered:${currentIndex}`, `room:${roomPin}:optcounts:${currentIndex}`);

    const timeLimitSeconds = (await this._questionWindowMs(roomPin, currentIndex)) / 1000;
    return { status: 'active', currentQuestionIndex: currentIndex, timeLimitSeconds };
  },
  /**
   * Anti-Cheat Engine: Records player violation breach in Redis.
   * Identity is derived exclusively from the signed player join token.
   */
  async recordViolation(roomPin, { playerToken, breachType, timestamp }) {
    const decoded = verifyPlayerToken(playerToken, roomPin);
    if (!decoded) {
      throw new Error('Unauthorized: invalid or missing player session token');
    }
    const playerId = decoded.playerId;
    const isRegisteredPlayer = await redis.hexists(`room:${roomPin}:players`, playerId);
    if (!isRegisteredPlayer) {
      throw new Error('Unauthorized: player has not joined this room');
    }

    if (!breachType) {
      throw new Error('breachType is required to record a violation');
    }

    const breachObj = {
      breach_type: breachType,
      timestamp: timestamp || Date.now(),
    };

    const violationsKey = `room:${roomPin}:violations:${playerId}`;
    await redis.rpush(violationsKey, JSON.stringify(breachObj));
    const totalViolations = await redis.llen(violationsKey);

    return {
      roomPin,
      playerId,
      breachType: breachObj.breach_type,
      timestamp: breachObj.timestamp,
      totalViolations,
    };
  },

  /**
   * Module 4: Live Game State & Adaptive Engine (Answer Processing)
   * All score calculation, streaks, and AP points handled strictly in Redis.
   */
  /** Correct option index for a question, or null. Only call after the player has answered. */
  async _getCorrectOption(roomPin, qIndex) {
    try {
      const qStr = await redis.get(`room:${roomPin}:questions`);
      const q = qStr ? JSON.parse(qStr)[qIndex] : null;
      return q ? Number(q.correct_option) : null;
    } catch { return null; }
  },

  /** Server-secret seed for this room's ordering shuffle of question `qIndex` (salted per room so a reused PIN reshuffles). */
  async _orderingSeed(roomPin, qIndex, knownSalt) {
    return hmacSeed('ordering', roomPin, knownSalt || await this._permSalt(roomPin), qIndex);
  },

  async _permSalt(roomPin) {
    const metaKey = `room:${roomPin}:meta`;
    const existing = await redis.hget(metaKey, 'perm_salt');
    if (existing) return existing;
    // hsetnx keeps concurrent callers on one salt.
    await redis.hsetnx(metaKey, 'perm_salt', crypto.randomBytes(12).toString('hex'));
    return redis.hget(metaKey, 'perm_salt');
  },

  /** Full reveal payload for a question (call only after the player has answered). */
  async _getReveal(roomPin, qIndex) {
    try {
      const qStr = await redis.get(`room:${roomPin}:questions`);
      const raw = qStr ? JSON.parse(qStr)[qIndex] : null;
      if (!raw) return { correctOption: null, correctOptions: null, correctAnswerText: null };
      const q = decodeQuestionRow(raw);
      const isIndexType = q.question_type !== 'type_answer' && q.question_type !== 'ordering';
      return {
        correctOption: Number(q.correct_option),
        correctOptions: isIndexType && Array.isArray(q.correct_options) ? q.correct_options : null,
        correctAnswerText: describeCorrectAnswer(q),
      };
    } catch { return { correctOption: null, correctOptions: null, correctAnswerText: null }; }
  },

  async processAnswerSubmission(roomPin, { playerToken, questionIndex, selectedOption, answer, responseTimeMs }) {
    // 0. Identity comes ONLY from the signed player join token -- never from
    // a client-supplied playerId. This is what makes impersonation via a
    // known/guessed playerId (e.g. from the shared leaderboard) impossible:
    // an attacker would also need the unguessable secret token.
    const decoded = verifyPlayerToken(playerToken, roomPin);
    if (!decoded) {
      throw new Error('Unauthorized: invalid or missing player session token');
    }
    const playerId = decoded.playerId;

    const meta = await redis.hgetall(`room:${roomPin}:meta`);
    if (!meta || Object.keys(meta).length === 0) {
      throw new Error('Room does not exist or has expired');
    }
    // Reject submissions from players who never joined this room, or whose
    // registration was cleared by teardown (a token from an ended session
    // stops working the moment the room's player hash is deleted).
    const isRegisteredPlayer = await redis.hexists(`room:${roomPin}:players`, playerId);
    if (!isRegisteredPlayer) {
      throw new Error('Unauthorized: player has not joined this room');
    }

    // Only a live round accepts answers: lobby submissions would otherwise reveal
    // question 1's answer before the game starts.
    if (meta.status !== 'active') {
      throw new Error('Answer rejected: game is not active');
    }

    // Reject answers for a question that isn't the room's current active question
    // (prevents pre-submitting/backdating answers for questions outside the live round).
    const activeIndex = parseInt(meta.current_question || '0', 10);
    const qIndex = parseInt(questionIndex, 10);
    if (!Number.isInteger(qIndex) || qIndex !== activeIndex) {
      throw new Error('Answer rejected: question is not currently active');
    }

    // Time-up: the server owns the clock. Anything later than the question window
    // (+ grace for network latency) is rejected, and the claimed response time can
    // never be lower than what the server itself observed.
    const QUESTION_WINDOW_MS = await this._questionWindowMs(roomPin, qIndex);
    const startedAt = parseInt(meta.question_started_at || '0', 10);
    const serverElapsedMs = startedAt > 0 ? Math.max(0, Date.now() - startedAt) : null;
    if (serverElapsedMs !== null && serverElapsedMs > QUESTION_WINDOW_MS + LATENCY_GRACE_MS) {
      throw new Error('Answer rejected: time is up for this question');
    }

    // question-swap: the author of a question may not answer it.
    if (meta.mode === SWAP_MODE) {
      try {
        const raw = JSON.parse((await redis.get(`room:${roomPin}:questions`)) || '[]')[qIndex];
        if (swapService.isAuthor(raw, playerId)) throw new Error('Answer rejected: you wrote this question');
      } catch (e) {
        if (e.message?.startsWith('Answer rejected')) throw e;
      }
    }

    // 1. Prevent duplicate submissions per question using an atomic Redis SET operation (E4: Idempotent)
    const answeredKey = `room:${roomPin}:answered:${questionIndex}`;
    const addedCount = await redis.sadd(answeredKey, playerId);
    if (addedCount === 0) {
      const currentStreak = parseInt((await redis.hget(`room:${roomPin}:streaks`, playerId)) || '0', 10);
      const currentScore = parseInt((await redis.hget(`room:${roomPin}:scores`, playerId)) || '0', 10);
      const currentAP = parseInt((await redis.hget(`room:${roomPin}:action_points`, playerId)) || '0', 10);
      return {
        playerId,
        isCorrect: false,
        pointsAwarded: 0,
        newTotalScore: currentScore,
        currentStreak,
        isStreakActive: currentStreak >= 3,
        apAwarded: 0,
        newTotalAP: currentAP,
        ignored: true,
        duplicate: true,
        correctOption: await this._getCorrectOption(roomPin, qIndex),
        ...(await this._getReveal(roomPin, qIndex)),
      };
    }

    // 2. Server-side validation of correct answer
    let isCorrect = false;
    let actualCorrectOption = null;
    let revealCorrectOptions = null;
    let correctAnswerText = null;
    let loggedAnswer = null; // original-index answer, only if well-formed (for reports)
    try {
      const qStr = await redis.get(`room:${roomPin}:questions`);
      if (qStr) {
        const questions = JSON.parse(qStr);
        const raw = questions[parseInt(questionIndex, 10)];
        if (raw) {
          const q = decodeQuestionRow(raw);
          actualCorrectOption = Number(q.correct_option);
          revealCorrectOptions = q.question_type !== 'type_answer' && q.question_type !== 'ordering' && Array.isArray(q.correct_options) ? q.correct_options : null;
          correctAnswerText = describeCorrectAnswer(q);
          // `answer` (any shape) wins; legacy clients send selectedOption. -1 / null means "no answer" (timeout).
          let submitted = answer !== undefined ? answer : selectedOption;
          if (q.question_type === 'ordering' && Array.isArray(submitted)) {
            // Players answer with indexes into the shuffled options they were shown.
            const perm = orderingPermutation(await this._orderingSeed(roomPin, qIndex), q.options.length);
            submitted = mapShownToOriginal(perm, submitted) ?? [-1];
          }
          const hasAnswer = submitted !== null && submitted !== undefined && submitted !== -1 && submitted !== '';
          const shapeOk = hasAnswer && isAnswerShapeValid(q, submitted);
          if (shapeOk) loggedAnswer = submitted;
          isCorrect = shapeOk && isAnswerCorrect(q, submitted);
        }
      }
    } catch (e) {
      console.warn(`[Game Engine] Failed to validate answer server-side:`, e.message);
    }

    // Aggregate per-option count for the host's projector view (no player identity stored).
    const rawChoice = answer !== undefined ? answer : selectedOption;
    const choice = Array.isArray(rawChoice) ? (rawChoice.length === 1 ? rawChoice[0] : null) : rawChoice;
    if (typeof choice !== 'string' && choice !== null && choice !== undefined && Number.isInteger(Number(choice)) && Number(choice) >= 0 && Number(choice) < 10) {
      try { await redis.hincrby(`room:${roomPin}:optcounts:${qIndex}`, String(Number(choice)), 1); } catch { /* best effort */ }
    }

    // Server-clamped response time: never trust the client's raw value, which can
    // otherwise be set to 0/negative to farm an unbounded speed-bonus multiplier.
    const rawRt = Number(responseTimeMs);
    let safeResponseTimeMs = Number.isFinite(rawRt) ? Math.min(Math.max(rawRt, 0), QUESTION_WINDOW_MS) : QUESTION_WINDOW_MS;
    if (serverElapsedMs !== null) {
      // Client may report slightly less than server-observed (latency), never much less.
      safeResponseTimeMs = Math.min(QUESTION_WINDOW_MS, Math.max(safeResponseTimeMs, serverElapsedMs - LATENCY_GRACE_MS));
    }

    const streaksKey = `room:${roomPin}:streaks`;
    const scoresKey = `room:${roomPin}:scores`;
    const apKey = `room:${roomPin}:action_points`;

    let currentStreak = parseInt((await redis.hget(streaksKey, playerId)) || '0', 10);
    let currentScore = parseInt((await redis.hget(scoresKey, playerId)) || '0', 10);
    let currentAP = parseInt((await redis.hget(apKey, playerId)) || '0', 10);

    let isStreakActive = false;
    let pointsAwarded = 0;
    let apAwarded = 0;

    if (isCorrect) {
      currentStreak += 1;
      await redis.hset(streaksKey, playerId, currentStreak);

      // Multiplier Rule: If streak >= 3, apply 1.5x score multiplier for next question
      const scoreMultiplier = currentStreak >= 3 ? 1.5 : 1.0;
      if (currentStreak >= 3) {
        isStreakActive = true;
      }

      // Base points: 500 + up to 1000 speed bonus, scaled to this question's time limit
      const speedBonus = (1000 * Math.max(0, QUESTION_WINDOW_MS - safeResponseTimeMs)) / QUESTION_WINDOW_MS;
      const basePoints = Math.round(500 + speedBonus);
      pointsAwarded = Math.round(basePoints * scoreMultiplier);

      currentScore += pointsAwarded;
      await redis.hset(scoresKey, playerId, currentScore);

      // Meta-game Currency (Action Points - AP)
      // Award 50 AP per correct answer + 25 bonus AP if on streak
      apAwarded = currentStreak >= 3 ? 75 : 50;
      currentAP += apAwarded;
      await redis.hset(apKey, playerId, currentAP);
    } else {
      // Reset streak on wrong answer
      currentStreak = 0;
      await redis.hset(streaksKey, playerId, 0);
    }

    // [reports] log this scored answer for session reports / practice review (never throws)
    await reportService.recordAnswer(roomPin, { playerId, questionIndex: qIndex, answer: loggedAnswer, isCorrect, responseTimeMs: safeResponseTimeMs, points: pointsAwarded });
    // [/reports]

    // Record response time and timestamp for deterministic leaderboard tie-breaking (E5)
    await redis.hincrby(`room:${roomPin}:response_times`, playerId, safeResponseTimeMs);
    await redis.hset(`room:${roomPin}:last_answer_at`, playerId, Date.now());

    return {
      playerId,
      isCorrect,
      selectedOption,
      correctOption: actualCorrectOption,
      correctOptions: revealCorrectOptions,
      correctAnswerText,
      pointsAwarded,
      newTotalScore: currentScore,
      currentStreak,
      isStreakActive,
      apAwarded,
      newTotalAP: currentAP,
    };
  },

  /**
   * Fetches real-time cached leaderboard from Redis (including Anti-Cheat stats).
   */
  async getLeaderboard(roomPin, { internal = false } = {}) {
    const scoresHash = await redis.hgetall(`room:${roomPin}:scores`);
    const playersHash = await redis.hgetall(`room:${roomPin}:players`);
    const apHash = await redis.hgetall(`room:${roomPin}:action_points`);
    const streakHash = await redis.hgetall(`room:${roomPin}:streaks`);
    const responseTimesHash = await redis.hgetall(`room:${roomPin}:response_times`);
    const lastAnswerHash = await redis.hgetall(`room:${roomPin}:last_answer_at`);

    const playerIds = Object.keys(scoresHash);
    const leaderboard = [];

    for (const pid of playerIds) {
      const violationsKey = `room:${roomPin}:violations:${pid}`;
      const rawViolations = await redis.lrange(violationsKey, 0, -1);
      const violationLogs = rawViolations.map((v) => JSON.parse(v));

      leaderboard.push({
        playerId: pid,
        username: playersHash[pid] || pid,
        score: parseInt(scoresHash[pid] || '0', 10),
        actionPoints: parseInt(apHash[pid] || '0', 10),
        streak: parseInt(streakHash[pid] || '0', 10),
        totalResponseTimeMs: parseInt(responseTimesHash[pid] || '0', 10),
        lastAnswerAt: parseInt(lastAnswerHash[pid] || '0', 10),
        violationsCount: violationLogs.length,
        hasViolation: violationLogs.length > 0,
        violationLogs,
      });
    }

    // Sort descending by score, with deterministic tie-breaking (E5)
    leaderboard.sort((a, b) => {
      if (b.score !== a.score) {
        return b.score - a.score;
      }
      // Secondary tie-breaker: faster total response time wins (lower ms is better)
      if (a.totalResponseTimeMs !== b.totalResponseTimeMs) {
        return a.totalResponseTimeMs - b.totalResponseTimeMs;
      }
      // Tertiary tie-breaker: earlier answer timestamp wins
      if (a.lastAnswerAt !== b.lastAnswerAt) {
        return a.lastAnswerAt - b.lastAnswerAt;
      }
      // Deterministic final fallback: alphabetical by username / playerId
      return (a.username || a.playerId).localeCompare(b.username || b.playerId);
    });
    // lobby-identity: attach nickname/avatar/team. Public rows show the nickname as
    // `username` (never the raw email); `internal` keeps the identity for DB flushes.
    const { rows } = await lobbyIdentityService.decorate(roomPin, leaderboard);
    return internal ? rows : rows.map((r) => ({ ...r, username: r.nickname }));
  },

  /** lobby-identity: may this caller read the room's leaderboard? (room player token or room host token) */
  async canViewRoom(roomPin, { playerToken, hostToken }) {
    if (playerToken && verifyPlayerToken(playerToken, roomPin)) return true;
    const decoded = hostToken ? verifyAuthToken(hostToken) : null;
    if (!decoded?.userId) return false;
    const meta = await redis.hgetall(`room:${roomPin}:meta`);
    return Boolean(meta && meta.host_id === decoded.userId);
  },

  /** lobby-identity: team leaderboard (average score per team) for a leaderboard array. */
  async getTeamBoard(roomPin, leaderboard) {
    const count = await lobbyIdentityService.getTeamCount(roomPin);
    return count ? lobbyIdentityService.teamBoard(leaderboard, count) : [];
  },

  /**
   * Module 4: Session Teardown
   * Flushes final cached leaderboard & player stats (including violation_logs) from Redis into Supabase.
   */
  async teardownSession(roomPin, hostId, { system = false } = {}) {
    const metaKey = `room:${roomPin}:meta`;
    const meta = await redis.hgetall(metaKey);

    if (!meta || !meta.session_id) {
      throw new Error(`Active session meta not found for room PIN ${roomPin}`);
    }

    // `system` is only passed by the server's idle-session sweep, never from a request body.
    if (!system && (!hostId || meta.host_id !== hostId)) {
      throw new Error('Unauthorized: only the room host can end this session');
    }

    const sessionId = meta.session_id;
    const leaderboard = await this.getLeaderboard(roomPin, { internal: true });
    const teamBoard = await this.getTeamBoard(roomPin, leaderboard); // lobby-identity
    const reportCtx = await reportService.collectForTeardown(roomPin); // [reports]

    // 1. Update Game Session Status in Supabase
    await supabase
      .from('game_sessions')
      .update({
        status: 'completed',
        end_time: new Date().toISOString(),
      })
      .eq('id', sessionId);

    // 2. Prepare Bulk Session Results for Supabase (including violation_logs)
    if (leaderboard.length > 0) {
      const resultsPayload = [];
      // Signed-in players are bound to their verified account (userId -> playerId map set at join),
      // so a client-chosen username can never redirect results/XP to another account.
      const verifiedUserByPlayer = {};
      try {
        const acct = await redis.hgetall(`room:${roomPin}:account_players`);
        for (const [uid, pid] of Object.entries(acct || {})) verifiedUserByPlayer[pid] = uid;
      } catch { /* fall back to ensureUser */ }

      for (const p of leaderboard) {
        // Ensure lightweight user profile exists for player
        const userProfile = verifiedUserByPlayer[p.playerId]
          ? { id: verifiedUserByPlayer[p.playerId] }
          : await quizService.ensureUser(p.username);

        resultsPayload.push({
          session_id: sessionId,
          player_id: userProfile.id,
          final_score: p.score,
          action_points_earned: p.actionPoints,
          violation_logs: p.violationLogs || [],
          correct_count: reportCtx.correctByPlayer[p.playerId] || 0, // [reports]
          nickname: p.nickname, avatar: p.avatar, team: p.team, // lobby-identity (needs migration)
        });
        reportCtx.userIds[p.playerId] = userProfile.id; // [reports]
      }

      let { error: bulkErr } = await reportService.upsertResults(resultsPayload); // [reports] retries without correct_count if unmigrated

      // lobby-identity: migration pending (undefined column) -> retry without the new columns
      if (bulkErr && ['42703', 'PGRST204'].includes(bulkErr.code)) {
        const legacy = resultsPayload.map(({ nickname, avatar, team, ...rest }) => rest);
        ({ error: bulkErr } = await supabase.from('session_results').upsert(legacy, { onConflict: 'session_id, player_id' }));
      }

      if (bulkErr) {
        console.error(`[Game Engine] Bulk teardown insert error: ${bulkErr.message}`);
      }
    }

    await reportService.flush(roomPin, reportCtx, { sessionId, meta, leaderboard }); // [reports]

    // 3. Clean up Redis Keys
    const keysToDelete = [
      `room:${roomPin}:meta`,
      `room:${roomPin}:players`,
      `room:${roomPin}:scores`,
      `room:${roomPin}:streaks`,
      `room:${roomPin}:action_points`,
      `room:${roomPin}:crowd_questions`,
      `room:${roomPin}:questions`, // Clean up cached questions
      `room:${roomPin}:violations`, // Clean up anti-cheat violations list
      `room:${roomPin}:response_times`, // Clean up response times
      `room:${roomPin}:last_answer_at`, // Clean up last answer timestamps
      `room:${roomPin}:account_players`,
      ...swapService.keys(roomPin), // question-swap
    ];
    
    // Clean up all question-answer sets (assuming max 50 questions as an arbitrary limit for cleanup)
    for (let i = 0; i < 50; i++) {
      keysToDelete.push(`room:${roomPin}:answered:${i}`, `room:${roomPin}:optcounts:${i}`);
    }

    for (const p of leaderboard) {
      keysToDelete.push(`room:${roomPin}:violations:${p.playerId}`);
    }

    await redis.del(...keysToDelete);
    await lobbyIdentityService.clear(roomPin); // lobby-identity

    // Keep the in-memory session registry (used as the last-resort PIN lookup
    // fallback for mock/demo quizzes that never get a real DB row) in sync with
    // teardown, otherwise validate-pin can report a torn-down room as still
    // "lobby" forever -- a Redis/in-memory state disagreement visible to users.
    if (inMemorySessions.has(roomPin)) {
      const memSession = inMemorySessions.get(roomPin);
      inMemorySessions.set(roomPin, { ...memSession, status: 'completed' });
    }

    console.log(`[Game Engine] Session ${sessionId} (PIN ${roomPin}) successfully tore down & flushed violation_logs to DB`);

    return {
      sessionId,
      roomPin,
      finalLeaderboard: leaderboard.map((r) => ({ ...r, username: r.nickname })), // lobby-identity: no raw emails
      teamBoard,
    };
  }
};
