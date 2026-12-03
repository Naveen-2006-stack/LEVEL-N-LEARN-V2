import { supabase } from '../config/supabase.js';
import { ADMIN_ROLE } from '../utils/adminAuth.js';

export const FEEDBACK_STATUSES = ['unread', 'read', 'resolved'];
export const ROLES = ['user', ADMIN_ROLE];

const USER_COLUMNS = 'id, username, email, full_name, role, is_verified, created_at, password_hash';

function fail(statusCode, message, code) {
  const err = new Error(message);
  err.statusCode = statusCode;
  if (code) err.code = code;
  return err;
}

// Never send password hashes or salts to the browser.
function publicUser(row) {
  if (!row) return null;
  const { password_hash: passwordHash, salt, ...rest } = row;
  return { ...rest, has_password: !!passwordHash };
}

async function count(table, filter) {
  let query = supabase.from(table).select('*', { count: 'exact', head: true });
  if (filter) query = filter(query);
  const { count: n, error } = await query;
  if (error) throw new Error(`${table} count failed: ${error.message}`);
  return n || 0;
}

// Characters with meaning inside a PostgREST or() filter / ILIKE pattern.
// Dots and @ are safe inside an ilike value, so email searches keep working.
function cleanSearch(term) {
  return String(term || '').replace(/[%_,()*:\\"']/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 100);
}

export const adminService = {
  async getOverview() {
    const [users, admins, quizzes, sessions, activeSessions, results, feedback, unread] = await Promise.all([
      count('users'),
      count('users', (q) => q.eq('role', ADMIN_ROLE)),
      count('quizzes'),
      count('game_sessions'),
      count('game_sessions', (q) => q.eq('status', 'active')),
      count('session_results'),
      count('feedback'),
      count('feedback', (q) => q.eq('status', 'unread')),
    ]);
    return {
      users: { total: users, admins },
      quizzes,
      sessions: { total: sessions, active: activeSessions },
      results,
      feedback: { total: feedback, unread },
    };
  },

  async listUsers({ search, limit = 25, offset = 0 } = {}) {
    let query = supabase
      .from('users')
      .select(USER_COLUMNS, { count: 'exact' })
      .order('created_at', { ascending: false })
      .range(offset, offset + limit - 1);
    const term = cleanSearch(search);
    if (term) {
      const p = `%${term}%`;
      query = query.or(`email.ilike.${p},username.ilike.${p},full_name.ilike.${p}`);
    }
    const { data, error, count: total } = await query;
    if (error) throw new Error(`users list failed: ${error.message}`);
    return { users: (data || []).map(publicUser), total: total || 0 };
  },

  async setUserRole({ actorId, targetId, role }) {
    if (!ROLES.includes(role)) throw fail(400, 'Role must be "user" or "super_admin".', 'INVALID_ROLE');
    if (actorId === targetId) throw fail(400, "You can't change your own role.", 'OWN_ROLE');

    const { data: target, error } = await supabase.from('users').select(USER_COLUMNS).eq('id', targetId).maybeSingle();
    if (error) throw new Error(`user lookup failed: ${error.message}`);
    if (!target) throw fail(404, 'Account not found.', 'NOT_FOUND');
    if (target.role === role) return publicUser(target);

    if (role === ADMIN_ROLE && !target.password_hash) {
      throw fail(409, 'This account has never set a password, so it cannot be made an admin.', 'NO_PASSWORD');
    }
    if (target.role === ADMIN_ROLE && role !== ADMIN_ROLE) {
      // Keep at least one admin who can actually sign in.
      const usable = await count('users', (q) => q.eq('role', ADMIN_ROLE).not('password_hash', 'is', null).neq('id', targetId));
      if (usable === 0) throw fail(409, 'This is the last admin who can sign in, so it cannot be removed.', 'LAST_ADMIN');
    }

    const { data: updated, error: updateError } = await supabase
      .from('users')
      .update({ role, updated_at: new Date().toISOString() })
      .eq('id', targetId)
      .select(USER_COLUMNS)
      .single();
    if (updateError) throw new Error(`role update failed: ${updateError.message}`);

    if (target.role === ADMIN_ROLE && role !== ADMIN_ROLE) {
      // Two admins demoting each other at the same moment could both pass the
      // check above. Re-check after writing and undo if nobody is left.
      const remaining = await count('users', (q) => q.eq('role', ADMIN_ROLE).not('password_hash', 'is', null));
      if (remaining === 0) {
        await supabase.from('users').update({ role: ADMIN_ROLE }).eq('id', targetId);
        throw fail(409, 'This is the last admin who can sign in, so it cannot be removed.', 'LAST_ADMIN');
      }
    }
    return publicUser(updated);
  },

  async listFeedback({ status, limit = 200 } = {}) {
    let query = supabase
      .from('feedback')
      .select('id, user_email, message, status, created_at')
      .order('created_at', { ascending: false })
      .limit(limit);
    if (status) query = query.eq('status', status);
    const { data, error } = await query;
    if (error) throw new Error(`feedback list failed: ${error.message}`);
    return data || [];
  },

  async setFeedbackStatus(id, status) {
    if (!FEEDBACK_STATUSES.includes(status)) throw fail(400, 'Unknown feedback status.', 'INVALID_STATUS');
    const { data, error } = await supabase
      .from('feedback')
      .update({ status })
      .eq('id', id)
      .select('id, user_email, message, status, created_at')
      .maybeSingle();
    if (error) throw new Error(`feedback update failed: ${error.message}`);
    if (!data) throw fail(404, 'Feedback not found.', 'NOT_FOUND');
    return data;
  },

  async submitFeedback({ email, message }) {
    const { data, error } = await supabase
      .from('feedback')
      .insert([{ user_email: email, message, status: 'unread' }])
      .select('id')
      .single();
    if (error) throw new Error(`feedback insert failed: ${error.message}`);
    return data;
  },
};
