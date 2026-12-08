import { z } from 'zod';

/**
 * Request validation (zod). Schemas deliberately enforce TYPES and SIZE LIMITS
 * only; business-rule messages (e.g. "Room PIN is required", password length)
 * stay in controllers/services so existing client behaviour and tests keep
 * working. Unknown keys are stripped from body/query/params.
 */

const str = (max) => z.string().max(max);
const optStr = (max) => z.string().max(max).optional().nullable();

export const PIN_REGEX = /^\d{6}$/;

const question = z
  .object({
    id: optStr(100),
    question_text: str(1000),
    options: z.array(str(500)).max(10).optional(), // optional: type_answer questions carry accepted_answers instead
    correct_option: z.union([z.number().int().min(0).max(9), z.string().max(3)]).optional(),
    difficulty_tier: optStr(20),
    image_url: optStr(2048),
    created_at: optStr(64),
  })
  .passthrough();

const questions = z.array(question).max(100);

// AI-from-file fields (shared by quiz + single-question generation).
const aiSourceFields = {
  sourceText: optStr(15000),
  sourceName: optStr(200),
  difficulty: z.enum(['easy', 'medium', 'hard', 'mixed']).optional(),
  bloomLevel: z.enum(['remember', 'understand', 'apply', 'analyze', 'evaluate', 'create']).optional(),
};

const idParam = z.object({ id: str(128).min(1) });

export const schemas = {
  login: { body: z.object({ email: optStr(254), password: optStr(256) }) },
  register: { body: z.object({ fullName: optStr(120), email: optStr(254), password: optStr(256) }) },
  verifySignup: { body: z.object({ signupId: optStr(64), email: optStr(254), code: optStr(12) }) },

  quizId: { params: idParam },
  listQuizzes: {
    query: z.object({
      limit: z.coerce.number().int().min(1).max(100).optional(),
      offset: z.coerce.number().int().min(0).max(100000).optional(),
      token: optStr(2048),
    }),
  },
  getQuiz: { params: idParam, query: z.object({ token: optStr(2048) }) },
  createQuiz: {
    body: z.object({
      title: optStr(200),
      description: optStr(2000),
      questions: questions.optional(),
      tags: z.array(str(40)).max(20).optional().nullable(),
      course: optStr(100),
      token: optStr(2048),
    }),
  },
  updateQuiz: {
    params: idParam,
    body: z.object({
      title: optStr(200).optional(),
      description: optStr(2000),
      questions: questions.optional(),
      tags: z.array(str(40)).max(20).optional().nullable(),
      course: optStr(100),
      token: optStr(2048),
    }),
  },
  deleteQuiz: { params: idParam, query: z.object({ token: optStr(2048) }) },
  generateQuiz: {
    body: z.object({
      lessonNotes: optStr(20000),
      topic: optStr(300),
      numQuestions: z.coerce.number().int().min(1).max(20).optional(),
      token: optStr(2048),
      ...aiSourceFields,
    }),
  },
  generateQuestion: {
    body: z.object({
      topic: optStr(300),
      token: optStr(2048),
      avoid: z.array(str(1000)).max(50).optional(),
      existing: z.object({ question_text: optStr(1000) }).passthrough().optional().nullable(),
      ...aiSourceFields,
    }),
  },

  createSession: {
    body: z.object({
      quizId: optStr(128),
      customRoomPin: z.string().regex(PIN_REGEX, 'customRoomPin must be a 6-digit PIN').optional().nullable(),
      token: optStr(2048),
      mode: z.enum(['quiz', 'swap']).optional(), // question-swap
    }),
  },
  validatePinBody: { body: z.object({ pin: z.union([str(32), z.number()]).optional() }) },
  validatePinParam: { params: z.object({ pin: str(32) }) },
  submitSessionResult: {
    body: z.object({
      sessionId: optStr(128),
      playerUsername: optStr(120),
      finalScore: z.coerce.number().int().min(0).max(10_000_000).optional(),
      actionPointsEarned: z.coerce.number().int().min(0).max(1_000_000).optional(),
      violation_logs: z.array(z.unknown()).max(500).optional(),
      token: optStr(2048),
    }),
  },

  join: {
    body: z.object({
      roomPin: z.unknown().optional(),
      username: optStr(40),
      userId: optStr(128),
      token: optStr(2048),
      rejoinPlayerId: optStr(128),
      rejoinToken: optStr(2048),
      nickname: optStr(100),
      avatar: optStr(32),
      probe: z.boolean().optional(),
    }),
  },
  hostAction: {
    body: z.object({
      roomPin: z.unknown().optional(),
      actionType: optStr(40),
      token: optStr(2048),
      teamCount: z.coerce.number().int().min(0).max(6).optional(), // lobby-identity
      playerId: optStr(128),
      team: optStr(32),
      value: z.boolean().optional(),
    }),
  },
  hostStats: {
    body: z.object({
      roomPin: z.unknown().optional(),
      token: optStr(2048),
    }),
  },
  violation: {
    body: z.object({
      roomPin: z.unknown().optional(),
      playerToken: optStr(2048),
      breachType: optStr(64),
      timestamp: z.coerce.number().optional(),
      username: optStr(40),
    }),
  },
  submit: {
    body: z.object({
      roomPin: z.unknown().optional(),
      playerToken: optStr(2048),
      questionIndex: z.coerce.number().int().min(0).max(1000).optional(),
      // -1 = no answer (client-side timeout auto-submit); scored as wrong
      selectedOption: z.coerce.number().int().min(-1).max(20).optional().nullable(),
      // Any question type: index (mcq/true_false), indexes (multi_select/ordering) or text (type_answer)
      answer: z.union([
        z.number().int().min(-1).max(20),
        z.string().max(200),
        z.array(z.number().int().min(0).max(20)).max(20),
      ]).optional().nullable(),
      responseTimeMs: z.coerce.number().min(-1e9).max(1e9).optional(),
    }),
  },
  swapQuestion: { // question-swap (content limits are enforced in swapService)
    body: z.object({
      roomPin: z.unknown().optional(),
      playerToken: optStr(2048),
      questionText: optStr(1000),
      options: z.array(z.string().max(500)).max(6).optional(),
      correctOption: z.coerce.number().int().min(0).max(5).optional(),
      withdraw: z.boolean().optional(),
    }),
  },
  end: {
    body: z.object({
      roomPin: z.unknown().optional(),
      token: optStr(2048),
    }),
  },
};

/**
 * Builds a Fastify preHandler that validates (and replaces) body/params/query.
 * A failure throws a 400 error handled by the central error handler.
 */
export function validate(spec) {
  return async function validationHook(request) {
    for (const part of ['params', 'query', 'body']) {
      if (!spec[part]) continue;
      const input = request[part] ?? {};
      if (part === 'body' && (typeof input !== 'object' || Array.isArray(input))) {
        const err = new Error('Request body must be a JSON object');
        err.statusCode = 400;
        err.code = 'VALIDATION_ERROR';
        throw err;
      }
      const result = spec[part].safeParse(input);
      if (!result.success) {
        const issue = result.error.issues[0];
        const where = issue.path.length ? `${part}.${issue.path.join('.')}` : part;
        const err = new Error(`Invalid request: ${where} ${issue.message}`.slice(0, 300));
        err.statusCode = 400;
        err.code = 'VALIDATION_ERROR';
        throw err;
      }
      request[part] = result.data;
    }
  };
}
