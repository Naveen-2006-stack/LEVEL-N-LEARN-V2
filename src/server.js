import Fastify from 'fastify';
import fastifyCors from '@fastify/cors';
import fastifyHelmet from '@fastify/helmet';
import fastifyRateLimit from '@fastify/rate-limit';
import fastifyStatic from '@fastify/static';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import { config } from './config/env.js';
import { supabase } from './config/supabase.js';
import { quizRoutes } from './routes/quizRoutes.js';
import { bankRoutes } from './routes/bankRoutes.js';
import { uploadRoutes } from './routes/uploadRoutes.js';
import { adminRoutes } from './routes/adminRoutes.js';
import { gameRoutes } from './routes/gameRoutes.js';
import { reportRoutes } from './routes/reportRoutes.js';
import { checkRedisHealth, closeRedis, redisReady, getLiveRedisClient } from './config/redis.js';
import { progressRoutes } from './routes/progressRoutes.js';
import { assignmentRoutes } from './routes/assignmentRoutes.js';
import { cronRoutes } from './routes/cronRoutes.js';
import { rateLimits } from './utils/rateLimits.js';
import { initServerSentry, captureServerError, monitoringCsp } from './utils/observability.js';

await initServerSentry();
const extraCsp = monitoringCsp();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Never log credentials: strip auth headers/cookies and ?token= query values.
const redactUrl = (url = '') => url.replace(/([?&](?:token|key|apikey|api_key|access_token)=)[^&]*/gi, '$1[REDACTED]');

// 1. Initialize Fastify Server
const server = Fastify({
  logger: {
    level: config.logLevel,
    redact: {
      paths: ['req.headers.authorization', 'req.headers.cookie', 'res.headers["set-cookie"]'],
      censor: '[REDACTED]',
    },
    serializers: {
      req(req) {
        return { method: req.method, url: redactUrl(req.url), host: req.headers?.host, remoteAddress: req.ip };
      },
    },
  },
  bodyLimit: 1024 * 1024, // 1 MiB: largest legitimate payload is a ~100-question quiz
  requestTimeout: 30000,
  connectionTimeout: 35000,
  trustProxy: config.trustProxy, // required for correct client IPs behind Vercel / a load balancer
});

// 2. Security plugins
// Helmet: the API returns JSON only, so a locked-down CSP is correct here. The
// SPA's CSP (Google Fonts, Supabase) is sent by Vercel via vercel.json
// headers, or by the static handler below when self-hosting.
await server.register(fastifyHelmet, {
  contentSecurityPolicy: false,
  crossOriginResourcePolicy: { policy: 'cross-origin' }, // API is fetched cross-origin by the SPA
  hsts: config.isProd ? undefined : false,
});

const supabaseOrigin = (() => { try { return new URL(config.supabase.url).origin; } catch { return ''; } })();
const spaCsp = [
  "default-src 'self'",
  `script-src 'self' ${extraCsp.script.join(' ')}`.trim(),
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' https://fonts.gstatic.com data:",
  "img-src 'self' data: blob: https:",
  `connect-src 'self' ${supabaseOrigin} ${supabaseOrigin.replace(/^http/, 'ws')} https://*.supabase.co wss://*.supabase.co ${extraCsp.connect.join(' ')}`.replace(/\s+/g, ' '),
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "object-src 'none'",
].join('; ');

server.addHook('onSend', async (request, reply, payload) => {
  const url = request.raw.url || '';
  const isApi = url.startsWith('/api') || url.startsWith('/health');
  reply.header('Content-Security-Policy', isApi ? "default-src 'none'; frame-ancestors 'none'" : spaCsp);
  reply.header('Cache-Control', isApi ? 'no-store' : reply.getHeader('cache-control') || 'no-cache');

  // Never leak internals (Supabase/driver messages, stack text) on 5xx in production.
  if (config.isProd && reply.statusCode === 500 && typeof payload === 'string' && payload.startsWith('{')) {
    try {
      const body = JSON.parse(payload);
      if (body && typeof body.error === 'string') {
        request.log.error({ originalError: body.error, url: redactUrl(url) }, 'Sanitized 5xx response');
        return JSON.stringify({ success: false, error: 'Internal server error', code: body.code || 'INTERNAL_ERROR' });
      }
    } catch { /* not JSON: leave as is */ }
  }
  return payload;
});

