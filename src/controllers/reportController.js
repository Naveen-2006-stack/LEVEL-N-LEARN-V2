import { verifyAuthToken } from '../utils/cryptoUtils.js';
import { reportService } from '../services/reportService.js';
import { canAccessQuiz } from '../services/quizAccess.js';
import { isAdminAccount } from '../utils/adminCheck.js';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Anyone may host a library quiz, but only people with access to the quiz itself see its answer key in reports. */
async function maySeeKey(me, quizId) {
  if (!quizId || !UUID_RE.test(String(quizId))) return true; // demo / AI / fallback quizzes
  try {
    return (await canAccessQuiz(me.userId, quizId, 'view', { isAdmin: await isAdminAccount(me) })).allowed;
  } catch { return false; }
}

function identity(request) {
  const header = request.headers?.authorization;
  const token = header && header.startsWith('Bearer ') ? header.slice(7) : null;
  const decoded = verifyAuthToken(token);
  return decoded && decoded.userId && decoded.type !== 'player' ? decoded : null;
}

const unauthorized = (reply) => reply.code(401).send({ success: false, error: 'Sign in to view session reports' });
const fail = (reply, err) => reply.code(500).send({ success: false, error: `Could not load the report: ${err.message}` });

export const reportController = {
  /** GET /api/sessions: the signed-in host's past sessions. */
  async listSessions(request, reply) {
    const me = identity(request);
    if (!me) return unauthorized(reply);
    try {
      const data = await reportService.listForHost(me.userId);
      return reply.send({ success: true, data });
    } catch (err) { return fail(reply, err); }
  },

  /** GET /api/sessions/:id/report: owner only (co-hosts are a later addition). */
  async getReport(request, reply) {
    const me = identity(request);
    if (!me) return unauthorized(reply);
    try {
      const loaded = await reportService.loadSession(request.params.id);
      if (!loaded) return reply.code(404).send({ success: false, error: 'Session not found', code: 'NOT_FOUND' });
      if (loaded.session.host_id !== me.userId) {
        return reply.code(403).send({ success: false, error: 'Only the host of this session can view its report', code: 'FORBIDDEN' });
      }
      const report = await reportService.buildReport(loaded);
      if (!(await maySeeKey(me, loaded.session.quiz_id))) {
        const strip = (q) => ({ ...q, correctAnswer: null });
        report.questions = (report.questions || []).map(strip);
        report.mostMissed = (report.mostMissed || []).map(strip);
        report.answerKeyHidden = true;
      }
      const body = { success: true, data: report };
      if (!report.answersAvailable) body.code = 'MIGRATION_PENDING';
      return reply.send(body);
    } catch (err) { return fail(reply, err); }
  },

  /** GET /api/sessions/:id/my-review: the signed-in player's own answers + answer keys, once the session is completed. */
  async getMyReview(request, reply) {
    const me = identity(request);
    if (!me) return unauthorized(reply);
    try {
      const loaded = await reportService.loadSession(request.params.id);
      if (!loaded) return reply.code(404).send({ success: false, error: 'Session not found', code: 'NOT_FOUND' });
      if (loaded.session.status !== 'completed') {
        return reply.code(409).send({ success: false, error: 'Practice opens once the session has ended', code: 'SESSION_NOT_COMPLETED' });
      }
      const review = await reportService.buildReview(loaded, me.userId);
      if (review.pending) {
        return reply.code(503).send({ success: false, error: 'This feature needs a database update', code: 'MIGRATION_PENDING' });
      }
      if (!review.played) {
        return reply.code(403).send({ success: false, error: 'You did not play this session', code: 'NOT_A_PLAYER' });
      }
      return reply.send({ success: true, data: review });
    } catch (err) { return fail(reply, err); }
  },
};
