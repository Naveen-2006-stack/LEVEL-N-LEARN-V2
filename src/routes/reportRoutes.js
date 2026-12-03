import { reportController } from '../controllers/reportController.js';
import { config } from '../config/env.js';
import { verifyAuthToken } from '../utils/cryptoUtils.js';

// Per signed-in user (report queries aggregate a whole class, so keep them modest).
const reportLimit = {
  max: config.isProd ? 60 : 1200,
  timeWindow: '1 minute',
  keyGenerator(request) {
    const header = request.headers?.authorization;
    const decoded = verifyAuthToken(header && header.startsWith('Bearer ') ? header.slice(7) : null);
    return decoded?.userId ? `reports:${decoded.userId}` : request.ip;
  },
};

export async function reportRoutes(fastify) {
  const opts = { config: { rateLimit: reportLimit } };
  fastify.get('/sessions', opts, reportController.listSessions);
  fastify.get('/sessions/:id/report', opts, reportController.getReport);
  fastify.get('/sessions/:id/my-review', opts, reportController.getMyReview);
}
