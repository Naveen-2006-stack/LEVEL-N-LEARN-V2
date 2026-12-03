import { verifyAuthToken } from '../utils/cryptoUtils.js';
import { assignmentService, AssignmentError } from '../services/assignmentService.js';

function identity(request) {
  const header = request.headers?.authorization;
  const token = header && header.startsWith('Bearer ') ? header.slice(7) : (request.body?.token || request.query?.token || null);
  const decoded = verifyAuthToken(token);
  return decoded && decoded.userId ? decoded : null;
}

const baseUrl = (request) => {
  const env = (process.env.APP_URL || '').split(',')[0].trim().replace(/\/+$/, '');
  if (env) return env;
  const origin = request.headers?.origin;
  if (origin) return origin.replace(/\/+$/, '');
  const proto = request.headers?.['x-forwarded-proto'] || request.protocol || 'http';
  return `${proto}://${request.headers?.host || 'localhost'}`;
};

/** Wrap a handler: auth gate + uniform error mapping. */
function handler(fn) {
  return async (request, reply) => {
    const who = identity(request);
    if (!who) return reply.code(401).send({ success: false, error: 'Please sign in first', code: 'UNAUTHORIZED' });
    try {
      return await fn(request, reply, who);
    } catch (err) {
      if (err instanceof AssignmentError) {
        return reply.code(err.statusCode).send({ success: false, error: err.message, code: err.code });
      }
      request.log.error({ err }, 'assignment request failed');
      return reply.code(500).send({ success: false, error: 'Something went wrong', code: 'INTERNAL' });
    }
  };
}

export const assignmentController = {
  create: handler(async (request, reply, who) => {
    const { quizId, title, dueAt, settings } = request.body;
    const a = await assignmentService.create({ hostId: who.userId, quizId, title, dueAt, settings });
    return reply.code(201).send({ success: true, id: a.id, code: a.code, url: `${baseUrl(request)}/hw/${a.code}`, assignment: a });
  }),

  list: handler(async (request, reply, who) => {
    const rows = await assignmentService.listForHost(who.userId);
    return reply.send({ success: true, assignments: rows.map((r) => ({ ...r, url: `${baseUrl(request)}/hw/${r.code}` })) });
  }),

  results: handler(async (request, reply, who) => {
    const data = await assignmentService.results(request.params.id, who);
    return reply.send({ success: true, ...data });
  }),

  remove: handler(async (request, reply, who) => {
    await assignmentService.remove(request.params.id, who);
    return reply.send({ success: true });
  }),

  info: handler(async (request, reply, who) => reply.send({ success: true, ...(await assignmentService.info(request.params.code, who.userId)) })),

  start: handler(async (request, reply, who) => reply.send({ success: true, ...(await assignmentService.start(request.params.code, who.userId)) })),

  answer: handler(async (request, reply, who) => {
    const { questionIndex, answer } = request.body;
    return reply.send({ success: true, ...(await assignmentService.answer(request.params.code, who.userId, { questionIndex, answer })) });
  }),

  finish: handler(async (request, reply, who) => reply.send({ success: true, ...(await assignmentService.finish(request.params.code, who.userId)) })),
};
