import { verifyAuthToken } from '../utils/cryptoUtils.js';
import { isAdminAccount } from '../utils/adminCheck.js';
import { progressService } from '../services/progressService.js';

const MIGRATION_PENDING = { success: false, error: 'This feature needs a database update', code: 'MIGRATION_PENDING' };
const unauthorized = (reply) => reply.code(401).send({ success: false, error: 'Authentication required', code: 'UNAUTHORIZED' });

/** Verified identity from the Bearer token only (never client-supplied ids). */
function identity(request) {
  const header = request.headers?.authorization;
  const token = header && header.startsWith('Bearer ') ? header.slice(7) : null;
  const decoded = verifyAuthToken(token);
  return decoded?.userId ? decoded : null;
}

function resolveSemester(request, reply) {
  const range = progressService.resolveSemester(request.query?.semester);
  if (!range) {
    reply.code(400).send({ success: false, error: 'semester must look like 2026-H2 (H1 = Jan-Jun, H2 = Jul-Dec)', code: 'BAD_REQUEST' });
    return null;
  }
  return range;
}

export const progressController = {
  async getMyProgress(request, reply) {
    const me = identity(request);
    if (!me) return unauthorized(reply);
    const range = resolveSemester(request, reply);
    if (!range) return reply;
    const data = await progressService.getUserProgress(me.userId, range);
    return reply.send({ success: true, ...data });
  },

  async listCourses(request, reply) {
    const me = identity(request);
    if (!me) return unauthorized(reply);
    const out = await progressService.listCourses(me.userId);
    return reply.send({ success: true, ...out });
  },

  async courseLeaderboard(request, reply) {
    const me = identity(request);
    if (!me) return unauthorized(reply);
    const course = String(request.params.course || '').trim();
    if (!course || course.length > 100) return reply.code(400).send({ success: false, error: 'Invalid course', code: 'BAD_REQUEST' });
    const range = resolveSemester(request, reply);
    if (!range) return reply;
    // Only people who played or host in this course may see its leaderboard.
    if (!(await isAdminAccount(me))) {
      const mine = await progressService.listCourses(me.userId);
      if (mine.migrationPending) return reply.code(503).send(MIGRATION_PENDING);
      const want = course.toLowerCase();
      if (!(mine.courses || []).some((c) => String(c).toLowerCase() === want)) {
        return reply.code(403).send({ success: false, error: 'You can only see leaderboards for courses you play or host', code: 'FORBIDDEN' });
      }
    }
    const out = await progressService.courseLeaderboard(course, range, me.userId);
    if (out.migrationPending) return reply.code(503).send(MIGRATION_PENDING);
    return reply.send({ success: true, course, semester: { key: range.key, label: range.label }, ...out });
  },
};
