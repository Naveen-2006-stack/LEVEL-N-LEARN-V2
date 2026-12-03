import { z } from 'zod';
import { bankController } from '../controllers/bankController.js';
import { validate } from '../utils/validation.js';
import { rateLimits } from '../utils/rateLimits.js';

const idParam = z.object({ id: z.string().min(1).max(128) });
const token = z.string().max(2048).optional().nullable();

const schemas = {
  search: {
    query: z.object({
      q: z.string().max(200).optional(),
      tag: z.string().max(40).optional(),
      course: z.string().max(100).optional(),
      type: z.string().max(30).optional(),
      limit: z.coerce.number().int().min(1).max(50).optional(),
      offset: z.coerce.number().int().min(0).max(100000).optional(),
      token,
    }),
  },
  quiz: { params: idParam, query: z.object({ token }) },
  addShare: {
    params: idParam,
    body: z.object({ email: z.string().max(254).optional(), role: z.string().max(20).optional(), token }),
  },
  removeShare: { params: z.object({ id: z.string().min(1).max(128), userId: z.string().min(1).max(128) }), query: z.object({ token }) },
};

/** Question bank, duplicate and quiz sharing (co-hosts). Registered under /api. */
export async function bankRoutes(fastify) {
  const config = { rateLimit: rateLimits.bank };

  fastify.get('/question-bank', { preHandler: validate(schemas.search), config }, bankController.search);
  fastify.post('/quizzes/:id/duplicate', { preHandler: validate({ params: idParam }), config }, bankController.duplicate);
  fastify.get('/quizzes/:id/shares', { preHandler: validate(schemas.quiz), config }, bankController.listShares);
  fastify.post('/quizzes/:id/shares', { preHandler: validate(schemas.addShare), config }, bankController.addShare);
  fastify.delete('/quizzes/:id/shares/:userId', { preHandler: validate(schemas.removeShare), config }, bankController.removeShare);
}
