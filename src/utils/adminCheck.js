import { supabase } from '../config/supabase.js';

// Admin rights are read from the database on every use, never from the 24h
// session token, so removing someone's admin role takes effect immediately.
export async function isAdminAccount(decoded) {
  if (!decoded?.userId || decoded.role !== 'super_admin') return false;
  try {
    const { data } = await supabase.from('users').select('role').eq('id', decoded.userId).maybeSingle();
    return data?.role === 'super_admin';
  } catch {
    return false;
  }
}
