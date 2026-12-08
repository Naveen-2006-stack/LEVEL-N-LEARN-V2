import { quizService } from '../services/quizService.js';
import { signupVerificationService } from '../services/signupVerificationService.js';
import { generateAndPersistQuiz } from '../services/llm/llmEngine.js';
import { generateSingleQuestion } from '../services/llm/questionGenerator.js';
import { gameEngineService, inMemorySessions } from '../services/gameEngineService.js';
import { sessionExpiryService, IDLE_END_MESSAGE } from '../services/sessionExpiryService.js';
import { supabase } from '../config/supabase.js';
import { redis } from '../config/redis.js';
import { signAuthToken, hashPassword, verifyPassword, verifyAuthToken } from '../utils/cryptoUtils.js';
import { passwordResetService } from '../services/passwordResetService.js';
import { emailService } from '../services/emailService.js';
import { stripAnswerKey } from '../shared/questionTypes.js';
import { isAdminAccount } from '../utils/adminCheck.js';
import { canAccessQuiz, getSharedRoles } from '../services/quizAccess.js';
import * as supabaseAuth from '../services/supabaseAuthService.js';

/**
 * Extracts and verifies the caller's session token from either the
 * `Authorization: Bearer <token>` header or a `token` field in the body.
 * This is the ONLY source of truth for "who is making this request" --
 * client-supplied userId/hostId/creatorId fields are never trusted.
 */
// @example.com is a test-only domain: never accepted in production.
function isCampusEmail(cleanEmail) {
  return cleanEmail.endsWith('@srmist.edu.in')
    || (process.env.NODE_ENV !== 'production' && cleanEmail.endsWith('@example.com'));
}


function getVerifiedIdentity(request) {
  const header = request.headers?.authorization;
  const headerToken = header && header.startsWith('Bearer ') ? header.slice(7) : null;
  const token = headerToken || request.body?.token || request.query?.token || null;
  return verifyAuthToken(token);
}

