import { progressController } from '../controllers/progressController.js';
import { rateLimits } from '../utils/rateLimits.js';

export async function progressRoutes(fastify) {
  const config = { rateLimit: rateLimits.progress };
  const querystring = { type: 'object', properties: { semester: { type: 'string', maxLength: 12 } } };
  fastify.get('/me/progress', { config, schema: { querystring } }, progressController.getMyProgress);
  fastify.get('/courses', { config }, progressController.listCourses);
  fastify.get('/courses/:course/leaderboard', {
    config,
    schema: { querystring, params: { type: 'object', properties: { course: { type: 'string', maxLength: 100 } } } },
  }, progressController.courseLeaderboard);
}
