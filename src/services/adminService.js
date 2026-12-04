import { supabase } from '../config/supabase.js';
import { ADMIN_ROLE } from '../utils/adminAuth.js';

export const FEEDBACK_STATUSES = ['unread', 'read', 'resolved'];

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
