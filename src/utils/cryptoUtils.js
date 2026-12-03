import crypto from 'crypto';
import { config } from '../config/env.js';

// Session tokens are HMAC-signed with JWT_SECRET. In production config/env.js
// refuses to start without it. Outside production, a per-process random secret
// is derived from the (server-only) service role key, else random per process,
// rather than any constant that is public in the repo.
const SECRET = config.jwtSecret
  || (process.env.SUPABASE_SERVICE_ROLE_KEY
    ? crypto.createHash('sha256').update(`levelnlearn-session:${process.env.SUPABASE_SERVICE_ROLE_KEY}`).digest('hex')
    : crypto.randomBytes(48).toString('hex'));
const ITERATIONS = 100000;
const KEY_LEN = 64;
const DIGEST = 'sha512';

/**
 * Hashes a plaintext password with a cryptographically secure random salt (or optional fixed salt for seed fixtures).
 * @param {string} password 
 * @param {string} [customSalt]
 * @returns {{ hash: string, salt: string }}
 */
export function hashPassword(password, customSalt = null) {
  if (!password || typeof password !== 'string') {
    throw new Error('Valid password string is required for hashing');
  }
  const salt = customSalt || crypto.randomBytes(16).toString('hex');
  const hash = crypto.pbkdf2Sync(password, salt, ITERATIONS, KEY_LEN, DIGEST).toString('hex');
  return { hash, salt };
}

/**
 * Securely verifies a plaintext password against a stored hash and salt using constant-time comparison.
 * @param {string} password 
 * @param {string} storedHash 
 * @param {string} storedSalt 
 * @returns {boolean}
 */
export function verifyPassword(password, storedHash, storedSalt) {
  if (!password || !storedHash || !storedSalt) {
    return false;
  }
  try {
    const hash = crypto.pbkdf2Sync(password, storedSalt, ITERATIONS, KEY_LEN, DIGEST).toString('hex');
    const hashBuffer = Buffer.from(hash, 'hex');
    const storedHashBuffer = Buffer.from(storedHash, 'hex');
    if (hashBuffer.length !== storedHashBuffer.length) {
      return false;
    }
    return crypto.timingSafeEqual(hashBuffer, storedHashBuffer);
  } catch (e) {
    return false;
  }
}

/**
 * Signs an HMAC-SHA256 authenticated session token.
 * @param {object} payload 
 * @returns {string}
 */
export function signAuthToken(payload) {
  const tokenPayload = {
    ...payload,
    iat: Date.now(),
    exp: Date.now() + (24 * 60 * 60 * 1000), // 24-hour expiration
  };
  const data = Buffer.from(JSON.stringify(tokenPayload)).toString('base64');
  const signature = crypto.createHmac('sha256', SECRET).update(data).digest('base64');
  return `${data}.${signature}`;
}

/**
 * Verifies and decodes a LevelNLearn session token (`data.signature`, HMAC-SHA256).
 * Any other token shape is rejected: unsigned or unverified JWTs must never be
 * trusted, because anyone can write a payload claiming to be super_admin.
 * @param {string} token
 * @returns {object|null}
 */
export function verifyAuthToken(token) {
  try {
    if (!token || typeof token !== 'string') return null;
    const parts = token.split('.');
    if (parts.length !== 2) return null;

    const [data, signature] = parts;
    const expectedSignature = crypto.createHmac('sha256', SECRET).update(data).digest('base64');
    const sigBuffer = Buffer.from(signature);
    const expectedBuffer = Buffer.from(expectedSignature);
    if (sigBuffer.length !== expectedBuffer.length || !crypto.timingSafeEqual(sigBuffer, expectedBuffer)) {
      return null;
    }

    const decoded = JSON.parse(Buffer.from(data, 'base64').toString('utf8'));
    if (decoded.exp && Date.now() > decoded.exp) {
      return null; // Expired token
    }
    return decoded;
  } catch (e) {
    return null;
  }
}

/** HMAC-SHA256 hex of the given parts under the server secret. Used to derive unguessable per-round shuffle seeds. */
export function hmacSeed(...parts) {
  return crypto.createHmac('sha256', SECRET).update(parts.join(':')).digest('hex');
}
