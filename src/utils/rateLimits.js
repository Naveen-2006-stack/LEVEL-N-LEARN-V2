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

/**
 * Limits are PER CLIENT IP (or per user for AI generation). Campus Wi-Fi puts a
 * whole classroom behind one NAT IP, so join/answer limits are deliberately
 * generous; auth and AI limits are the strict ones.
 */
export const rateLimits = {
  global: { max: envInt('RATE_LIMIT_MAX', 600) * (config.isProd ? 1 : 5), timeWindow: '1 minute' },
  auth: limit(envInt('RATE_LIMIT_AUTH_MAX', 20)),
  join: limit(envInt('RATE_LIMIT_JOIN_MAX', 120)),
  gameplay: limit(envInt('RATE_LIMIT_GAMEPLAY_MAX', 300)),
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
