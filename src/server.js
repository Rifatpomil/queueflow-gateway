'use strict'

const Fastify = require('fastify')
const proxy = require('@fastify/http-proxy')
const config = require('./config')
const { register } = require('./metrics')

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

  // Proxy is wired with a placeholder preHandler; auth + limiter + queue land in M2/M3.
  app.register(proxy, {
    upstream: config.upstreamUrl,
    prefix: '/v1',
    proxyPayloads: false,
    preHandler: async (request) => {
      request.log.debug({ url: request.url }, 'proxy preHandler (stub)')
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
