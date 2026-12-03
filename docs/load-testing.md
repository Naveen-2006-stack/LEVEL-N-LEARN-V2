# Load testing a 300-student room

`scripts/load/room-300.js` simulates one live room: a host, N players joining (staggered), and every player answering each question with random jitter. It uses only Node 20+ `fetch`.

## Run

```bash
# 1. start the server (JWT_SECRET must match what the script uses)
JWT_SECRET=some-long-secret-at-least-32-chars PORT=4000 node src/server.js

# 2. run the test (defaults: 300 players, 5 questions, http://localhost:4000)
JWT_SECRET=some-long-secret-at-least-32-chars node scripts/load/room-300.js
node scripts/load/room-300.js --players 300 --questions 5 --join-window 20 \
     --answer-min 200 --answer-max 6000 --json results.json
```

Host identity: set `LOAD_HOST_EMAIL` + `LOAD_HOST_PASSWORD` (or `LOAD_HOST_TOKEN`). With none set and a localhost target, the script mints a dev host token using the same `JWT_SECRET`. If quiz creation fails locally (no Supabase) it falls back to the built-in 2-question demo quiz.

The script **refuses non-localhost URLs** unless `--i-know-this-is-prod` is passed. Do not point it at the real deployment during a class.

## Reading the results

Per endpoint: request count, error rate, and p50/p95/p99/max latency in ms, plus error counts by HTTP status (`429` = rate limited, `timeout`/`neterr` = server did not answer). A JSON summary is printed (and written with `--json`).

- `join`/`validate-pin`: p95 should be well under 500 ms; any `429` means the per-IP join limit is too low.
- `submit`: this endpoint also fans out two Supabase realtime broadcasts. Locally, with no reachable Supabase, each broadcast waits up to its 4 s timeout, so p50 is about 6 s. That is an artefact of the offline environment, not of the app. Run against a real project for meaningful numbers.
- The exit code is non-zero if any request errored.

Reference run (local, in-memory Redis, Supabase unreachable, 300 players, 2 questions): `validate-pin` p50 2 ms / p99 8 ms, `join` p50 5 ms / p99 19 ms, 0 errors across 1,200 requests; `submit` p50 6.2 s (broadcast timeouts, see above), 0 errors.

## Tuning `src/utils/rateLimits.js`

Outside production all limits are multiplied by 20, so a local run will not show throttling. To test production limits, run the server with `NODE_ENV=production` plus the required secrets.

| Route | Key | Default (per minute) | Env |
|---|---|---|---|
| `/sessions/validate-pin`, `/game/join` | client IP | 900 | `RATE_LIMIT_JOIN_MAX` |
| `/game/submit`, `/game/host-action`, `/game/end`, `/game/violation` | player token (room + player), IP only if no valid token | 300 per player, 3000 per IP | `RATE_LIMIT_GAMEPLAY_MAX`, `RATE_LIMIT_GAMEPLAY_IP_MAX` |
| global | IP | 600 | `RATE_LIMIT_MAX` |

**Campus NAT:** 300 students behind one IP each make a `validate-pin` and a `join` call, about 600 requests in the join window, which the old default of 120 per IP would have throttled. Gameplay routes were already keyed by player token, so they never share a bucket. The join default was raised to 900 per IP. `/game/join` has no token yet (the player is not authenticated), so it cannot be keyed per player; the trade-off is a weaker brute-force guard on 6-digit PINs (about 1,100 minutes to enumerate from one IP at the limit).

If a run shows `429` on an endpoint, raise the matching env var rather than editing code. If you see `timeout` on `submit` with a real Supabase, the broadcast fan-out is the bottleneck, not the rate limit.
