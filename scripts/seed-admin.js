#!/usr/bin/env node
/**
 * Creates or promotes the LevelNLearn admin account. This (or editing
 * users.role directly in the database) is the ONLY way an account becomes
 * super_admin; the app has no endpoint or UI for changing roles, and no email
 * address is special in the app code.
 *
 * Usage (needs SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in .env or the shell):
 *   ADMIN_EMAIL=you@example.org npm run seed:admin
 *       promotes an existing account that already has a password
 *   ADMIN_EMAIL=you@example.org ADMIN_PASSWORD='long passphrase' ADMIN_NAME='Your Name' npm run seed:admin
 *       creates the account if it does not exist (or sets its password), then promotes it
 *   ADMIN_EMAIL=you@example.org npm run seed:admin -- --demote
 *       turns an admin back into a normal user
 */
import { createClient } from '@supabase/supabase-js';
import dotenv from 'dotenv';
import { hashPassword } from '../src/utils/cryptoUtils.js';

dotenv.config();

const url = process.env.SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
const email = (process.env.ADMIN_EMAIL || '').trim().toLowerCase();
const password = process.env.ADMIN_PASSWORD || '';
const fullName = (process.env.ADMIN_NAME || '').trim();
const demote = process.argv.includes('--demote');

function die(msg) {
  console.error(`seed-admin: ${msg}`);
  process.exit(1);
}

if (!url || !key || /placeholder/.test(url)) die('SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set.');
if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) die('Set ADMIN_EMAIL to the admin\'s email address.');
if (password && password.length < 12) die('ADMIN_PASSWORD must be at least 12 characters.');

const db = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });

const { data: existing, error: findError } = await db
  .from('users')
  .select('*')
  .eq('email', email)
  .order('password_hash', { nullsFirst: false })
  .limit(1)
  .maybeSingle();
if (findError) die(`lookup failed: ${findError.message}`);

if (demote) {
  if (!existing) die(`no account with email ${email}.`);
  const { count, error } = await db.from('users').select('*', { count: 'exact', head: true })
    .eq('role', 'super_admin').not('password_hash', 'is', null).neq('id', existing.id);
  if (error) die(error.message);
  if (!count) die('refusing to demote the last admin who can sign in.');
  const { error: e2 } = await db.from('users').update({ role: 'user' }).eq('id', existing.id);
  if (e2) die(e2.message);
  console.log(`seed-admin: ${email} is now a normal user.`);
  process.exit(0);
}

// Accounts already on Supabase Auth get their new password there, not as a hash here.
const credentials = password && !existing?.auth_user_id
  ? (({ hash, salt }) => ({ password_hash: hash, salt }))(hashPassword(password))
  : {};

if (existing) {
  if (!existing.password_hash && !password) die(`${email} has no password yet. Run again with ADMIN_PASSWORD set.`);
  const { error } = await db.from('users')
    .update({ role: 'super_admin', is_verified: true, updated_at: new Date().toISOString(), ...credentials })
    .eq('id', existing.id);
  if (error) die(`update failed: ${error.message}`);
  console.log(`seed-admin: ${email} is an admin${password ? ' (password updated)' : ''}.`);
} else {
  if (!password) die(`no account with email ${email}. Set ADMIN_PASSWORD to create it.`);
  const username = email.split('@')[0];
  const { error } = await db.from('users').insert([{
    username,
    email,
    full_name: fullName || username,
    role: 'super_admin',
    is_verified: true,
    ...credentials,
  }]);
  if (error) die(`create failed: ${error.message}`);
  console.log(`seed-admin: created admin account ${email}.`);
}

// Move the account's password into Supabase Auth (the legacy hash written
// above keeps working if this fails, and the account moves on its next sign-in).
if (password) {
  const { data: row } = await db.from('users').select('*').eq('email', email).order('password_hash', { nullsFirst: false }).limit(1).maybeSingle();
  try {
    const { migrateUser } = await import('../src/services/supabaseAuthService.js');
    await migrateUser(row, password, email);
    console.log('seed-admin: password stored in Supabase Auth.');
  } catch (e) {
    if (existing?.auth_user_id) die(`could not set the Supabase Auth password: ${e.message}`);
    console.warn(`seed-admin: kept the legacy password hash for now (${e.message}).`);
  }
}