// CORS: explicit allowlist (APP_URL + ALLOWED_ORIGINS, plus localhost in
// development). Auth uses Bearer tokens, so credentialed CORS is NOT enabled
// and a wildcard can never be combined with credentials.
const localOrigin = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/;
await server.register(fastifyCors, {
  origin(origin, cb) {
    if (!origin) return cb(null, true); // same-origin / curl / server-to-server
    if (config.allowedOrigins.includes(origin.replace(/\/+$/, ''))) return cb(null, true);
    if (!config.isProd && localOrigin.test(origin)) return cb(null, true);
    return cb(null, false);
  },
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization'],
  credentials: false,
  maxAge: 600,
});

// Rate limiting. In production, when hosted Redis is reachable, counters live in
// Redis so limits are global across serverless instances; otherwise (or in dev)
// each instance keeps its own in-memory counters. Per-route overrides live in
// routes via `config.rateLimit`.
if (config.isProd) await Promise.race([redisReady, new Promise((r) => setTimeout(r, 5000))]);
const rateLimitRedis = config.isProd ? getLiveRedisClient() : null;
await server.register(fastifyRateLimit, {
  global: true,
  ...rateLimits.global,
  ...(rateLimitRedis ? { redis: rateLimitRedis, nameSpace: 'lnl:ratelimit:', skipOnError: true } : {}),
  errorResponseBuilder: (request, context) => {
    const err = new Error(`Too many requests. Please retry in ${context.after}.`);
    err.statusCode = 429;
    err.code = 'RATE_LIMITED';
    return err;
  },
});

// ---- Health ----------------------------------------------------------------
// Supabase reachability probe: short timeout, cached briefly so health checks
// stay fast and cannot be used to hammer the upstream. Never returns secrets.
const SUPABASE_PROBE_TIMEOUT_MS = 1500;
const SUPABASE_PROBE_TTL_MS = 10000;
let supabaseProbe = { at: 0, result: null };

async function checkSupabaseHealth() {
  if (supabaseProbe.result && Date.now() - supabaseProbe.at < SUPABASE_PROBE_TTL_MS) return supabaseProbe.result;
  let result;
  if (!supabaseOrigin || /placeholder/i.test(config.supabase.url)) {
    result = { status: 'unconfigured' };
  } else {
    const started = Date.now();
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), SUPABASE_PROBE_TIMEOUT_MS);
    try {
      // Any HTTP response (even 401/404) proves the project host is reachable.
      const res = await fetch(`${supabaseOrigin}/auth/v1/health`, { signal: ctrl.signal });
      result = res.status < 500
        ? { status: 'reachable', latencyMs: Date.now() - started }
        : { status: 'degraded', httpStatus: res.status };
    } catch (e) {
      result = { status: 'unreachable', error: e.name === 'AbortError' ? 'timeout' : 'network error' };
    } finally {
      clearTimeout(timer);
    }
  }
  supabaseProbe = { at: Date.now(), result };
  return result;
}

async function dependencyReport() {
  const [redisHealth, supabaseHealth] = await Promise.all([
    checkRedisHealth().catch(() => ({ status: 'unhealthy' })),
    checkSupabaseHealth().catch(() => ({ status: 'unreachable' })),
  ]);
  const redisOk = redisHealth.status === 'connected' || redisHealth.status === 'connected-mock';
  const supabaseOk = supabaseHealth.status === 'reachable';
  const ok = redisOk && supabaseOk;
  return {
    ok,
    body: {
      status: ok ? 'ok' : 'degraded',
      uptimeSeconds: Math.round(process.uptime()),
      timestamp: new Date().toISOString(),
      dependencies: {
        redis: { status: redisHealth.status, engine: redisHealth.engine, latencyMs: redisHealth.latencyMs },
        supabase: supabaseHealth,
      },
    },
  };
}

const healthRate = { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } };
// Liveness: the process is up. No dependency checks.
server.get('/health/live', healthRate, async () => ({ status: 'ok', uptimeSeconds: Math.round(process.uptime()) }));
// Readiness: 503 when Redis or Supabase is unreachable.
server.get('/health/ready', healthRate, async (request, reply) => {
  const { ok, body } = await dependencyReport();
  return reply.code(ok ? 200 : 503).send(body);
});
// Backwards compatible health endpoint: always 200 (uptime pings / the e2e
// webServer check keep working); "status" reflects dependency state.
server.get('/health', healthRate, async () => (await dependencyReport()).body);

