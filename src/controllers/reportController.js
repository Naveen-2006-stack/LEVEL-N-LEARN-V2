import { verifyAuthToken } from '../utils/cryptoUtils.js';
import { reportService } from '../services/reportService.js';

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
