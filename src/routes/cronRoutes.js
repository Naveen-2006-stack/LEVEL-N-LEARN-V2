import crypto from 'crypto';
import { sessionExpiryService } from '../services/sessionExpiryService.js';

function authorized(request) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  const given = Buffer.from(String(request.headers.authorization || ''));
  const expected = Buffer.from(`Bearer ${secret}`);
  return given.length === expected.length && crypto.timingSafeEqual(given, expected);
}

/**
 * Scheduled jobs. Vercel Cron calls these with `Authorization: Bearer $CRON_SECRET`
 * (any external scheduler can do the same). Without CRON_SECRET set they are disabled.
 */
export async function cronRoutes(fastify) {
  fastify.get('/cron/expire-idle-sessions', async (request, reply) => {
    if (!authorized(request)) return reply.code(401).send({ success: false, error: 'Unauthorized', code: 'UNAUTHORIZED' });
    const summary = await sessionExpiryService.sweep();
    return reply.send({ success: true, data: summary });
  });
}
