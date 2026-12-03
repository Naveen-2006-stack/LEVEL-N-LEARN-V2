import { generateWithGroq } from './groqProvider.js';
import { generateWithGemini } from './geminiProvider.js';
import { generateWithGrok } from './grokProvider.js';
import { sanitizeAndParseQuiz } from './llmEngine.js';
import { buildQuestionPrompt } from './promptBuilder.js';

const SCHEMA = {
  title: 'Single question',
  description: 'One replacement question',
  questions: [{ question_text: 'Clear, concise question statement', options: ['Option A', 'Option B', 'Option C', 'Option D'], correct_option: 0, difficulty_tier: 'medium' }],
};

const TIMEOUT_MS = 20000;

function withTimeout(promise, ms, label) {
  let timer;
  const timeout = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms); });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

/**
 * Generate ONE multiple-choice question, cascading Groq -> Gemini -> Grok.
 * Nothing is persisted; the client decides whether to replace its question.
 */
export async function generateSingleQuestion(params) {
  const prompt = buildQuestionPrompt(params);
  const providers = [['Groq', generateWithGroq], ['Gemini', generateWithGemini], ['Grok', generateWithGrok]];
  const errors = [];
  for (const [label, fn] of providers) {
    try {
      const raw = await withTimeout(fn(prompt, SCHEMA), TIMEOUT_MS, label);
      let parsed;
      try {
        parsed = sanitizeAndParseQuiz(raw);
      } catch (e) {
        errors.push(`${label}: ${e.message}`);
        continue;
      }
      const q = parsed.questions[0];
      if (params.difficulty && params.difficulty !== 'mixed') q.difficulty_tier = params.difficulty;
      return { question: q, providerUsed: label };
    } catch (e) {
      errors.push(`${label}: ${e.message}`);
    }
  }
  console.error(`[LLM Engine] Single-question generation failed: ${errors.join(' | ')}`);
  const err = new Error('AI question generation is temporarily unavailable. Please try again shortly.');
  err.statusCode = 503;
  throw err;
}
