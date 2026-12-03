import { config } from '../config/env.js';
import { verifyAuthToken } from './cryptoUtils.js';

// Outside production, limits are relaxed 20x so the e2e suites (which log in
// and join hundreds of times from one IP) do not trip them.
const mult = config.isProd ? 1 : 20;
const envInt = (name, fallback) => {
  const n = parseInt(process.env[name] || '', 10);
  return Number.isFinite(n) && n > 0 ? n : fallback;
};

const limit = (max, timeWindow = '1 minute') => ({ max: max * mult, timeWindow });
const perUserMax = envInt('RATE_LIMIT_GAMEPLAY_MAX', 300) * mult;
const ipCeiling = envInt('RATE_LIMIT_GAMEPLAY_IP_MAX', 3000) * mult;

/**
 * Limits are PER CLIENT IP (or per user for AI generation). Campus Wi-Fi puts a
 * whole classroom behind one NAT IP, so join/answer limits are deliberately
 * generous; auth and AI limits are the strict ones.
 */
export const rateLimits = {
  global: { max: envInt('RATE_LIMIT_MAX', 600) * (config.isProd ? 1 : 5), timeWindow: '1 minute' },
  auth: limit(envInt('RATE_LIMIT_AUTH_MAX', 20)),
  join: limit(envInt('RATE_LIMIT_JOIN_MAX', 900)),
  // PIN existence checks: enough for a 300-student lab behind one NAT, but lower than join to slow PIN enumeration.
  pinCheck: limit(envInt('RATE_LIMIT_PIN_CHECK_MAX', 400)),
  progress: limit(envInt('RATE_LIMIT_PROGRESS_MAX', 60)),
  // Gameplay is keyed per player/host + room (decoded from the signed token), so a
  // 300-student class behind one NAT does not share a bucket. Requests with no
  // valid token fall back to a generous per-IP ceiling. The token is in the body,
  // so the limit must run at preHandler (after body parsing).
  gameplay: {
    timeWindow: '1 minute',
    // Per authenticated player/host + room; generous per-IP ceiling for everything else.
    max: (request, key) => (String(key).startsWith('ip:') ? ipCeiling : perUserMax),
    hook: 'preHandler',
    keyGenerator(request) {
      const body = request.body || {};
      const header = request.headers?.authorization;
      const token = body.playerToken || body.token || (header && header.startsWith('Bearer ') ? header.slice(7) : null);
      const decoded = token ? verifyAuthToken(token) : null;
      if (decoded?.playerId) return `player:${decoded.roomPin}:${decoded.playerId}`;
      if (decoded?.userId) return `user:${decoded.userId}:${typeof body.roomPin === 'string' ? body.roomPin : ''}`;
      return `ip:${request.ip}`;
    },
  },

  // Question bank search / duplicate / share management: keyed per authenticated user.
  bank: {
    ...limit(envInt('RATE_LIMIT_BANK_MAX', 60)),
    keyGenerator(request) {
      const header = request.headers?.authorization;
      const token = header && header.startsWith('Bearer ') ? header.slice(7) : request.query?.token || request.body?.token;
      const decoded = verifyAuthToken(token);
      return decoded?.userId ? `bank:${decoded.userId}` : request.ip;
    },
  },

  // Question image uploads: per signed-in user (falls back to IP).
  upload: {
    ...limit(envInt('RATE_LIMIT_UPLOAD_MAX', 30)),
    keyGenerator(request) {
      const header = request.headers?.authorization;
      const decoded = header && header.startsWith('Bearer ') ? verifyAuthToken(header.slice(7)) : null;
      return decoded?.userId ? `upload:${decoded.userId}` : `upload-ip:${request.ip}`;
    },
  },

  // Self-paced homework: host management is modest, student play is per user (NAT-friendly).
  homeworkHost: limit(envInt('RATE_LIMIT_HOMEWORK_HOST_MAX', 60)),
  homeworkPlay: {
    timeWindow: '1 minute',
    max: (request, key) => (String(key).startsWith('ip:') ? ipCeiling : envInt('RATE_LIMIT_HOMEWORK_PLAY_MAX', 120) * mult),
    keyGenerator(request) {
      const header = request.headers?.authorization;
      const decoded = header && header.startsWith('Bearer ') ? verifyAuthToken(header.slice(7)) : null;
      return decoded?.userId ? `hw:${decoded.userId}` : `ip:${request.ip}`;
    },
  },

  admin: limit(envInt('RATE_LIMIT_ADMIN_MAX', 120)),

  // Feedback: per signed-in account (token in the Authorization header, readable
  // before the body is parsed), so one classroom NAT does not share a bucket.
  feedback: {
    ...limit(envInt('RATE_LIMIT_FEEDBACK_MAX', 5)),
    keyGenerator(request) {
      const header = request.headers?.authorization;
      const decoded = header && header.startsWith('Bearer ') ? verifyAuthToken(header.slice(7)) : null;
      return decoded?.userId ? `user:${decoded.userId}` : request.ip;
    },
  },

  generate: {
    ...limit(envInt('RATE_LIMIT_AI_MAX', 6)),
    // Key AI generation by authenticated user so one account cannot burn quota
    // by rotating IPs, and users behind one NAT do not starve each other.
    keyGenerator(request) {
      const header = request.headers?.authorization;
      const token = header && header.startsWith('Bearer ') ? header.slice(7) : request.body?.token;
      const decoded = verifyAuthToken(token);
      return decoded?.userId ? `user:${decoded.userId}` : request.ip;
    },
  },
};
