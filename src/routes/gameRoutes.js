import { gameController } from '../controllers/gameController.js';
import { schemas, validate } from '../utils/validation.js';
import { rateLimits } from '../utils/rateLimits.js';

export async function gameRoutes(fastify, options) {
  fastify.post('/game/join', { preHandler: validate(schemas.join), config: { rateLimit: rateLimits.join } }, gameController.joinRoom);
  fastify.post('/game/host-action', { preHandler: validate(schemas.hostAction), config: { rateLimit: rateLimits.gameplay } }, gameController.hostAction);
  fastify.get('/game/leaderboard', { config: { rateLimit: rateLimits.gameplay } }, gameController.getLeaderboard); // lobby-identity
  fastify.post('/game/host-stats', { preHandler: validate(schemas.hostStats), config: { rateLimit: rateLimits.gameplay } }, gameController.hostStats);
  fastify.post('/game/violation', { preHandler: validate(schemas.violation), config: { rateLimit: rateLimits.gameplay } }, gameController.violationDetected);
  fastify.post('/game/submit', { preHandler: validate(schemas.submit), config: { rateLimit: rateLimits.gameplay } }, gameController.submitAnswer);
  fastify.post('/game/swap/question', { preHandler: validate(schemas.swapQuestion), config: { rateLimit: rateLimits.gameplay } }, gameController.swapQuestion); // question-swap
  fastify.post('/game/end', { preHandler: validate(schemas.end), config: { rateLimit: rateLimits.gameplay } }, gameController.endSession);
}
