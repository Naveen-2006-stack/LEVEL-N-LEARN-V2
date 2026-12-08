import { gameEngineService } from '../services/gameEngineService.js';
import { broadcastPublicKey } from '../utils/broadcastSigning.js';
import { verifyAuthToken } from '../utils/cryptoUtils.js';
import { lobbyIdentityService } from '../services/lobbyIdentityService.js'; // lobby-identity
import { swapService } from '../services/swapService.js'; // question-swap

import { broadcastToRoom } from '../utils/roomBroadcast.js';
import { sessionExpiryService, IDLE_END_MESSAGE } from '../services/sessionExpiryService.js';

// Ends a room that has been idle for over an hour instead of letting it resume.
// Real actions also record activity; passive reads pass { touch: false }.
async function rejectIfIdle(roomPin, reply, opts) {
  let state = 'ok';
  try { state = await sessionExpiryService.checkAndTouch(roomPin, opts); } catch { /* never block play on this */ }
  if (state !== 'expired') return false;
  reply.code(410).send({ success: false, code: 'QUIZ_ENDED', error: IDLE_END_MESSAGE });
  return true;
}

export const gameController = {
  joinRoom: async (request, reply) => {
    try {
      const { roomPin, username, userId, token, rejoinPlayerId, rejoinToken, nickname, avatar, probe } = request.body || {};

      // 1. Validate roomPin: must be present, non-empty string without whitespace-only (E1)
      if (!roomPin || typeof roomPin !== 'string' || !roomPin.trim()) {
        return reply.code(400).send({ error: 'Room PIN is required and cannot be empty' });
      }
      const trimmedPin = roomPin.trim();

      // 2. Validate token if token or userId is provided (E6)
      if (token || userId) {
        const decoded = verifyAuthToken(token);
        if (!decoded || (userId && decoded.userId !== userId)) {
          return reply.code(401).send({ error: 'Unauthorized: Invalid or missing token' });
        }
      }

      // playerId is NEVER accepted from the client -- gameEngineService.joinPlayer
      // resumes it from rejoinToken/account mapping or mints a fresh one.
      if (await rejectIfIdle(trimmedPin, reply)) return reply;
      const result = await gameEngineService.joinPlayer(trimmedPin, { username, userId, rejoinPlayerId, rejoinToken, nickname, avatar, probe });

      // lobby-identity: probe tells the client to show the nickname/avatar step first
      if (result.probe) return reply.send({ success: true, data: { needsIdentity: true, isHost: false } });

      // Broadcast to all players in room (never includes the secret playerToken)
      await broadcastToRoom(trimmedPin, 'player_joined', {
        playerId: result.playerId,
        username: result.username,
        totalPlayers: Object.keys(result.players).length,
        activePlayers: result.players,
        profiles: result.profiles, // lobby-identity
        teamCount: result.teamCount,
      });

      // Return full current game state + the player's private join token
      // back to the joining player only (never broadcast).
      return reply.send({
        success: true,
        data: {
          roomPin: result.roomPin,
          playerId: result.playerId,
          playerToken: result.playerToken,
          username: result.username,
          activePlayers: result.players,
          profiles: result.profiles, // lobby-identity
          teamCount: result.teamCount,
          gameState: result.gameState,
          // Room messages are signed; the browser drops anything that fails this key
          // or was sent before it joined (replays).
          broadcastKey: broadcastPublicKey(),
          serverTime: Date.now(),
        }
      });
    } catch (err) {
      if (err.statusCode === 400) return reply.code(400).send({ error: err.message }); // lobby-identity
      if (err.code === 'ROOM_FULL') return reply.code(409).send({ error: err.message, code: 'ROOM_FULL' });
      if (err.message?.includes('does not exist') || err.message?.includes('expired')) {
        return reply.code(404).send({ error: err.message });
      }
      return reply.code(500).send({ error: `Failed to join room: ${err.message}` });
    }
  },

  hostAction: async (request, reply) => {
    try {
      const { roomPin, actionType, token, teamCount, playerId: targetPlayerId, team } = request.body || {};

      // Validate roomPin
      if (!roomPin || typeof roomPin !== 'string' || !roomPin.trim()) {
        return reply.code(400).send({ error: 'Room PIN is required and cannot be empty' });
      }
      const trimmedPin = roomPin.trim();

      // SECURE AUTHORIZATION CHECK (E6, N5): derived from a verified session token
      const decoded = verifyAuthToken(token);
      if (!decoded || !decoded.userId) {
        return reply.code(401).send({ error: 'Unauthorized: Invalid or missing host session token' });
      }
      const hostId = decoded.userId;
      if (await rejectIfIdle(trimmedPin, reply)) return reply;

      if (actionType === 'start_game') {
        const result = await gameEngineService.startGame(trimmedPin, hostId);
        await broadcastToRoom(trimmedPin, 'game_started', {
          status: result.status,
          currentQuestionIndex: result.currentQuestionIndex,
          timeLimitSeconds: result.timeLimitSeconds,
          // question-swap: questions were just compiled, so clients re-sync to fetch their own (personalised) list
          resync: result.resync === true,
          message: 'Game started by host'
        });
        return reply.send({ success: true });
      } else if (actionType === 'next_question') {
        const result = await gameEngineService.nextQuestion(trimmedPin, hostId);
        await broadcastToRoom(trimmedPin, 'question_active', {
          status: result.status,
          currentQuestionIndex: result.currentQuestionIndex,
          timeLimitSeconds: result.timeLimitSeconds,
          message: 'Next question is active'
        });
        return reply.send({ success: true });
      } else if (actionType === 'set_teams' || actionType === 'move_player') { // lobby-identity
        const snap = actionType === 'set_teams'
          ? await lobbyIdentityService.hostSetTeams(trimmedPin, hostId, Number(teamCount))
          : await lobbyIdentityService.hostMovePlayer(trimmedPin, hostId, targetPlayerId, team);
        await broadcastToRoom(trimmedPin, 'lobby_update', snap);
        const lb = await gameEngineService.getLeaderboard(trimmedPin);
        await broadcastToRoom(trimmedPin, 'leaderboard_update', { leaderboard: lb, teamBoard: await gameEngineService.getTeamBoard(trimmedPin, lb) });
        return reply.send({ success: true, data: snap });
      } else if (actionType === 'set_sound') {
        const result = await gameEngineService.setRoomSound(trimmedPin, hostId, request.body?.value === true);
        await broadcastToRoom(trimmedPin, 'room_settings', { sound: result.sound });
        return reply.send({ success: true, sound: result.sound });
      } else {
        return reply.code(400).send({ error: 'Unknown host action type' });
      }
    } catch (err) {
      if (err.statusCode === 409) return reply.code(409).send({ success: false, error: err.message, code: err.code || 'CONFLICT' });
      if (err.statusCode === 400 || err.statusCode === 404) return reply.code(err.statusCode).send({ success: false, error: err.message }); // lobby-identity
      const isAuthErr = err.message?.includes('Unauthorized') || err.message?.includes('invalid room');
      return reply.code(isAuthErr ? 403 : 500).send({ error: `Host action failed: ${err.message}` });
    }
  },

  // lobby-identity: current leaderboard + team board for a player (playerToken) or the host (token).
  getLeaderboard: async (request, reply) => {
    try {
      const { roomPin, playerToken, token } = request.query || {};
      const pin = typeof roomPin === 'string' ? roomPin.trim() : '';
      if (!pin) return reply.code(400).send({ error: 'Room PIN is required' });
      const ok = await gameEngineService.canViewRoom(pin, { playerToken, hostToken: token });
      if (!ok) return reply.code(401).send({ error: 'Unauthorized' });
      if (await rejectIfIdle(pin, reply, { touch: false })) return reply;
      const leaderboard = await gameEngineService.getLeaderboard(pin);
      return reply.send({ success: true, data: { leaderboard, teamBoard: await gameEngineService.getTeamBoard(pin, leaderboard) } });
    } catch (err) {
      return reply.code(500).send({ error: `Failed to load leaderboard: ${err.message}` });
    }
  },

  // Host-only aggregate answer counts for the current question (projector view).
  hostStats: async (request, reply) => {
    try {
      const { roomPin, token } = request.body || {};
      if (!roomPin || typeof roomPin !== 'string' || !roomPin.trim()) {
        return reply.code(400).send({ error: 'Room PIN is required and cannot be empty' });
      }
      const decoded = verifyAuthToken(token);
      if (!decoded || !decoded.userId) {
        return reply.code(401).send({ error: 'Unauthorized: Invalid or missing host session token' });
      }
      if (await rejectIfIdle(roomPin.trim(), reply, { touch: false })) return reply;
      const stats = await gameEngineService.getHostStats(roomPin.trim(), decoded.userId);
      return reply.send({ success: true, data: stats });
    } catch (err) {
      const isAuthErr = err.message?.includes('Unauthorized') || err.message?.includes('invalid room');
      return reply.code(isAuthErr ? 403 : 500).send({ error: `Failed to load stats: ${err.message}` });
    }
  },

  violationDetected: async (request, reply) => {
    try {
      const { roomPin, playerToken, breachType, timestamp } = request.body || {};

      if (!playerToken || !breachType) {
        return reply.code(400).send({ error: 'Missing playerToken or breachType' });
      }

      if (typeof roomPin === 'string' && await rejectIfIdle(roomPin.trim(), reply, { touch: false })) return reply;

      // 1. Record violation in Redis array (identity derived from the token)
      const result = await gameEngineService.recordViolation(roomPin, {
        playerToken,
        breachType,
        timestamp: timestamp || Date.now(),
      });

      // 2. Emit host_violation_alert to Room Host & all clients.
      // Label comes from the server-side lobby profile, never the client body (which held the email).
      let label = 'A player';
      try {
        const profiles = await lobbyIdentityService.getPublicProfiles(roomPin);
        label = profiles[result.playerId]?.nickname || label;
      } catch { /* keep generic label */ }
      await broadcastToRoom(roomPin, 'host_violation_alert', {
        playerId: result.playerId,
        username: label,
        breachType: result.breachType,
        timestamp: result.timestamp,
        totalViolations: result.totalViolations,
        alertMessage: `🚨 ANTI-CHEAT ALERT: ${label} triggered ${result.breachType} breach!`,
      });

      // 3. Broadcast updated leaderboard with red warning badges
      const leaderboard = await gameEngineService.getLeaderboard(roomPin);
      await broadcastToRoom(roomPin, 'leaderboard_update', { leaderboard, teamBoard: await gameEngineService.getTeamBoard(roomPin, leaderboard) });

      return reply.send({
        success: true,
        recorded: true,
        breachType: result.breachType,
        totalViolations: result.totalViolations,
      });
    } catch (err) {
      return reply.code(err.message?.includes('Unauthorized') ? 401 : 500).send({ error: `Failed to process violation: ${err.message}` });
    }
  },

  submitAnswer: async (request, reply) => {
    try {
      const { roomPin, playerToken, questionIndex, selectedOption, answer, responseTimeMs } = request.body || {};

      if (!roomPin || typeof roomPin !== 'string' || !roomPin.trim()) {
        return reply.code(400).send({ error: 'Room PIN is required and cannot be empty' });
      }
      const trimmedPin = roomPin.trim();

      if (!playerToken) {
        return reply.code(401).send({ error: 'Unauthorized: Missing playerToken' });
      }

      if (await rejectIfIdle(trimmedPin, reply)) return reply;

      const result = await gameEngineService.processAnswerSubmission(trimmedPin, {
        playerToken,
        questionIndex,
        selectedOption,
        answer,
        responseTimeMs,
      });

      // Broadcast updated live leaderboard to room
      const leaderboard = await gameEngineService.getLeaderboard(trimmedPin);
      await broadcastToRoom(trimmedPin, 'leaderboard_update', { leaderboard, teamBoard: await gameEngineService.getTeamBoard(trimmedPin, leaderboard) });
      // Per-player result event. correctOption is deliberately NOT in this room-wide
      // broadcast: other players may not have answered yet and would see the key.
      // No playerId here: in Question Swap rooms it would reveal who wrote each question
      // (the author is the one player who never answers). Clients ignore this event.
      await broadcastToRoom(trimmedPin, 'answer_result', {
        questionIndex: parseInt(questionIndex, 10),
        isCorrect: result.isCorrect,
        pointsAwarded: result.pointsAwarded,
        newTotalScore: result.newTotalScore,
      });

      // Return the result directly to the submitting player
      return reply.send({
        success: true,
        duplicate: !!result.duplicate,
        ignored: !!result.ignored,
        isCorrect: result.isCorrect,
        // Revealed only in the submitter's own response, after their answer is recorded.
        correctOption: result.correctOption ?? null,
        correctOptions: result.correctOptions ?? null,
        correctAnswerText: result.correctAnswerText ?? null,
        pointsAwarded: result.pointsAwarded,
        newTotalScore: result.newTotalScore,
        currentStreak: result.currentStreak,
        isStreakActive: result.isStreakActive,
        apAwarded: result.apAwarded,
        newTotalAP: result.newTotalAP,
      });
    } catch (err) {
      const msg = err.message || '';
      const status = msg.includes('Unauthorized') ? 401
        : msg.startsWith('Answer rejected') ? 409
        : msg.includes('does not exist') ? 404
        : 500;
      return reply.code(status).send({ success: false, error: status === 500 ? `Failed to process answer: ${msg}` : msg });
    }
  },

  // question-swap: a player saves/replaces (or withdraws) their question while the room is in the lobby.
  swapQuestion: async (request, reply) => {
    try {
      const { roomPin, playerToken, questionText, options, correctOption, withdraw } = request.body || {};
      const pin = typeof roomPin === 'string' ? roomPin.trim() : '';
      if (!pin) return reply.code(400).send({ success: false, error: 'Room PIN is required' });
      if (!playerToken) return reply.code(401).send({ success: false, error: 'Unauthorized: Missing playerToken' });
      const result = withdraw
        ? await swapService.withdraw(pin, { playerToken })
        : await swapService.submit(pin, { playerToken, questionText, options, correctOption });
      // Room-wide: counts and writer ids only, never the question.
      await broadcastToRoom(pin, 'swap_progress', result.progress);
      return reply.send({ success: true, data: { mine: result.question || null, progress: result.progress } });
    } catch (err) {
      const msg = err.message || '';
      const status = err.statusCode || (msg.includes('Unauthorized') ? 401 : 500);
      return reply.code(status).send({ success: false, error: status === 500 ? `Failed to save question: ${msg}` : msg, code: err.code });
    }
  },

  endSession: async (request, reply) => {
    try {
      const { roomPin, token } = request.body || {};

      if (!roomPin || typeof roomPin !== 'string' || !roomPin.trim()) {
        return reply.code(400).send({ error: 'Room PIN is required and cannot be empty' });
      }
      const trimmedPin = roomPin.trim();

      // SECURE AUTHORIZATION CHECK: only the verified host may terminate a session.
      // roomPin alone is not a secret (6-digit PIN, brute-forceable) so this must
      // never be accepted without proof of host identity.
      const decoded = verifyAuthToken(token);
      if (!decoded || !decoded.userId) {
        return reply.code(401).send({ error: 'Unauthorized: Invalid or missing host session token' });
      }

      const result = await gameEngineService.teardownSession(trimmedPin, decoded.userId);

      await broadcastToRoom(trimmedPin, 'game_over', {
        message: 'Game Session Ended by Host',
        finalLeaderboard: result.finalLeaderboard,
        teamBoard: result.teamBoard, // lobby-identity
      });

      return reply.send({ success: true });
    } catch (err) {
      return reply.code(err.message?.includes('Unauthorized') ? 403 : 500).send({ error: `Failed to end session: ${err.message}` });
    }
  }
};
