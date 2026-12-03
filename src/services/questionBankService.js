import { supabase } from '../config/supabase.js';
import { quizService, isMissingSchemaError } from './quizService.js';
import { getSharedRoles } from './quizAccess.js';
import { decodeQuestionRow } from '../shared/questionTypes.js';

const MAX_QUIZZES = 500;
const MAX_QUESTION_ROWS = 5000;
const lc = (v) => String(v ?? '').toLowerCase();

/**
 * Questions from quizzes the caller owns or that are shared with them.
 * Filtering runs in JS over the (capped) accessible set because per-question
 * tags and types live inside the options JSONB envelope.
 */
export async function searchQuestionBank(userId, { q, tag, course, type, limit = 50, offset = 0 } = {}) {
  const sharedRoles = await getSharedRoles(userId);
  const quizzes = new Map(); // id -> { id, title, course, tags, shared_role }

  // Owned (Supabase)
  try {
    let query = supabase.from('quizzes').select('*').eq('creator_id', userId)
      .order('created_at', { ascending: false }).limit(MAX_QUIZZES);
    let { data, error } = await query;
    if (error && isMissingSchemaError(error)) ({ data, error } = await supabase.from('quizzes').select('id, title, creator_id').eq('creator_id', userId).limit(MAX_QUIZZES));
    if (!error) for (const row of data || []) quizzes.set(row.id, { ...row, shared_role: null });
  } catch { /* Supabase unreachable: fall through to the in-memory store */ }

  // Shared with the caller
  const sharedIds = Array.from(sharedRoles.keys()).filter((id) => !quizzes.has(id)).slice(0, MAX_QUIZZES);
  if (sharedIds.length) {
    try {
      const { data, error } = await supabase.from('quizzes').select('*').in('id', sharedIds);
      if (!error) for (const row of data || []) quizzes.set(row.id, { ...row, shared_role: sharedRoles.get(row.id) });
    } catch { /* ignore */ }
  }

  // In-memory fallback store (owned only)
  const memoryQuestions = [];
  for (const mq of await quizService.getInMemoryQuizzes()) {
    if (mq.creator_id !== userId) continue;
    quizzes.set(mq.id, { id: mq.id, title: mq.title, course: mq.course || null, tags: mq.tags || [], shared_role: null });
    for (const row of mq.questions || []) memoryQuestions.push(row);
  }

  let rows = [...memoryQuestions];
  const dbIds = Array.from(quizzes.keys()).filter((id) => !id.startsWith('q_custom_'));
  if (dbIds.length) {
    try {
      const { data, error } = await supabase.from('questions').select('*').in('quiz_id', dbIds)
        .order('created_at', { ascending: true }).limit(MAX_QUESTION_ROWS);
      if (!error) rows = rows.concat(data || []);
    } catch { /* ignore */ }
  }

  const needle = lc(q).trim();
  const tagNeedle = lc(tag).trim();
  const courseNeedle = lc(course).trim();
  const typeNeedle = lc(type).trim();

  const items = [];
  for (const row of rows) {
    const quiz = quizzes.get(row.quiz_id);
    if (!quiz) continue;
    const d = decodeQuestionRow(row);
    const qTags = d.tags || [];
    const quizTags = Array.isArray(quiz.tags) ? quiz.tags.map(lc) : [];
    if (typeNeedle && d.question_type !== typeNeedle) continue;
    if (courseNeedle && !lc(quiz.course).includes(courseNeedle)) continue;
    if (tagNeedle && !qTags.includes(tagNeedle) && !quizTags.includes(tagNeedle)) continue;
    if (needle) {
      const hay = [d.question_text, quiz.title, quiz.course, ...qTags, ...quizTags].map(lc).join('\n');
      if (!hay.includes(needle)) continue;
    }
    items.push({
      id: d.id,
      quiz_id: quiz.id,
      quiz_title: quiz.title,
      course: quiz.course || null,
      quiz_tags: quizTags,
      shared_role: quiz.shared_role,
      question_text: d.question_text,
      options: d.options,
      correct_option: d.correct_option,
      correct_options: d.correct_options,
      accepted_answers: d.accepted_answers,
      question_type: d.question_type,
      difficulty_tier: d.difficulty_tier || 'medium',
      image_url: d.image_url,
      tags: qTags,
    });
  }

  const total = items.length;
  const page = items.slice(offset, offset + limit);
  // Facets so the picker can offer filters without a second request.
  const tagSet = new Set();
  const courseSet = new Set();
  for (const quiz of quizzes.values()) {
    if (quiz.course) courseSet.add(quiz.course);
    for (const t of quiz.tags || []) tagSet.add(lc(t));
  }
  for (const it of items) for (const t of it.tags) tagSet.add(t);
  return {
    questions: page,
    total,
    limit,
    offset,
    facets: { tags: Array.from(tagSet).sort().slice(0, 100), courses: Array.from(courseSet).sort().slice(0, 100) },
  };
}

/** Copy a quiz for `userId`. Title gets " (copy)". Questions are re-validated on insert. */
export async function duplicateQuiz(quizId, userId) {
  const src = await quizService.getQuizById(quizId);
  const base = String(src.title || 'Untitled quiz');
  const title = `${base.slice(0, 192)} (copy)`;
  return quizService.createQuiz({
    creatorId: userId,
    title,
    description: src.description || '',
    tags: src.tags || [],
    course: src.course || null,
    questions: (src.questions || []).map(({ id, quiz_id, created_at, ...rest }) => rest),
  });
}