// Static SPA (self-hosted): serve ./dist when it has been built. On Vercel the
// CDN serves the SPA instead and this is skipped.
const distDir = path.resolve(__dirname, '../dist');
const hasStatic = fs.existsSync(path.join(distDir, 'index.html'));
if (hasStatic) {
  await server.register(fastifyStatic, { root: distDir, wildcard: false, index: ['index.html'] });
}

// 5. Central error + 404 handling. Shape: { success:false, error:<message>, code:<CODE> }
// (`error` stays a string for compatibility with the existing frontend/tests.)
const CODE_BY_STATUS = {
  400: 'BAD_REQUEST', 401: 'UNAUTHORIZED', 403: 'FORBIDDEN', 404: 'NOT_FOUND', 405: 'METHOD_NOT_ALLOWED',
  409: 'CONFLICT', 410: 'GONE', 413: 'PAYLOAD_TOO_LARGE', 415: 'UNSUPPORTED_MEDIA_TYPE', 429: 'RATE_LIMITED',
};

server.setErrorHandler((err, request, reply) => {
  let status = err.statusCode && err.statusCode >= 400 ? err.statusCode : 500;
  if (err.validation) status = 400;
  const code = err.code && !err.code.startsWith('FST_') && /^[A-Z_]+$/.test(err.code) ? err.code : (CODE_BY_STATUS[status] || (status >= 500 ? 'INTERNAL_ERROR' : 'BAD_REQUEST'));

  if (status >= 500) {
    captureServerError(err);
    request.log.error({ err: { message: err.message, stack: config.isProd ? undefined : err.stack }, url: redactUrl(request.raw.url) }, 'Unhandled request error');
  }
  const message = status >= 500 && config.isProd ? 'Internal server error' : err.message;
  reply.code(status).send({ success: false, error: message, code });
});

server.setNotFoundHandler((request, reply) => {
  const url = request.raw.url || '';
  const wantsApi = url.startsWith('/api') || url.startsWith('/health');
  if (!wantsApi && hasStatic && request.method === 'GET') {
    // SPA fallback for client-side routes
    return reply.type('text/html').sendFile('index.html');
  }
  return reply.code(404).send({ success: false, error: 'Resource not found', code: 'NOT_FOUND' });
});

// 4. REST API Routes
await server.register(quizRoutes, { prefix: '/api' });
await server.register(bankRoutes, { prefix: '/api' });
await server.register(uploadRoutes, { prefix: '/api' });
await server.register(adminRoutes, { prefix: '/api' });
await server.register(gameRoutes, { prefix: '/api' });
await server.register(reportRoutes, { prefix: '/api' });
await server.register(progressRoutes, { prefix: '/api' });
await server.register(assignmentRoutes, { prefix: '/api' });
await server.register(cronRoutes, { prefix: '/api' });

// 6. Start server (only when run directly / self-hosted; Vercel imports the handler below)
let shuttingDown = false;
async function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  server.log.warn(`${signal} received, shutting down gracefully`);
  const force = setTimeout(() => process.exit(1), 10000);
  force.unref();
  try {
    await server.close();
    await closeRedis();
    process.exit(0);
  } catch (e) {
    console.error('[Shutdown] error:', e.message);
    process.exit(1);
  }
}

const startServer = async () => {
  try {
    if (config.isProd) await Promise.race([redisReady, new Promise((r) => setTimeout(r, 8000))]);
    await server.listen({ port: config.port, host: config.host });
    console.log(`LevelNLearn V2 server listening on ${config.host}:${config.port} (${config.nodeEnv})`);
    process.on('SIGTERM', () => shutdown('SIGTERM'));
    process.on('SIGINT', () => shutdown('SIGINT'));
  } catch (err) {
    server.log.error(err);
    process.exit(1);
  }
};

process.on('unhandledRejection', (reason) => {
  console.error('[unhandledRejection]', reason instanceof Error ? reason.message : reason);
});

if (!process.env.VERCEL) {
  startServer();
}

// Vercel serverless entry (api/server.js re-exports this)
export default async function (req, res) {
  if (config.isProd) await Promise.race([redisReady, new Promise((r) => setTimeout(r, 8000))]);
  await server.ready();
  server.server.emit('request', req, res);
}