export const quizController = {
  /**
   * POST /api/auth/srmist-login - SRMIST Campus Sign In
   * Restricts exclusively to @srmist.edu.in email domain (or authorized super admin).
   * Validates credentials against stored cryptographic password hashes.
   */
  async srmistLogin(request, reply) {
    try {
      const { email, password } = request.body || {};

      if (!email || !password || typeof email !== 'string' || typeof password !== 'string') {
        return reply.code(400).send({
          success: false,
          error: 'Email and password are required',
        });
      }

      const cleanEmail = email.trim().toLowerCase();

      // Query user profile (supports both email and username matching)
      const user = await quizService.findUserByEmail(cleanEmail);

      // Campus emails only. The one exception is an account an operator has
      // already made an admin in the database (e.g. the seeded admin on a
      // non-campus address); no email address grants a role by itself.
      if (!isCampusEmail(cleanEmail) && !(user?.role === 'super_admin' && user.email === cleanEmail)) {
        return reply.code(403).send({
          success: false,
          error: 'Access Denied: Must be an official @srmist.edu.in campus email address.',
        });
      }

      if (!user) {
        return reply.code(401).send({
          success: false,
          error: 'Invalid email or password.',
        });
      }

      if (!supabaseAuth.hasPassword(user)) {
        return reply.code(401).send({
          success: false,
          error: user.password_hash === supabaseAuth.MARKER
            ? 'Please use Forgot password to set a new password for this account.'
            : 'Account has not set a password yet. Please register first.',
        });
      }

      // Accounts already moved to Supabase Auth are checked there only; the
      // legacy hash is checked for the rest, which then move over (best-effort:
      // a failed move never blocks the sign-in).
      let isPasswordValid;
      if (supabaseAuth.isLinked(user)) {
        try {
          isPasswordValid = await supabaseAuth.checkPassword(user.auth_user_id, password);
        } catch (e) {
          request.log.error(e.message);
          return reply.code(503).send({
            success: false,
            error: 'Sign-in is temporarily unavailable. Please try again in a minute.',
          });
        }
      } else {
        isPasswordValid = verifyPassword(password, user.password_hash, user.salt);
        if (isPasswordValid && user.is_verified !== false) {
          await supabaseAuth.tryMigrateUser(user, password, cleanEmail, request.log);
        }
      }

      if (!isPasswordValid) {
        return reply.code(401).send({
          success: false,
          error: 'Invalid email or password.',
        });
      }

      if (user.is_verified === false) {
        return reply.code(403).send({
          success: false,
          error: 'Account requires email verification before signing in.',
        });
      }

      const netId = cleanEmail.split('@')[0];
      const role = user.role || 'user';
      const token = signAuthToken({ userId: user.id, username: netId, role });

      return reply.code(200).send({
        success: true,
        message: 'SRMIST Campus authentication successful',
        data: {
          id: user.id,
          email: cleanEmail,
          fullName: user.full_name || netId.toUpperCase(),
          netId,
          role,
          campusDomain: '@srmist.edu.in',
          token,
        },
      });
    } catch (err) {
      return reply.code(500).send({
        success: false,
        error: 'Authentication failed: ' + err.message,
      });
    }
  },

  /**
   * POST /api/auth/srmist-register - SRMIST Campus Registration
   * Restricts exclusively to @srmist.edu.in email domain (or test domain).
   * Hashes credentials and creates/provisions account. Does NOT issue an authenticated session.
   */
  async srmistRegister(request, reply) {
    try {
      const { fullName, email, password } = request.body || {};

      if (!fullName || !email || !password || typeof email !== 'string' || typeof password !== 'string') {
        return reply.code(400).send({
          success: false,
          error: 'Full name, valid email, and password are required for campus registration',
        });
      }

      const cleanEmail = email.trim().toLowerCase();

      // Self-registration is campus-only and always creates a plain 'user'.
      if (!isCampusEmail(cleanEmail)) {
        return reply.code(403).send({
          success: false,
          error: 'Access Denied: Must be an official @srmist.edu.in campus email address.',
        });
      }

      if (password.length < 6) {
        return reply.code(400).send({
          success: false,
          error: 'Password must be at least 6 characters long',
        });
      }

      // The account is created only after the emailed code is entered
      // (POST /api/auth/verify-signup), so nobody can claim an address they cannot read.
      const pending = await signupVerificationService.start({ email: cleanEmail, password, fullName: fullName.trim() });

      return reply.code(202).send({
        success: true,
        pendingVerification: true,
        message: `We sent a 6-digit code to ${cleanEmail}. Enter it to finish creating your account.`,
        data: {
          email: cleanEmail,
          signupId: pending.signupId,
          expiresInSeconds: pending.expiresInSeconds,
          ...(pending.devCode ? { devCode: pending.devCode } : {}),
        },
      });
    } catch (err) {
      if (err.statusCode && err.statusCode < 500) {
        return reply.code(err.statusCode).send({ success: false, error: err.message, ...(err.code ? { code: err.code } : {}) });
      }
      return reply.code(err.statusCode || 500).send({
        success: false,
        error: 'Registration failed: ' + err.message,
      });
    }
  },

  /**
   * POST /api/auth/verify-signup - Finish registration with the emailed code.
   * Creates the account; still does NOT sign the user in.
   */
  async verifySignup(request, reply) {
    try {
      const { signupId, email, code } = request.body || {};
      if (!signupId || !code) {
        return reply.code(400).send({ success: false, error: 'Enter the 6-digit code from your email.' });
      }
      const newUser = await signupVerificationService.verify({ signupId, email, code });
      const cleanEmail = newUser.email || email;
      return reply.code(201).send({
        success: true,
        message: 'Campus account created successfully! Please sign in with your credentials.',
        data: {
          id: newUser.id,
          email: cleanEmail,
          fullName: newUser.full_name,
          netId: String(cleanEmail).split('@')[0],
          isVerified: newUser.is_verified,
        },
      });
    } catch (err) {
      if (err.statusCode && err.statusCode < 500) {
        return reply.code(err.statusCode).send({ success: false, error: err.message, ...(err.code ? { code: err.code } : {}) });
      }
      return reply.code(500).send({ success: false, error: 'Registration failed: ' + err.message });
    }
  },

  /**
   * POST /api/auth/forgot-password - Request password reset link
   */
  async forgotPassword(request, reply) {
    try {
      const { email } = request.body || {};
      const clientIp = request.ip || request.headers['x-forwarded-for'] || '127.0.0.1';
      // Build the reset link from a trusted base URL. Never use the request's
      // Origin header: an attacker could request a reset for someone else with
      // a forged Origin and receive the token via a link to their own site.
      const host = request.headers.host || 'localhost:3000';
      const requestOrigin = request.headers.origin || '';
      const isLocalOrigin = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(requestOrigin);
      const origin = process.env.APP_URL || (isLocalOrigin ? requestOrigin : `https://${host}`);
      const simulateFailure = request.headers['x-simulate-email-failure'] === 'true' || request.body?.simulateFailure === true;

      const result = await passwordResetService.requestPasswordReset({
        email,
        clientIp,
        origin,
        simulateFailure,
      });

      return reply.code(200).send(result);
    } catch (err) {
      const code = err.statusCode || 500;
      return reply.code(code).send({
        success: false,
        error: err.message || 'Internal server error processing reset request.',
      });
    }
  },

  /**
   * GET /api/auth/verify-reset-token - Check if reset token is valid
   */
  async verifyResetToken(request, reply) {
    try {
      const { token } = request.query || {};
      const result = await passwordResetService.verifyResetToken(token);
      if (!result.valid) {
        return reply.code(400).send({
          success: false,
          error: result.error || 'Invalid or expired token.',
        });
      }
      return reply.code(200).send({
        success: true,
        valid: true,
        email: result.email,
        fullName: result.fullName,
      });
    } catch (err) {
      return reply.code(400).send({
        success: false,
        error: err.message || 'Failed to verify reset token.',
      });
    }
  },

  /**
   * POST /api/auth/reset-password - Execute password reset
   */
  async resetPassword(request, reply) {
    try {
      const { token, newPassword } = request.body || {};
      const result = await passwordResetService.resetPassword({
        token,
        newPassword,
      });
      return reply.code(200).send(result);
    } catch (err) {
      const code = err.statusCode || 400;
      return reply.code(code).send({
        success: false,
        error: err.message || 'Failed to reset password.',
      });
    }
  },

  /**
   * GET /api/auth/email-status - Inspect email provider configuration
   */
  async getEmailStatus(request, reply) {
    const status = emailService.isConfigured();
    return reply.code(200).send({
      success: true,
      data: status,
    });
  },

  /**
   * POST /api/sessions/validate-pin - Validate Quiz PIN
   * Checks if room PIN exists and is in an active/joinable state.
   */
  async validateRoomPin(request, reply) {
    try {
      const { pin } = request.body || request.params || {};
      const cleanPin = (pin || '').toString().trim();

      if (!cleanPin) {
        return reply.code(400).send({
          success: false,
          code: 'EMPTY',
          error: 'Enter your quiz PIN.',
        });
      }

      if (!/^\d{6}$/.test(cleanPin)) {
        return reply.code(400).send({
          success: false,
          code: 'INVALID_FORMAT',
          error: 'Please enter a valid 6-digit quiz PIN.',
        });
      }

      // 0. A room idle for over an hour is ended now rather than reported as joinable.
      try {
        if (await sessionExpiryService.checkAndTouch(cleanPin, { touch: false }) === 'expired') {
          return reply.code(410).send({ success: false, code: 'QUIZ_ENDED', error: IDLE_END_MESSAGE });
        }
      } catch { /* fall through to the normal checks */ }

      // 1. Check Redis Room Metadata
      const metaKey = `room:${cleanPin}:meta`;
      const meta = await redis.hgetall(metaKey);

      if (meta && Object.keys(meta).length > 0) {
        const status = meta.status || 'lobby';
        if (status === 'completed' || status === 'ended') {
          return reply.code(410).send({
            success: false,
            code: 'QUIZ_ENDED',
            error: 'This quiz session has already ended.',
          });
        }

        return reply.code(200).send({
          success: true,
          message: 'Room PIN verified',
          data: {
            roomPin: cleanPin,
            sessionId: meta.session_id || 'live_session',
            status,
          },
        });
      }

      // 2. Check Database Game Sessions
      try {
        const { data: dbSession, error: dbErr } = await supabase
          .from('game_sessions')
          .select('*')
          .eq('room_pin', cleanPin)
          .single();

        if (!dbErr && dbSession) {
          if (['completed', 'ended', 'abandoned'].includes(dbSession.status)) {
            return reply.code(410).send({
              success: false,
              code: 'QUIZ_ENDED',
              error: 'This quiz session has already ended.',
            });
          }

          return reply.code(200).send({
            success: true,
            message: 'Room PIN verified',
            data: {
              roomPin: cleanPin,
              sessionId: dbSession.id,
              status: dbSession.status || 'lobby',
            },
          });
        }
      } catch (e) {}

      // 3. Check In-Memory Game Sessions (Resilient offline fallback)
      if (inMemorySessions.has(cleanPin)) {
        const memSession = inMemorySessions.get(cleanPin);
        if (memSession.status === 'completed' || memSession.status === 'ended') {
          return reply.code(410).send({
            success: false,
            code: 'QUIZ_ENDED',
            error: 'This quiz session has already ended.',
          });
        }

        return reply.code(200).send({
          success: true,
          message: 'Room PIN verified',
          data: {
            roomPin: cleanPin,
            sessionId: memSession.session_id || 'live_session',
            status: memSession.status || 'lobby',
          },
        });
      }

      // If not in Redis, DB, or Memory
      return reply.code(404).send({
        success: false,
        code: 'QUIZ_NOT_FOUND',
        error: 'No active quiz was found for this PIN.',
      });
    } catch (err) {
      return reply.code(500).send({
        success: false,
        code: 'NETWORK_ERROR',
        error: 'Unable to connect to the quiz. Please try again.',
      });
    }
  },

  /**
   * POST /api/quizzes - Create manual quiz
   * Authenticated users only. The creator is always the verified token
   * identity -- never a client-supplied creatorUsername/creatorId.
   */
  async createQuiz(request, reply) {
    try {
      const decoded = getVerifiedIdentity(request);
      if (!decoded || !decoded.userId) {
        return reply.code(401).send({ success: false, error: 'Authentication required to create a quiz' });
      }

      const { title, description, questions, tags, course } = request.body || {};

      const createdQuiz = await quizService.createQuiz({
        creatorId: decoded.userId,
        title,
        description,
        questions,
        tags,
        course,
      });

      return reply.code(201).send({
        success: true,
        data: createdQuiz,
      });
    } catch (err) {
      return reply.code(400).send({
        success: false,
        error: err.message,
      });
    }
  },

  /**
   * GET /api/quizzes - List the caller's own quizzes plus quizzes shared with them
   */
  async listQuizzes(request, reply) {
    try {
      const { limit, offset } = request.query || {};
      // Each user sees only their own quizzes and ones shared with them; no identity means an empty list.
      const me = getVerifiedIdentity(request);
      const sharedRoles = me?.userId ? await getSharedRoles(me.userId) : undefined;
      const result = await quizService.listQuizzes(
        parseInt(limit || '20', 10),
        parseInt(offset || '0', 10),
        { ownerId: me?.userId || null, sharedRoles }
      );
      return reply.send({
        success: true,
        ...result,
      });
    } catch (err) {
      return reply.code(500).send({
        success: false,
        error: err.message,
      });
    }
  },

  /**
   * GET /api/quizzes/:id - Get quiz details with nested questions
   * Quiz metadata/questions are intentionally public (campus-wide quiz bank
   * browsing), but `correct_option` is answer-key data and must only be
   * visible to the quiz's own creator (or an admin) -- e.g. a player about
   * to compete in a live session using this quiz must never be able to
   * fetch the answers ahead of time via this endpoint.
   */
  async getQuiz(request, reply) {
    try {
      const { id } = request.params;
      const quiz = await quizService.getQuizById(id);

      const decoded = getVerifiedIdentity(request);
      const isAdmin = await isAdminAccount(decoded);
      // Owner, super_admin and people the quiz is shared with see the answer key.
      const canViewKey = !!decoded?.userId && (await canAccessQuiz(decoded.userId, id, 'view', { isAdmin })).allowed;

      const responseQuiz = (canViewKey || isAdmin)
        ? quiz
        : {
            ...quiz,
            questions: (quiz.questions || []).map((q) => stripAnswerKey(q)),
          };

      return reply.send({
        success: true,
        data: responseQuiz,
      });
    } catch (err) {
      return reply.code(404).send({
        success: false,
        error: err.message,
      });
    }
  },

  /**
   * PUT /api/quizzes/:id - Update quiz and nested questions
   * Authenticated owner (quiz.creator_id) or super_admin only.
   */
  async updateQuiz(request, reply) {
    try {
      const decoded = getVerifiedIdentity(request);
      if (!decoded || !decoded.userId) {
        return reply.code(401).send({ success: false, error: 'Authentication required to modify a quiz' });
      }

      const { id } = request.params;
      const access = await canAccessQuiz(decoded.userId, id, 'edit', { isAdmin: await isAdminAccount(decoded) });
      if (!access.exists) {
        return reply.code(404).send({ success: false, error: 'Quiz not found' });
      }
      if (!access.allowed) {
        return reply.code(403).send({ success: false, error: 'You do not have permission to modify this quiz' });
      }

      const { title, description, questions, tags, course } = request.body || {};
      const updated = await quizService.updateQuiz(id, { title, description, questions, tags, course });
      return reply.send({
        success: true,
        data: updated,
      });
    } catch (err) {
      return reply.code(400).send({
        success: false,
        error: err.message,
      });
    }
  },

  /**
   * DELETE /api/quizzes/:id - Delete quiz
   * Authenticated owner (quiz.creator_id) or super_admin only.
   */
  async deleteQuiz(request, reply) {
    try {
      const decoded = getVerifiedIdentity(request);
      if (!decoded || !decoded.userId) {
        return reply.code(401).send({ success: false, error: 'Authentication required to delete a quiz' });
      }

      const { id } = request.params;
      const access = await canAccessQuiz(decoded.userId, id, 'owner', { isAdmin: await isAdminAccount(decoded) });
      if (!access.exists) {
        return reply.code(404).send({ success: false, error: 'Quiz not found' });
      }
      if (!access.allowed) {
        return reply.code(403).send({ success: false, error: 'You do not have permission to delete this quiz' });
      }

      const result = await quizService.deleteQuiz(id);
      return reply.send({
        success: true,
        ...result,
      });
    } catch (err) {
      return reply.code(400).send({
        success: false,
        error: err.message,
      });
    }
  },

  /**
   * POST /api/quizzes/generate - Trigger Multi-LLM generation
   */
  async generateAIQuiz(request, reply) {
    try {
      const decoded = getVerifiedIdentity(request);
      if (!decoded || !decoded.userId) {
        return reply.code(401).send({ success: false, error: 'Authentication required to generate a quiz' });
      }

      const { lessonNotes, topic, numQuestions, sourceText, sourceName, difficulty, bloomLevel } = request.body || {};

      if (!lessonNotes && !topic && !sourceText) {
        return reply.code(400).send({
          success: false,
          error: 'Either lessonNotes or topic must be provided for AI generation',
        });
      }

      const result = await generateAndPersistQuiz({
        creatorId: decoded.userId,
        lessonNotes: lessonNotes || sourceText || topic,
        topic: topic || sourceName || 'Custom Topic',
        numQuestions: parseInt(numQuestions || '5', 10),
        sourceText, sourceName, difficulty, bloomLevel,
      });

      return reply.code(201).send({
        success: true,
        message: `Quiz generated successfully via ${result.providerUsed}`,
        data: result,
      });
    } catch (err) {
      return reply.code(err.statusCode || 500).send({
        success: false,
        error: err.message,
      });
    }
  },

  /**
   * POST /api/quizzes/generate/question - one new AI question (nothing persisted)
   */
  async generateAIQuestion(request, reply) {
    try {
      const decoded = getVerifiedIdentity(request);
      if (!decoded || !decoded.userId) {
        return reply.code(401).send({ success: false, error: 'Authentication required to generate a question' });
      }
      const { topic, sourceText, sourceName, difficulty, bloomLevel, avoid, existing } = request.body || {};
      if (!topic && !sourceText && !existing?.question_text) {
        return reply.code(400).send({ success: false, error: 'A topic, source text or existing question is required' });
      }
      const result = await generateSingleQuestion({
        topic: topic || sourceName, sourceText, sourceName,
        difficulty: difficulty || 'medium', bloomLevel: bloomLevel || 'understand',
        avoid: avoid || [], existing: existing || null,
      });
      return reply.send({ success: true, data: result });
    } catch (err) {
      return reply.code(err.statusCode || 500).send({ success: false, error: err.message });
    }
  },

  /**
   * POST /api/sessions - Spin up a new live game room (Role-agnostic)
   */
  async createGameSession(request, reply) {
    try {
      const decoded = getVerifiedIdentity(request);
      if (!decoded || !decoded.userId) {
        return reply.code(401).send({ success: false, error: 'Authentication required to host a live session' });
      }

      const { quizId, customRoomPin, mode } = request.body || {};

      // A custom PIN held by a room idle for over an hour is ended first, so it can be reused.
      if (customRoomPin && /^\d{6}$/.test(String(customRoomPin))) {
        await sessionExpiryService.checkAndTouch(String(customRoomPin), { touch: false }).catch(() => {});
      }

      const session = await gameEngineService.createSession({
        quizId,
        hostId: decoded.userId,
        roomPin: customRoomPin,
        mode, // question-swap: 'swap' opens a blank room for player-written questions
      });

      // Opportunistic idle-room cleanup (throttled to once per 5 min, capped at 3s)
      // so stale rooms get ended even between scheduled cron runs.
      await Promise.race([
        sessionExpiryService.maybeSweep().catch(() => null),
        new Promise((resolve) => setTimeout(resolve, 3000)),
      ]);

      return reply.code(201).send({
        success: true,
        message: 'Live game room created successfully',
        data: session,
      });
    } catch (err) {
      console.error('[createGameSession Error]', err.message);
      return reply.code(err.message === 'Room PIN is already in use' ? 409 : 400).send({
        success: false,
        error: err.message,
      });
    }
  },

  /**
   * POST /api/sessions/submit - Direct backend ingestion for Anti-Cheat V2 payload
   * This mutates a specific game_session's stored results (upsert on
   * session_id+player_id), so -- unlike the read-only quiz-browsing
   * endpoints, which are intentionally public -- it requires proof that the
   * caller is that session's own host. Without this, anyone who knows/guesses
   * a sessionId UUID and a username could overwrite another player's final
   * score/AP/violation log for any session, including ones long completed.
   */
  async submitSessionResult(request, reply) {
    try {
      const { sessionId, playerUsername, finalScore, actionPointsEarned, violation_logs } = request.body || {};

      if (!sessionId || !playerUsername) {
        return reply.code(400).send({
          success: false,
          error: 'sessionId and playerUsername are required in submission payload',
        });
      }

      const decoded = getVerifiedIdentity(request);
      if (!decoded || !decoded.userId) {
        return reply.code(401).send({ success: false, error: 'Authentication required to submit session results' });
      }

      const { data: gameSession, error: sessionErr } = await supabase
        .from('game_sessions')
        .select('id, host_id')
        .eq('id', sessionId)
        .single();

      if (sessionErr || !gameSession) {
        return reply.code(404).send({ success: false, error: 'Session not found' });
      }
      if (gameSession.host_id !== decoded.userId) {
        return reply.code(403).send({ success: false, error: 'Only the session host can submit results for this session' });
      }

      const user = await quizService.ensureUser(playerUsername);

      const payload = {
        session_id: sessionId,
        player_id: user.id,
        final_score: parseInt(finalScore || '0', 10),
        action_points_earned: parseInt(actionPointsEarned || '0', 10),
        violation_logs: Array.isArray(violation_logs) ? violation_logs : [],
      };

      const { data, error } = await supabase
        .from('session_results')
        .upsert([payload], { onConflict: 'session_id, player_id' })
        .select()
        .single();

      if (error) {
        throw new Error(`Supabase insert error: ${error.message}`);
      }

      return reply.code(200).send({
        success: true,
        message: 'Session result and Anti-Cheat V2 logs successfully persisted to database',
        data,
      });
    } catch (err) {
      return reply.code(500).send({
        success: false,
        error: err.message,
      });
    }
  }
};
