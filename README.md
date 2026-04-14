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
- [ ] **M2** — Redis Lua token-bucket limiter + API-key auth.
- [ ] **M3** — BullMQ priority queue for over-limit requests.
- [ ] **M4** — SSE interceptor with real tiktoken accounting + per-request DB log.
- [ ] **M5** — Prometheus histograms populated + structured request-ID logging.
- [ ] **M6** — Dashboard + semantic cache (pgvector).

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
