'use strict'

const Fastify = require('fastify')
const proxy = require('@fastify/http-proxy')
const config = require('./config')
const { register, rateLimitRejections, tokensCounter, queueWait } = require('./metrics')
const { lookupApiKey } = require('./auth')
const { consume } = require('./limiter')
const { enqueueAndWait } = require('./queue')
const { countMessageTokens, countString } = require('./tokens')
const { SSETokenStream } = require('./interceptor/sse')
const { writeLog } = require('./interceptor/log')
const { getStats } = require('./routes/stats')
const fs = require('node:fs')
const path = require('node:path')
const DASHBOARD_HTML = fs.readFileSync(path.join(__dirname, 'routes/dashboard.html'), 'utf8')

const QUEUE_TIMEOUT_MS = Number(process.env.QUEUE_TIMEOUT_MS || 30_000)

async function build () {
  const app = Fastify({ logger: { level: config.logLevel } })

  app.get('/', async () => ({
    service: 'queueflow-gateway',
    status: 'online',
    endpoints: { proxy: '/v1', metrics: '/metrics', health: '/healthz', dashboard: '/dashboard', stats: '/stats' }
  }))

  app.get('/healthz', async () => ({ ok: true }))

  app.get('/metrics', async (_req, reply) => {
    reply.header('Content-Type', register.contentType)
    return register.metrics()
  })

  app.get('/stats', async () => getStats())

  app.get('/dashboard', async (_req, reply) => {
    reply.header('Content-Type', 'text/html; charset=utf-8')
    return DASHBOARD_HTML
  })

  app.addHook('onSend', async (request, reply) => {
    if (request.id) reply.header('x-request-id', request.id)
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
      request.qf.startedAt = Date.now()
      request.qf.model = model
      request.qf.isStream = Boolean(request.body?.stream)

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
    },
    replyOptions: {
      rewriteRequestHeaders: (originalReq, headers) => ({
        ...headers,
        'x-request-id': originalReq.id
      }),
      onResponse: (request, reply, res) => {
        const qf = request.qf || {}
        const model = qf.model || 'unknown'
        const apiKeyId = qf.apiKey?.id
        const startedAt = qf.startedAt || Date.now()
        const queueWaitMs = qf.queueWaitMs || 0
        const status = res.statusCode || 0
        const stream = res.stream

        if (!apiKeyId) {
          reply.send(stream)
          return
        }

        if (qf.isStream) {
          const interceptor = new SSETokenStream({ model })
          stream.on('end', () => {
            writeLog({
              apiKeyId,
              model,
              promptTokens: qf.promptTokens || 0,
              completionTokens: interceptor.completionTokens(),
              latencyMs: Date.now() - startedAt,
              queueWaitMs,
              status
            })
          })
          reply.send(stream.pipe(interceptor))
          return
        }

        const chunks = []
        stream.on('data', c => chunks.push(c))
        stream.on('end', () => {
          const buf = Buffer.concat(chunks)
          let completionTokens = 0
          try {
            const obj = JSON.parse(buf.toString('utf8'))
            if (obj?.usage?.completion_tokens != null) {
              completionTokens = obj.usage.completion_tokens
            } else if (obj?.choices?.[0]?.message?.content) {
              completionTokens = countString(obj.choices[0].message.content, model)
            }
          } catch { /* non-JSON body, leave at 0 */ }
          writeLog({
            apiKeyId,
            model,
            promptTokens: qf.promptTokens || 0,
            completionTokens,
            latencyMs: Date.now() - startedAt,
            queueWaitMs,
            status
          })
          reply.send(buf)
        })
        stream.on('error', err => reply.send(err))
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
