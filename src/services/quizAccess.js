import { supabase } from '../config/supabase.js';
import { quizService, isMissingSchemaError } from './quizService.js';

/**
 * Central quiz permission helper.
 *
 * Roles: 'admin' (super_admin), 'owner' (quizzes.creator_id), 'cohost' and
 * 'viewer' (rows in public.quiz_shares).
 *   view      owner, admin, cohost, viewer
 *   duplicate owner, admin, cohost, viewer
 *   edit      owner, admin, cohost
 *   host      owner, admin, cohost
 *   owner     owner, admin   (delete, manage shares)
 *
 * While the quiz_shares table does not exist (draft migration unapplied) only
 * owners and admins have access, exactly as before sharing existed.
 */
export const ROLE_CAN = {
  admin: ['view', 'duplicate', 'edit', 'host', 'owner'],
  owner: ['view', 'duplicate', 'edit', 'host', 'owner'],
  cohost: ['view', 'duplicate', 'edit', 'host'],
  viewer: ['view', 'duplicate'],
};

/** Returns 'cohost' | 'viewer' | null for this user on this quiz. Never throws. */
export async function getShareRole(userId, quizId) {
  if (!userId || !quizId) return null;
  try {
    const { data, error } = await supabase
      .from('quiz_shares')
      .select('role')
      .eq('quiz_id', quizId)
      .eq('user_id', userId)
      .maybeSingle();
    if (error || !data) return null;
    return data.role === 'cohost' || data.role === 'viewer' ? data.role : null;
  } catch {
    return null;
  }
}

/** Map<quizId, role> of every quiz shared with this user. Empty when the table is missing. */
export async function getSharedRoles(userId) {
  const roles = new Map();
  if (!userId) return roles;
  try {
    const { data, error } = await supabase
      .from('quiz_shares')
      .select('quiz_id, role')
      .eq('user_id', userId);
    if (!error) for (const r of data || []) roles.set(r.quiz_id, r.role);
  } catch { /* table missing or Supabase unreachable: owner-only behaviour */ }
  return roles;
}

/**
 * canAccessQuiz(userId, quizId, need, { isAdmin })
 * need: 'view' | 'duplicate' | 'edit' | 'host' | 'owner'
 * Resolves { allowed, exists, role, quiz } where quiz is the lightweight { id, creator_id } row.
 */
export async function canAccessQuiz(userId, quizId, need = 'view', { isAdmin = false } = {}) {
  const quiz = await quizService.getQuizOwner(quizId);
  if (!quiz) return { allowed: false, exists: false, role: null, quiz: null };

  let role = null;
  if (isAdmin) role = 'admin';
  else if (userId && quiz.creator_id === userId) role = 'owner';
  else if (userId) role = await getShareRole(userId, quizId);

  const allowed = !!role && ROLE_CAN[role].includes(need);
  return { allowed, exists: true, role, quiz };
}

/* ---------- Share management (owner only; enforced by the controller) ---------- */

const err = (message, statusCode, code) => Object.assign(new Error(message), { statusCode, code });
const pending = () => err('This feature needs a database update', 503, 'MIGRATION_PENDING');

/** Same domains registration accepts (see quizController.srmistRegister). */
export function isAllowedCampusEmail(email) {
  const e = String(email || '').trim().toLowerCase();
  return e.endsWith('@srmist.edu.in')
    || e === 'quizsrm@gmail.com'
    || (process.env.NODE_ENV !== 'production' && e.endsWith('@example.com'));
}

export const quizShares = {
  async list(quizId) {
    const { data, error } = await supabase
      .from('quiz_shares')
      .select('user_id, role, created_at')
      .eq('quiz_id', quizId)
      .order('created_at', { ascending: true });
    if (error) throw isMissingSchemaError(error) ? pending() : new Error(error.message);
    const rows = data || [];
    if (!rows.length) return [];
    const { data: users } = await supabase
      .from('users')
      .select('id, username, email, full_name')
      .in('id', rows.map((r) => r.user_id));
    const byId = new Map((users || []).map((u) => [u.id, u]));
    return rows.map((r) => {
      const u = byId.get(r.user_id) || {};
      return {
        user_id: r.user_id,
        role: r.role,
        email: u.email || null,
        name: u.full_name || u.username || null,
        created_at: r.created_at,
      };
    });
  },

  async add({ quizId, ownerId, email, role }) {
    if (role !== 'cohost' && role !== 'viewer') throw err('Role must be cohost or viewer', 400, 'BAD_ROLE');
    const clean = String(email || '').trim().toLowerCase();
    if (!clean || !clean.includes('@')) throw err('Enter the email of a registered faculty account', 400, 'BAD_EMAIL');
    if (!isAllowedCampusEmail(clean)) throw err('You can only share with an @srmist.edu.in campus account', 403, 'DOMAIN_NOT_ALLOWED');
    const target = await quizService.findUserByEmail(clean);
    if (!target || !target.id || !target.password_hash) {
      throw err('No registered account uses that email. Ask them to create an account first.', 404, 'USER_NOT_FOUND');
    }
    if (target.id === ownerId) throw err('You already own this quiz', 400, 'SELF_SHARE');

    const { error } = await supabase
      .from('quiz_shares')
      .upsert([{ quiz_id: quizId, user_id: target.id, role, shared_by: ownerId }], { onConflict: 'quiz_id,user_id' });
    if (error) throw isMissingSchemaError(error) ? pending() : new Error(error.message);
    return { user_id: target.id, email: target.email || clean, name: target.full_name || target.username || null, role };
  },

  async remove(quizId, userId) {
    const { error } = await supabase
      .from('quiz_shares')
      .delete()
      .eq('quiz_id', quizId)
      .eq('user_id', userId);
    if (error) throw isMissingSchemaError(error) ? pending() : new Error(error.message);
    return { success: true };
  },
};
