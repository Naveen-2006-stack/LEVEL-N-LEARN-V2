import { supabase } from '../config/supabase.js';
import { verifyAuthToken } from './cryptoUtils.js';

export const ADMIN_ROLE = 'super_admin';

function bearerToken(request) {
  const header = request.headers?.authorization;
  return header && header.startsWith('Bearer ') ? header.slice(7) : null;
}

function httpError(statusCode, message, code) {
  const err = new Error(message);
  err.statusCode = statusCode;
  err.code = code;
  return err;
}

/**
 * Loads the signed-in account for a request. The session token only proves
 * WHO the caller is; the role is always re-read from the database so that a
 * demoted admin loses access immediately, and nothing in the token or the
 * request body can grant a role.
 */
async function loadAccount(request) {
  const decoded = verifyAuthToken(bearerToken(request));
  if (!decoded?.userId || decoded.playerId) {
    throw httpError(401, 'Your session has expired. Please sign in again.', 'UNAUTHENTICATED');
  }
  const { data, error } = await supabase
    .from('users')
    .select('id, email, username, full_name, role')
    .eq('id', decoded.userId)
    .maybeSingle();
  if (error) throw httpError(500, 'Could not verify your account.', 'ACCOUNT_LOOKUP_FAILED');
  if (!data) throw httpError(401, 'Your session has expired. Please sign in again.', 'UNAUTHENTICATED');
  return data;
}

/** Fastify preHandler: any signed-in account. Sets request.account. */
export async function requireUser(request) {
  request.account = await loadAccount(request);
}

/** Fastify preHandler: signed-in account whose stored role is super_admin. */
export async function requireAdmin(request) {
  const account = await loadAccount(request);
  if (account.role !== ADMIN_ROLE) {
    throw httpError(403, 'Admin access only.', 'FORBIDDEN');
  }
  request.account = account;
}
