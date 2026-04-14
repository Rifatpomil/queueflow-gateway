'use strict'

const Fastify = require('fastify')
const proxy = require('@fastify/http-proxy')
const config = require('./config')
const { register, rateLimitRejections, tokensCounter, queueWait } = require('./metrics')
const { lookupApiKey } = require('./auth')
const { consume } = require('./limiter')
const { enqueueAndWait } = require('./queue')
const { countMessageTokens } = require('./tokens')

const QUEUE_TIMEOUT_MS = Number(process.env.QUEUE_TIMEOUT_MS || 30_000)

async function build () {
  const app = Fastify({ logger: { level: config.logLevel } })

  app.get('/', async () => ({
    service: 'queueflow-gateway',
    status: 'online',
    endpoints: { proxy: '/v1', metrics: '/metrics', health: '/healthz' }
  }))

  app.get('/healthz', async () => ({ ok: true }))

  app.get('/metrics', async (_req, reply) => {
    reply.header('Content-Type', register.contentType)
    return register.metrics()
  })

  app.register(proxy, {
    upstream: config.upstreamUrl,
    prefix: '/v1',
    proxyPayloads: false,
    preHandler: async (request, reply) => {
      const auth = request.headers.authorization
      if (!auth || !auth.startsWith('Bearer qf_')) {
        return reply.code(401).send({ error: 'missing_or_invalid_api_key' })
      }
      const keyString = auth.slice('Bearer '.length)
      const apiKey = await lookupApiKey(keyString)
      if (!apiKey) return reply.code(401).send({ error: 'unknown_api_key' })
      request.qf = { apiKey, promptTokens: 0 }

      let promptTokens = 0
      const model = request.body?.model || 'gpt-4o-mini'
      if (request.url.includes('/chat/completions') && Array.isArray(request.body?.messages)) {
        promptTokens = countMessageTokens(request.body.messages, model)
        request.qf.promptTokens = promptTokens
        tokensCounter.inc({ model, direction: 'in' }, promptTokens)
      }

      const tokensToReserve = Math.max(1, promptTokens)
      const { allowed, remaining, retryAfterMs } = await consume(apiKey.id, tokensToReserve, apiKey.tpmLimit)
      reply.header('x-ratelimit-limit', apiKey.tpmLimit)
      reply.header('x-ratelimit-remaining', Math.max(0, remaining))
      if (!allowed) {
        if (apiKey.priorityQueue) {
          const r = await enqueueAndWait({
            apiKeyId: apiKey.id,
            tokens: tokensToReserve,
            capacity: apiKey.tpmLimit,
            priority: apiKey.priority,
            timeoutMs: QUEUE_TIMEOUT_MS
          })
          queueWait.observe({ priority: String(apiKey.priority) }, r.waitMs)
          reply.header('x-queue-wait-ms', r.waitMs)
          if (!r.allowed) {
            rateLimitRejections.inc({ api_key_id: apiKey.id })
            return reply.code(504).send({ error: 'queue_timeout', waitedMs: r.waitMs })
          }
          request.qf.queueWaitMs = r.waitMs
        } else {
          rateLimitRejections.inc({ api_key_id: apiKey.id })
          reply.header('retry-after-ms', retryAfterMs)
          return reply.code(429).send({
            error: 'rate_limit_exceeded',
            retryAfterMs,
            remaining
          })
        }
      }

      if (config.openaiApiKey) {
        request.headers.authorization = `Bearer ${config.openaiApiKey}`
      }
    }
  })

  return app
}

async function start () {
  const app = await build()
  try {
    await app.listen({ port: config.port, host: config.host })
  } catch (err) {
    app.log.error(err)
    process.exit(1)
  }
}

if (require.main === module) start()

module.exports = { build }
