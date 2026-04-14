'use strict'

const { Queue, Worker, QueueEvents } = require('bullmq')
const config = require('../config')
const { consume } = require('../limiter')

const QUEUE_NAME = 'qf-llm'
const connection = {
  host: config.redis.host,
  port: config.redis.port,
  maxRetriesPerRequest: null,
  enableReadyCheck: false
}

const queue = new Queue(QUEUE_NAME, { connection })
const queueEvents = new QueueEvents(QUEUE_NAME, { connection })
queueEvents.setMaxListeners(0)

const POLL_MIN_MS = 100
const POLL_MAX_MS = 1000

function sleep (ms) { return new Promise(r => setTimeout(r, ms)) }

const worker = new Worker(
  QUEUE_NAME,
  async (job) => {
    const { apiKeyId, tokens, capacity, deadline } = job.data
    while (Date.now() < deadline) {
      const r = await consume(apiKeyId, tokens, capacity)
      if (r.allowed) return { allowed: true, remaining: r.remaining }
      const wait = Math.max(POLL_MIN_MS, Math.min(POLL_MAX_MS, r.retryAfterMs || POLL_MIN_MS))
      if (Date.now() + wait >= deadline) break
      await sleep(wait)
    }
    throw new Error('queue_timeout')
  },
  { connection, concurrency: 10 }
)

worker.on('error', (err) => {
  // swallow; individual job errors surface via waitUntilFinished
  process.stderr.write(`[queue worker] ${err.message}\n`)
})

async function enqueueAndWait ({ apiKeyId, tokens, capacity, priority, timeoutMs }) {
  const queuedAt = Date.now()
  const deadline = queuedAt + timeoutMs
  const job = await queue.add(
    'req',
    { apiKeyId, tokens, capacity, deadline },
    { priority, removeOnComplete: true, removeOnFail: true, attempts: 1 }
  )
  try {
    await job.waitUntilFinished(queueEvents, timeoutMs + 2000)
    return { allowed: true, waitMs: Date.now() - queuedAt }
  } catch (err) {
    return { allowed: false, waitMs: Date.now() - queuedAt, reason: err.message }
  }
}

async function shutdown () {
  await worker.close()
  await queue.close()
  await queueEvents.close()
}

module.exports = { enqueueAndWait, shutdown, queue, worker }
