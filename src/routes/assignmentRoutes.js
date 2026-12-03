import { z } from 'zod';
import { assignmentController as c } from '../controllers/assignmentController.js';
import { validate } from '../utils/validation.js';
import { rateLimits } from '../utils/rateLimits.js';

const codeParam = { params: z.object({ code: z.string().min(4).max(16) }) };
const idParam = { params: z.object({ id: z.string().min(1).max(64) }) };

const createBody = {
  body: z.object({
    quizId: z.string().min(1).max(128),
    title: z.string().max(200).optional().nullable(),
    dueAt: z.string().max(40).optional().nullable()
      .refine((v) => !v || !Number.isNaN(Date.parse(v)), 'must be a valid date'),
    settings: z.object({
      shuffle: z.boolean().optional(),
      showAnswersAfter: z.enum(['submit', 'due', 'never']).optional(),
    }).optional(),
    token: z.string().max(2048).optional().nullable(),
  }),
};

const answerBody = {
  ...codeParam,
  body: z.object({
    questionIndex: z.number().int().min(0).max(1000),
    answer: z.union([z.number(), z.string().max(500), z.array(z.number()).max(20)]),
    token: z.string().max(2048).optional().nullable(),
  }),
};

export async function assignmentRoutes(fastify) {
  const host = { rateLimit: rateLimits.homeworkHost };
  const play = { rateLimit: rateLimits.homeworkPlay };

  fastify.post('/assignments', { preHandler: validate(createBody), config: host }, c.create);
  fastify.get('/assignments', { config: host }, c.list);
  fastify.get('/assignments/:id/results', { preHandler: validate(idParam), config: host }, c.results);
  fastify.delete('/assignments/:id', { preHandler: validate(idParam), config: host }, c.remove);

  fastify.get('/hw/:code', { preHandler: validate(codeParam), config: play }, c.info);
  fastify.post('/hw/:code/start', { preHandler: validate(codeParam), config: play }, c.start);
  fastify.post('/hw/:code/answer', { preHandler: validate(answerBody), config: play }, c.answer);
  fastify.post('/hw/:code/finish', { preHandler: validate(codeParam), config: play }, c.finish);
}
