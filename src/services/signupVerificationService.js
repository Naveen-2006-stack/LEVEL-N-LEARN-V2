import crypto from 'crypto';
import { redis } from '../config/redis.js';
import { hashPassword, hmacSeed } from '../utils/cryptoUtils.js';
import { quizService } from './quizService.js';
import emailService from './emailService.js';

/**
 * Email check for new accounts.
 *
 * Registering no longer creates the account. It stores the request in Redis
 * and emails a 6-digit code; the account is created only when that code comes
 * back with the signup id that was returned to the same browser. So:
 *  - nobody can open an account on an address they cannot read, and
 *  - a second registration for the same address (e.g. by an attacker) gets
 *    its own id and code, and can never swap its password into someone
 *    else's pending sign-up.
 * The plain password is never stored: only its PBKDF2 hash, as before. The
 * account moves to Supabase Auth on its first sign-in (lazy migration).
 */
export const SIGNUP_TTL_SECONDS = 15 * 60;
export const SIGNUP_RESEND_SECONDS = 60;
export const SIGNUP_MAX_ATTEMPTS = 5;

// Pending sign-ups live in Redis (shared by every serverless instance).
// Unit tests may swap in another store with the same set/get/del/ttl calls.
let store = redis;
export function setSignupStoreForTests(testStore) {
  store = testStore || redis;
}

const IS_DEPLOYED = process.env.NODE_ENV === 'production' || !!process.env.VERCEL;
const pendingKey = (id) => `signup:pending:${id}`;
const cooldownKey = (email) => `signup:cooldown:${email}`;

function httpError(statusCode, message, code) {
  const err = new Error(message);
  err.statusCode = statusCode;
  if (code) err.code = code;
  return err;
}

const codeDigest = (signupId, code) => hmacSeed('signup-code', signupId, String(code));

function sameDigest(a, b) {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

export const signupVerificationService = {
  /**
   * Starts a sign-up: checks the address is free, stores the request and
   * emails a code. Returns { signupId, expiresInSeconds, devCode? }.
   */
  async start({ email, password, fullName }) {
    const cleanEmail = email.trim().toLowerCase();

    const existing = await quizService.findUserByEmail(cleanEmail);
    if (existing?.password_hash) {
      throw httpError(409, 'An account with this campus email already exists. Please sign in.');
    }

    // One code per address per minute (stops mail-bombing an inbox).
    const fresh = await store.set(cooldownKey(cleanEmail), '1', 'EX', SIGNUP_RESEND_SECONDS, 'NX');
    if (fresh !== 'OK') {
      throw httpError(429, 'A code was just sent to this email. Please wait a minute before asking for a new one.', 'RATE_LIMITED');
    }

    const signupId = crypto.randomBytes(24).toString('base64url');
    const code = String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
    const { hash, salt } = hashPassword(password);

    await store.set(
      pendingKey(signupId),
      JSON.stringify({
        email: cleanEmail,
        fullName: String(fullName).trim(),
        passwordHash: hash,
        salt,
        codeDigest: codeDigest(signupId, code),
        attempts: 0,
        createdAt: Date.now(),
      }),
      'EX',
      SIGNUP_TTL_SECONDS
    );

    try {
      await emailService.sendSignupCodeEmail({ to: cleanEmail, code, userName: fullName });
    } catch (e) {
      await store.del(pendingKey(signupId)).catch(() => {});
      await store.del(cooldownKey(cleanEmail)).catch(() => {});
      console.error('[Signup] Code email failed:', e.message);
      throw httpError(503, 'We could not send the confirmation email. Please try again in a few minutes.');
    }

    return {
      signupId,
      expiresInSeconds: SIGNUP_TTL_SECONDS,
      // Local dev and tests only, like the password-reset devResetUrl.
      ...(IS_DEPLOYED ? {} : { devCode: code }),
    };
  },

  /**
   * Finishes a sign-up when the emailed code matches. Returns the new user row.
   */
  async verify({ signupId, email, code }) {
    const raw = typeof signupId === 'string' && signupId ? await store.get(pendingKey(signupId)) : null;
    let pending = null;
    try { pending = raw ? JSON.parse(raw) : null; } catch { pending = null; }

    const cleanEmail = typeof email === 'string' ? email.trim().toLowerCase() : '';
    if (!pending || (cleanEmail && pending.email !== cleanEmail)) {
      throw httpError(400, 'This code has expired. Please register again to get a new one.', 'SIGNUP_EXPIRED');
    }

    if (pending.attempts >= SIGNUP_MAX_ATTEMPTS) {
      await store.del(pendingKey(signupId)).catch(() => {});
      throw httpError(429, 'Too many wrong codes. Please register again to get a new one.', 'SIGNUP_LOCKED');
    }

    const cleanCode = String(code ?? '').replace(/\s+/g, '');
    if (!/^\d{6}$/.test(cleanCode) || !sameDigest(codeDigest(signupId, cleanCode), pending.codeDigest)) {
      pending.attempts += 1;
      const ttl = await store.ttl(pendingKey(signupId)).catch(() => SIGNUP_TTL_SECONDS);
      if (pending.attempts >= SIGNUP_MAX_ATTEMPTS) {
        await store.del(pendingKey(signupId)).catch(() => {});
        throw httpError(429, 'Too many wrong codes. Please register again to get a new one.', 'SIGNUP_LOCKED');
      }
      await store.set(pendingKey(signupId), JSON.stringify(pending), 'EX', ttl > 0 ? ttl : SIGNUP_TTL_SECONDS);
      const left = SIGNUP_MAX_ATTEMPTS - pending.attempts;
      throw httpError(400, `That code is not right. ${left} ${left === 1 ? 'try' : 'tries'} left.`, 'SIGNUP_BAD_CODE');
    }

    // Single use: remove it before creating the account.
    await store.del(pendingKey(signupId));
    return quizService.registerUser({
      fullName: pending.fullName,
      email: pending.email,
      passwordHash: pending.passwordHash,
      salt: pending.salt,
      role: 'user',
    });
  },
};
