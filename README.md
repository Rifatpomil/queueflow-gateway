# queueflow-gateway

An AI gateway that sits in front of OpenAI-compatible APIs and adds the pieces you actually need to run LLM traffic in production:

- **Token-aware rate limiting** — Redis-backed sliding-window token bucket per API key (tokens-per-minute, not requests-per-minute).
- **Priority queueing** — BullMQ queue holds over-limit requests and drains them by API-key priority instead of 429'ing.
- **SSE token accounting** — streams the upstream response back to the client while counting completion tokens via `tiktoken`, then writes usage to Postgres.
- **Prometheus metrics** — latency, queue wait, tokens in/out, rate-limit rejections.

Built on top of [`@fastify/http-proxy`](https://github.com/fastify/fastify-http-proxy) — the core reverse-proxy transport is the official Fastify plugin; the gateway logic on top (auth, limiter, queue, interceptor, metrics, schema) is this project.

## Status

Work in progress. Milestones:

- [x] **M1** — Repo skeleton, docker-compose (Postgres + Redis), Prisma schema, Fastify boot, `/metrics` and `/healthz`, proxy wired to upstream.
- [x] **M2** — Redis Lua token-bucket limiter + API-key auth. ([loadtest/m2-limiter.js](loadtest/m2-limiter.js))
- [x] **M3** — BullMQ priority queue for over-limit requests. ([loadtest/m3-queue.js](loadtest/m3-queue.js))
- [x] **M4** — SSE interceptor with real tiktoken accounting + per-request DB log. ([loadtest/m4-interceptor.js](loadtest/m4-interceptor.js))
- [x] **M5** — Prometheus histograms populated + `x-request-id` propagation. ([loadtest/m5-metrics.js](loadtest/m5-metrics.js))
- [ ] **M6 (stretch)** — Dashboard + semantic cache (pgvector).

## Verifying the whole thing

With docker-compose up, Prisma migrated, and the gateway seeded:

```bash
node loadtest/m2-limiter.js      # bucket enforcement under 40-way concurrency
node loadtest/m3-queue.js        # priority queue absorbs over-limit traffic
node loadtest/m4-interceptor.js  # SSE + non-stream token counting + DB logs
node loadtest/m5-metrics.js      # /metrics reflects traffic, request-id propagates
```

Each script prints `PASS` or `FAIL` and exits with the matching code.

## Run locally

```bash
cp .env.example .env
docker compose up -d
npm install
npm run prisma:generate
npm run prisma:migrate -- --name init
npm run dev
```

Then:

```bash
curl http://localhost:3001/healthz
curl http://localhost:3001/metrics
```

## Architecture

See [ARCHITECTURE.md](./ARCHITECTURE.md).

## License

MIT
