# queueflow-gateway

An AI gateway that sits in front of OpenAI-compatible APIs and adds the pieces you actually need to run LLM traffic in production:

- **Token-aware rate limiting** — Redis-backed sliding-window token bucket per API key (tokens-per-minute, not requests-per-minute), enforced by a Lua script for atomicity.
- **Priority queueing** — BullMQ queue holds over-limit requests and drains them by API-key priority instead of 429'ing.
- **SSE token accounting** — streams the upstream response back to the client while counting completion tokens via `tiktoken`, then batches usage writes to Postgres.
- **Prometheus metrics + live dashboard** — latency histograms, queue wait, tokens in/out, rate-limit rejections, served at `/metrics` and a single-page dashboard at `/dashboard`.
- **Graceful degradation** — if Redis is unreachable the limiter fails open with a logged warning rather than taking the gateway offline.

Built on top of [`@fastify/http-proxy`](https://github.com/fastify/fastify-http-proxy) as an npm dependency. The reverse-proxy transport is the official Fastify plugin; the gateway logic around it (auth, limiter, queue, interceptor, dashboard, metrics, schema) is this project.

## Benchmark

Against a fake upstream, single-node (Fastify + local Redis + local Postgres + batched DB writes):

```
duration=10s  connections=50
req/s    avg=1378   max=1701
latency  p50=31ms   p99=74ms   max=438ms
2xx=13781  non-2xx=0  errors=0
```

Reproduce: `node loadtest/bench.js` (with docker-compose up and the DB seeded).

## Status

- [x] **M1** — Repo skeleton, docker-compose (Postgres + Redis), Prisma schema, Fastify boot, `/metrics` and `/healthz`, proxy wired to upstream.
- [x] **M2** — Redis Lua token-bucket limiter + API-key auth. ([loadtest/m2-limiter.js](loadtest/m2-limiter.js))
- [x] **M3** — BullMQ priority queue for over-limit requests. ([loadtest/m3-queue.js](loadtest/m3-queue.js))
- [x] **M4** — SSE interceptor with real tiktoken accounting + batched per-request DB log. ([loadtest/m4-interceptor.js](loadtest/m4-interceptor.js))
- [x] **M5** — Prometheus histograms populated + `x-request-id` propagation. ([loadtest/m5-metrics.js](loadtest/m5-metrics.js))
- [x] **Dashboard** — single-page live dashboard at `/dashboard` driven by `/stats` + `/metrics`.
- [x] **Chaos** — limiter fail-open under Redis outage, verified in CI. ([loadtest/chaos-redis.js](loadtest/chaos-redis.js))
- [x] **CI** — GitHub Actions runs all tests + benchmark on every push. ([.github/workflows/ci.yml](.github/workflows/ci.yml))
- [ ] **Stretch** — semantic cache with pgvector + real embeddings.

## Run locally

```bash
cp .env.example .env
docker compose up -d
npm install
npx prisma migrate deploy
node prisma/seed.js
npm run dev
```

Then:

- `http://localhost:3001/dashboard` — live dashboard
- `http://localhost:3001/metrics` — Prometheus scrape target
- `http://localhost:3001/healthz` — liveness
- POST `http://localhost:3001/v1/chat/completions` — proxied to the upstream, with `Authorization: Bearer qf_dev_pro` (or `qf_dev_free`, `qf_dev_queued`)

## Verifying the whole thing

```bash
node loadtest/m2-limiter.js      # bucket enforcement under 40-way concurrency
node loadtest/m3-queue.js        # priority queue absorbs over-limit traffic
node loadtest/m4-interceptor.js  # SSE + non-stream token counting + DB logs
node loadtest/m5-metrics.js      # /metrics reflects traffic, request-id propagates
node loadtest/chaos-redis.js     # limiter fails open when Redis is down
node loadtest/bench.js           # autocannon throughput bench
```

Each script prints `PASS` or `FAIL` and exits with the matching code. CI runs all of them.

## Architecture

See [ARCHITECTURE.md](./ARCHITECTURE.md) — request path, state ownership, failure modes.

## License

MIT
