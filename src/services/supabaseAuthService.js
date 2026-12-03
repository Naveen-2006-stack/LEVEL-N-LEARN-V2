/**
 * Supabase Auth account linking (lazy migration from the legacy PBKDF2 hashes).
 *
 * Supabase Auth cannot import our PBKDF2-SHA512 hashes, so each account moves
 * over the first time its owner proves their password (sign-in, registration
 * or password reset). From then on:
 *   - the password lives only in Supabase Auth (auth.users, bcrypt);
 *   - public.users.auth_user_id points at it;
 *   - public.users.password_hash holds MARKER (never verifiable: salt is null),
 *     so existing "has this account set a password?" checks keep working.
 *
 * Roles are never read from or written to Supabase Auth metadata: public.users
 * stays the only source of a user's role.
 *
 * Nothing here may lock anyone out: callers treat a failed migration as
 * "stay on the legacy hash for now" and log it.
 */
import { supabase } from '../config/supabase.js';
import { config } from '../config/env.js';

export const MARKER = 'supabase-auth';

const configured = () => !/placeholder/.test(config.supabase.url) && !/placeholder/.test(config.supabase.serviceRoleKey);

/** True once the auth_user_id column exists (select * rows then carry the key). */
export function canLink(user) {
  return configured() && !!user && Object.prototype.hasOwnProperty.call(user, 'auth_user_id');
}

/** True when this account's password lives in Supabase Auth. */
export function isLinked(user) {
  return !!user?.auth_user_id;
}

/** True when the account has any usable password (legacy hash or Supabase Auth). */
export function hasPassword(user) {
  return !!user && (isLinked(user) || (!!user.password_hash && user.password_hash !== MARKER));
}

/**
 * Checks a password against Supabase Auth's stored hash for a linked account.
 * Returns true/false, or throws when Supabase can't be asked (callers answer 503,
 * never "wrong password").
 */
export async function checkPassword(authUserId, password) {
  const { data, error } = await supabase.rpc('auth_check_password', { p_user_id: authUserId, p_password: password });
  if (error) throw new Error(`auth_check_password failed: ${error.message}`);
  return data === true;
}

/** Sets a linked account's password in Supabase Auth. */
export async function setPassword(authUserId, password) {
  const { error } = await supabase.auth.admin.updateUserById(authUserId, { password });
  if (error) throw new Error(`Supabase Auth password update failed: ${error.message}`);
}

// Imported lazily: quizService imports modules that import this one.
async function forgetCache(user, email) {
  const { quizService } = await import('./quizService.js');
  await quizService.forgetCachedCredentials(email, user?.email, user?.username);
}

async function findAuthUserByEmail(email) {
  const { data, error } = await supabase.rpc('auth_user_by_email', { p_email: email });
  if (error) throw new Error(`auth_user_by_email failed: ${error.message}`);
  return Array.isArray(data) ? data[0] || null : data || null;
}

async function linkedRowFor(authUserId) {
  const { data, error } = await supabase.from('users').select('id').eq('auth_user_id', authUserId).limit(1).maybeSingle();
  if (error) throw new Error(`link lookup failed: ${error.message}`);
  return data;
}

/**
 * Creates (or adopts) the Supabase Auth account for `user` with `password` and
 * links it. Call only after the password has been verified (legacy sign-in) or
 * chosen by the owner (registration, reset link). Returns the auth user id.
 * Throws on any failure; the caller decides whether that is fatal.
 */
export async function migrateUser(user, password, email = user?.email) {
  if (!canLink(user)) throw new Error('Supabase Auth linking is not available yet');
  if (isLinked(user)) {
    await setPassword(user.auth_user_id, password);
    await forgetCache(user, email);
    return user.auth_user_id;
  }
  const cleanEmail = String(email || '').trim().toLowerCase();
  if (!cleanEmail) throw new Error('account has no email to link');

  let authUserId = null;
  let created = false;
  const { data, error } = await supabase.auth.admin.createUser({
    email: cleanEmail,
    password,
    email_confirm: true,
    app_metadata: { app_user_id: user.id },
  });

  if (!error && data?.user?.id) {
    authUserId = data.user.id;
    created = true;
  } else {
    const exists = error && (error.code === 'email_exists' || error.status === 422 || /already (been )?registered|exists/i.test(error.message || ''));
    if (!exists) throw new Error(`Supabase Auth createUser failed: ${error?.message || 'no user returned'}`);

    const found = await findAuthUserByEmail(cleanEmail);
    if (!found?.id) throw new Error('Supabase Auth reports the email exists but it could not be found');
    const owner = await linkedRowFor(found.id);
    if (owner && owner.id !== user.id) throw new Error('that Supabase Auth account is linked to another user');

    if (found.app_user_id === user.id) {
      // We created it earlier (e.g. a concurrent sign-in); adopt it.
      await setPassword(found.id, password);
      authUserId = found.id;
    } else {
      // A stray auth user nobody in the app owns (e.g. an old test sign-up).
      // Never adopt it: it could carry identities or sessions someone else set
      // up. Replace it with a fresh account.
      const { error: delErr } = await supabase.auth.admin.deleteUser(found.id);
      if (delErr) throw new Error(`could not replace stray Supabase Auth user: ${delErr.message}`);
      const retry = await supabase.auth.admin.createUser({
        email: cleanEmail, password, email_confirm: true, app_metadata: { app_user_id: user.id },
      });
      if (retry.error || !retry.data?.user?.id) throw new Error(`Supabase Auth createUser failed: ${retry.error?.message || 'no user returned'}`);
      authUserId = retry.data.user.id;
      created = true;
    }
  }

  const patch = { auth_user_id: authUserId, password_hash: MARKER, salt: null, updated_at: new Date().toISOString() };
  const { error: linkErr } = await supabase.from('users').update(patch).eq('id', user.id);
  if (linkErr) {
    if (created) await supabase.auth.admin.deleteUser(authUserId).catch(() => {});
    throw new Error(`could not link Supabase Auth account: ${linkErr.message}`);
  }
  Object.assign(user, patch);
  await forgetCache(user, cleanEmail);
  return authUserId;
}

/** migrateUser that only logs on failure. Returns true when the account is now linked. */
export async function tryMigrateUser(user, password, email, log = console) {
  if (!canLink(user)) return false;
  try {
    await migrateUser(user, password, email);
    return true;
  } catch (e) {
    log.warn?.(`[Supabase Auth] could not move ${user.id} yet: ${e.message}`);
    return false;
  }
}
