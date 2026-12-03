import { adminService } from '../services/adminService.js';

function send(reply, err, fallback) {
  const status = err.statusCode && err.statusCode < 500 ? err.statusCode : 500;
  if (status === 500) reply.log?.error?.({ err: err.message }, fallback);
  return reply.code(status).send({ success: false, error: status === 500 ? fallback : err.message, code: err.code });
}

export const adminController = {
  async overview(request, reply) {
    try {
      return reply.send({ success: true, data: await adminService.getOverview() });
    } catch (err) {
      return send(reply, err, 'Could not load the overview.');
    }
  },

  async listUsers(request, reply) {
    try {
      const { search, limit, offset } = request.query || {};
      return reply.send({ success: true, data: await adminService.listUsers({ search, limit, offset }) });
    } catch (err) {
      return send(reply, err, 'Could not load accounts.');
    }
  },

  async setUserRole(request, reply) {
    try {
      const user = await adminService.setUserRole({
        actorId: request.account.id,
        targetId: request.params.id,
        role: request.body.role,
      });
      request.log.warn({ actor: request.account.id, target: request.params.id, role: request.body.role }, 'Admin changed account role');
      return reply.send({ success: true, data: user });
    } catch (err) {
      return send(reply, err, 'Could not change the role.');
    }
  },

  async listFeedback(request, reply) {
    try {
      return reply.send({ success: true, data: await adminService.listFeedback({ status: request.query?.status }) });
    } catch (err) {
      return send(reply, err, 'Could not load feedback.');
    }
  },

  async setFeedbackStatus(request, reply) {
    try {
      return reply.send({ success: true, data: await adminService.setFeedbackStatus(request.params.id, request.body.status) });
    } catch (err) {
      return send(reply, err, 'Could not update feedback.');
    }
  },

  async submitFeedback(request, reply) {
    try {
      const message = request.body.message.trim();
      if (!message) return reply.code(400).send({ success: false, error: 'Please write a message.' });
      const email = request.account.email || request.account.username || 'unknown';
      const row = await adminService.submitFeedback({ email, message });
      return reply.code(201).send({ success: true, data: { id: row.id } });
    } catch (err) {
      return send(reply, err, 'Could not send feedback. Please try again.');
    }
  },
};
