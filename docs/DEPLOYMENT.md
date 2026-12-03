# Deployment

## Architecture
- Frontend: Vite SPA (`npm run build` -> `dist/`), served by Vercel's CDN.
- Backend: Fastify (`src/server.js`), exported as a serverless function via `api/server.js`; also runs standalone with `npm start` (Node >= 20).
- State: Redis (live game rooms), Supabase Postgres via `service_role` (RLS on, no anon policies; browsers never query tables directly).
- Realtime: the server publishes events with Supabase Realtime broadcast over REST (channel `room:<PIN>`); clients subscribe from the browser. No WebSocket is held by the backend, so Vercel serverless works. The Vite `/ws` proxy is unused.

## Environment variables
See `.env.example`. Required in production (the server refuses to start otherwise): `JWT_SECRET` (>=32 chars), `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`. Also set `REDIS_URL` (use `rediss://`), `APP_URL` (also the CORS allowlist and reset-link base), optionally `ALLOWED_ORIGINS`, `GROQ_API_KEY`/`GEMINI_API_KEY`/`GROK_API_KEY`, email vars (`RESEND_API_KEY` or `SMTP_*`), and frontend `VITE_SUPABASE_URL`/`VITE_SUPABASE_PUBLISHABLE_KEY` (build time). Rate-limit tuning: `RATE_LIMIT_*`.

## Vercel
1. Import the repo; framework Vite; build `npm run build`, output `dist` (already in `vercel.json`).
2. Add the env vars above for Production (and Preview).
3. `vercel.json` rewrites `/api/*` and `/health*` to `api/server.js` (maxDuration 60s, needed for sequential LLM fallbacks) and everything else to the SPA. Security headers + CSP for the SPA are set there (allows Google Fonts and Supabase; `script-src 'self'` only, with no inline scripts and no third-party script CDNs; `style-src` keeps `'unsafe-inline'` for React inline styles).
4. Redis must be a hosted instance (Upstash, Redis Cloud, ...). In production there is NO in-memory fallback: without Redis, game endpoints return 500 and `/health/ready` returns 503.

## Limits and caveats
- Rate limiting uses a per-instance in-memory store, so on serverless the effective limit is per warm instance (soft). For a hard global limit, back it with Redis.
- Disk caches in `quizService` (JSON files) are not durable on Vercel's read-only/ephemeral filesystem; Supabase is the source of truth.
- Question timer: server-side 20s window + 3s latency grace; late answers get 409.
- Health: `/health/live` (liveness), `/health/ready` (503 if Redis or Supabase down), `/health` (always 200, reports status). No secrets are exposed.

## Security notes
- Tokens are HMAC-signed with `JWT_SECRET`; rotate by changing it (invalidates sessions).
- CORS is an explicit allowlist; no wildcard, no credentialed CORS (Bearer tokens).
- API responses carry strict CSP/helmet headers; 5xx bodies are sanitized in production; auth headers and `?token=` are redacted from logs.
- Request bodies are limited to 1 MiB and validated with zod.
- Shutdown: SIGTERM/SIGINT close Fastify and Redis (self-hosted).
