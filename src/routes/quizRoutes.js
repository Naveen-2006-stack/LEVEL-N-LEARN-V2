import { quizController } from '../controllers/quizController.js';
import { schemas, validate } from '../utils/validation.js';
import { rateLimits } from '../utils/rateLimits.js';

export async function quizRoutes(fastify, opts) {
  const auth = { rateLimit: rateLimits.auth };

  // SRMIST Campus Auth Endpoints (@srmist.edu.in restricted)
  // Strict per-IP rate limits (credential stuffing / email-bombing protection).
  // Password-reset/email routes are owned by another workstream: rate limit only.
  fastify.post('/auth/srmist-login', { preHandler: validate(schemas.login), config: auth }, quizController.srmistLogin);
  fastify.post('/auth/srmist-register', { preHandler: validate(schemas.register), config: auth }, quizController.srmistRegister);
  fastify.post('/auth/verify-signup', { preHandler: validate(schemas.verifySignup), config: auth }, quizController.verifySignup);
  fastify.post('/auth/forgot-password', { config: auth }, quizController.forgotPassword);
  fastify.get('/auth/verify-reset-token', { config: auth }, quizController.verifyResetToken);
  fastify.post('/auth/reset-password', { config: auth }, quizController.resetPassword);
  fastify.get('/auth/email-status', { config: auth }, quizController.getEmailStatus);

  // Manual Quiz CRUD (reads are public; writes require a verified token + ownership)
  fastify.post('/quizzes', { preHandler: validate(schemas.createQuiz) }, quizController.createQuiz);
  fastify.get('/quizzes', { preHandler: validate(schemas.listQuizzes) }, quizController.listQuizzes);
  fastify.get('/quizzes/:id', { preHandler: validate(schemas.getQuiz) }, quizController.getQuiz);
  fastify.put('/quizzes/:id', { preHandler: validate(schemas.updateQuiz) }, quizController.updateQuiz);
  fastify.delete('/quizzes/:id', { preHandler: validate(schemas.deleteQuiz) }, quizController.deleteQuiz);

  // AI Multi-LLM Generator Trigger (auth required, strict per-user limit)
  fastify.post('/quizzes/generate', { preHandler: validate(schemas.generateQuiz), config: { rateLimit: rateLimits.generate } }, quizController.generateAIQuiz);
  fastify.post('/quizzes/generate/question', { preHandler: validate(schemas.generateQuestion), config: { rateLimit: rateLimits.generate } }, quizController.generateAIQuestion);

  // Live Session Creation, PIN Validation & Anti-Cheat V2 Direct Submission
  fastify.post('/sessions', { preHandler: validate(schemas.createSession) }, quizController.createGameSession);
  fastify.post('/sessions/validate-pin', { preHandler: validate(schemas.validatePinBody), config: { rateLimit: rateLimits.pinCheck } }, quizController.validateRoomPin);
  fastify.get('/sessions/pin/:pin', { preHandler: validate(schemas.validatePinParam), config: { rateLimit: rateLimits.pinCheck } }, quizController.validateRoomPin);
  fastify.post('/sessions/submit', { preHandler: validate(schemas.submitSessionResult) }, quizController.submitSessionResult);
}
