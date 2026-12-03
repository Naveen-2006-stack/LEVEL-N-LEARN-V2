import { z } from 'zod';
import { adminController } from '../controllers/adminController.js';
import { requireAdmin, requireUser } from '../utils/adminAuth.js';
import { validate } from '../utils/validation.js';
import { rateLimits } from '../utils/rateLimits.js';
import { FEEDBACK_STATUSES, ROLES } from '../services/adminService.js';

const uuidParam = z.object({ id: z.string().uuid() });

const schemas = {
  listUsers: {
    query: z.object({
      search: z.string().max(100).optional(),
      limit: z.coerce.number().int().min(1).max(100).optional().default(25),
      offset: z.coerce.number().int().min(0).max(1_000_000).optional().default(0),
    }),
  },
  setRole: { params: uuidParam, body: z.object({ role: z.enum(ROLES) }) },
  listFeedback: { query: z.object({ status: z.enum(FEEDBACK_STATUSES).optional() }) },
  setFeedback: { params: uuidParam, body: z.object({ status: z.enum(FEEDBACK_STATUSES) }) },
  submitFeedback: { body: z.object({ message: z.string().min(1).max(2000) }) },
};

// Admin checks run BEFORE validation so unauthenticated callers learn nothing
// about the expected request shape.
const admin = (schema) => ({
  preHandler: schema ? [requireAdmin, validate(schema)] : [requireAdmin],
  config: { rateLimit: rateLimits.admin },
});

export async function adminRoutes(fastify) {
  fastify.get('/admin/overview', admin(), adminController.overview);
  fastify.get('/admin/users', admin(schemas.listUsers), adminController.listUsers);
  fastify.patch('/admin/users/:id/role', admin(schemas.setRole), adminController.setUserRole);
  fastify.get('/admin/feedback', admin(schemas.listFeedback), adminController.listFeedback);
  fastify.patch('/admin/feedback/:id', admin(schemas.setFeedback), adminController.setFeedbackStatus);

  // Any signed-in account can send feedback; the sender is taken from the account, never the body.
  fastify.post('/feedback', {
    preHandler: [requireUser, validate(schemas.submitFeedback)],
    config: { rateLimit: rateLimits.feedback },
  }, adminController.submitFeedback);
}
