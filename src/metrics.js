'use strict'

const client = require('prom-client')

const register = new client.Registry()
client.collectDefaultMetrics({ register })

const requestLatency = new client.Histogram({
  name: 'qf_request_latency_ms',
  help: 'End-to-end gateway request latency in ms',
  labelNames: ['model', 'status'],
  buckets: [25, 50, 100, 250, 500, 1000, 2500, 5000, 10000, 30000],
  registers: [register]
})

const queueWait = new client.Histogram({
  name: 'qf_queue_wait_ms',
  help: 'Time a request spent waiting in the priority queue',
  labelNames: ['priority'],
  buckets: [10, 50, 100, 250, 500, 1000, 2500, 5000, 10000],
  registers: [register]
})

const tokensCounter = new client.Counter({
  name: 'qf_tokens_total',
  help: 'Tokens processed',
  labelNames: ['model', 'direction'],
  registers: [register]
})

const rateLimitRejections = new client.Counter({
  name: 'qf_rate_limit_rejections_total',
  help: 'Requests rejected by the token-bucket limiter',
  labelNames: ['api_key_id'],
  registers: [register]
})

module.exports = {
  register,
  requestLatency,
  queueWait,
  tokensCounter,
  rateLimitRejections
}
