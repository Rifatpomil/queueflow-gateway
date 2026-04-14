'use strict'

const prisma = require('../prisma')
const { tokensCounter, requestLatency } = require('../metrics')

const FLUSH_EVERY_MS = Number(process.env.LOG_FLUSH_EVERY_MS || 250)
const FLUSH_BATCH_SIZE = Number(process.env.LOG_FLUSH_BATCH_SIZE || 200)
const MAX_BUFFER = Number(process.env.LOG_MAX_BUFFER || 5000)

let buffer = []
let flushing = false
let timer = null

function scheduleFlush () {
  if (timer || flushing) return
  timer = setTimeout(flush, FLUSH_EVERY_MS).unref()
}

async function flush () {
  if (timer) { clearTimeout(timer); timer = null }
  if (flushing || buffer.length === 0) return
  flushing = true
  const batch = buffer.splice(0, FLUSH_BATCH_SIZE)
  try {
    await prisma.requestLog.createMany({ data: batch })
  } catch (err) {
    process.stderr.write(`[log] flush failed (${batch.length} rows): ${err.message}\n`)
  } finally {
    flushing = false
    if (buffer.length > 0) scheduleFlush()
  }
}

function writeLog ({ apiKeyId, model, promptTokens, completionTokens, latencyMs, queueWaitMs, status }) {
  requestLatency.observe({ model, status: String(status) }, latencyMs)
  if (completionTokens > 0) tokensCounter.inc({ model, direction: 'out' }, completionTokens)

  if (buffer.length >= MAX_BUFFER) {
    // Backpressure: if the buffer is full, drop oldest rather than blocking the request path.
    buffer.shift()
  }
  buffer.push({
    apiKeyId,
    model,
    promptTokens,
    completionTokens,
    totalTokens: promptTokens + completionTokens,
    latencyMs,
    queueWaitMs,
    status
  })

  if (buffer.length >= FLUSH_BATCH_SIZE) flush()
  else scheduleFlush()
}

async function drain () {
  while (buffer.length > 0 || flushing) {
    await flush()
    if (flushing) await new Promise(r => setTimeout(r, 25))
  }
}

module.exports = { writeLog, drain, flush }
