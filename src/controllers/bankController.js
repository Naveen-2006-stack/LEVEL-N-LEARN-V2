import { verifyAuthToken } from '../utils/cryptoUtils.js';
import { canAccessQuiz, quizShares } from '../services/quizAccess.js';
import { searchQuestionBank, duplicateQuiz } from '../services/questionBankService.js';
import { isMissingSchemaError } from '../services/quizService.js';
import { isAdminAccount } from '../utils/adminCheck.js';

/** Verified caller identity (Bearer header, body token or query token). Never trusts client-supplied ids. */
function identity(request) {
  const header = request.headers?.authorization;
  const token = (header && header.startsWith('Bearer ') ? header.slice(7) : null)
    || request.body?.token || request.query?.token || null;
  return verifyAuthToken(token);
}

const fail = (reply, status, error, code) => reply.code(status).send({ success: false, error, ...(code ? { code } : {}) });
const pendingReply = (reply) => fail(reply, 503, 'This feature needs a database update', 'MIGRATION_PENDING');

function handleError(reply, e) {
  if (e?.code === 'MIGRATION_PENDING' || isMissingSchemaError(e)) return pendingReply(reply);
  if (e?.statusCode) return fail(reply, e.statusCode, e.message, e.code);
  return fail(reply, 500, e?.message || 'Something went wrong');
}

export const bankController = {
  /** GET /api/question-bank?q=&tag=&course=&type=&limit=&offset= */
  async search(request, reply) {
    const me = identity(request);
    if (!me?.userId) return fail(reply, 401, 'Sign in to browse your question bank');
    try {
      const { q, tag, course, type, limit, offset } = request.query || {};
      const result = await searchQuestionBank(me.userId, { q, tag, course, type, limit: limit || 50, offset: offset || 0 });
      return reply.send({ success: true, ...result });
    } catch (e) {
      return handleError(reply, e);
    }
  },

  /** POST /api/quizzes/:id/duplicate (owner, co-host, viewer or admin) */
  async duplicate(request, reply) {
    const me = identity(request);
    if (!me?.userId) return fail(reply, 401, 'Sign in to duplicate a quiz');
    try {
      const { id } = request.params;
      const access = await canAccessQuiz(me.userId, id, 'duplicate', { isAdmin: await isAdminAccount(me) });
      if (!access.exists) return fail(reply, 404, 'Quiz not found');
      if (!access.allowed) return fail(reply, 403, 'You do not have permission to duplicate this quiz');
      const copy = await duplicateQuiz(id, me.userId);
      return reply.code(201).send({ success: true, data: copy });
    } catch (e) {
      return handleError(reply, e);
    }
  },

  /** GET /api/quizzes/:id/shares (owner only) */
  async listShares(request, reply) {
    const me = identity(request);
    if (!me?.userId) return fail(reply, 401, 'Sign in to manage sharing');
    try {
      const access = await canAccessQuiz(me.userId, request.params.id, 'owner', { isAdmin: await isAdminAccount(me) });
      if (!access.exists) return fail(reply, 404, 'Quiz not found');
      if (!access.allowed) return fail(reply, 403, 'Only the quiz owner can manage sharing');
      const shares = await quizShares.list(request.params.id);
      return reply.send({ success: true, shares });
    } catch (e) {
      return handleError(reply, e);
    }
  },

  /** POST /api/quizzes/:id/shares { email, role } (owner only) */
  async addShare(request, reply) {
    const me = identity(request);
    if (!me?.userId) return fail(reply, 401, 'Sign in to manage sharing');
    try {
      const { id } = request.params;
      const access = await canAccessQuiz(me.userId, id, 'owner', { isAdmin: await isAdminAccount(me) });
      if (!access.exists) return fail(reply, 404, 'Quiz not found');
      if (!access.allowed) return fail(reply, 403, 'Only the quiz owner can manage sharing');
      const { email, role } = request.body || {};
      const share = await quizShares.add({ quizId: id, ownerId: access.quiz.creator_id || me.userId, email, role: role || 'cohost' });
      return reply.code(201).send({ success: true, share });
    } catch (e) {
      return handleError(reply, e);
    }
  },

  /** DELETE /api/quizzes/:id/shares/:userId (owner only) */
  async removeShare(request, reply) {
    const me = identity(request);
    if (!me?.userId) return fail(reply, 401, 'Sign in to manage sharing');
    try {
      const { id, userId } = request.params;
      const access = await canAccessQuiz(me.userId, id, 'owner', { isAdmin: await isAdminAccount(me) });
      if (!access.exists) return fail(reply, 404, 'Quiz not found');
      if (!access.allowed) return fail(reply, 403, 'Only the quiz owner can manage sharing');
      await quizShares.remove(id, userId);
      return reply.send({ success: true });
    } catch (e) {
      return handleError(reply, e);
    }
  },
};
