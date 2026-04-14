# Architecture

## Request path

```
client
  │  Authorization: Bearer qf_...
  ▼
┌─────────────────────── queueflow-gateway ───────────────────────┐
│                                                                 │
│  preHandler                                                     │
│   ├─ auth         (Postgres: ApiKey lookup)                     │
│   ├─ token count  (tiktoken on request body)                    │
│   ├─ limiter      (Redis Lua: sliding-window token bucket)      │
│   │     ├─ allowed  → continue                                  │
│   │     └─ blocked  → BullMQ priority queue, await drain        │
│   └─ header rewrite (swap qf_ key for upstream OPENAI_API_KEY)  │
│                                                                 │
│  @fastify/http-proxy                                            │
│   └─ streams request body upstream                              │
│                                                                 │
│  onResponse                                                     │
│   └─ SSE interceptor (Transform stream)                         │
│        ├─ parses data: frames                                   │
│        ├─ counts completion tokens via tiktoken                 │
│        ├─ pipes bytes through to client unchanged               │
│        └─ on 'end': RequestLog row + Prom metrics               │
│                                                                 │
└─────────────────────────────────────────────────────────────────┘
     │
     ▼
OpenAI (or any OpenAI-compatible upstream)
```

## Where state lives

| State                   | Store         | Why                                               |
| ----------------------- | ------------- | ------------------------------------------------- |
| API keys, limits        | Postgres      | Durable, relational, rarely written               |
| Token-bucket counters   | Redis         | Sub-ms atomic INCR, TTL handles window expiry     |
| Priority queue          | Redis (BullMQ)| Persistent, priority-ordered, multi-worker safe   |
| Usage logs              | Postgres      | Queryable for billing / dashboards                |
| Live metrics            | In-process    | Scraped by Prometheus on `/metrics`               |

## Failure modes (what breaks, what happens)

- **Redis down** — limiter fails closed or open? Fails **open** with a logged warning: a degraded gateway that still forwards traffic beats a total outage. Queue path is unavailable; over-limit requests 503 instead of queueing.
- **Postgres down** — auth fails (no key lookup), so new requests 503. Usage logging is best-effort and async; failures are logged but never block the response.
- **Upstream (OpenAI) down** — `@fastify/reply-from` surfaces the error; the SSE interceptor never fires; we emit a Prom counter and propagate the upstream status code.
- **Client disconnects mid-stream** — the Transform stream receives `close`; we flush whatever token count we have and write the partial log with a `client_abort` status.
- **Queue backlog grows unbounded** — BullMQ has `maxJobs` per key; over-backlog requests 429 immediately. This is backpressure, not a bug.

## Non-goals (today)

- Multi-region. One Redis, one Postgres, one gateway process is fine for MVP.
- Billing. `RequestLog` is the source of truth; billing is someone else's job.
- Request retries on upstream 5xx. Callers retry; the gateway doesn't hide upstream errors.
