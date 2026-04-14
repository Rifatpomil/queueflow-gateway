'use strict'

const prisma = require('../prisma')
const { tokensCounter, requestLatency } = require('../metrics')

async function writeLog ({ apiKeyId, model, promptTokens, completionTokens, latencyMs, queueWaitMs, status }) {
  requestLatency.observe({ model, status: String(status) }, latencyMs)
  if (completionTokens > 0) tokensCounter.inc({ model, direction: 'out' }, completionTokens)
  try {
    await prisma.requestLog.create({
      data: {
        apiKeyId,
        model,
        promptTokens,
        completionTokens,
        totalTokens: promptTokens + completionTokens,
        latencyMs,
        queueWaitMs,
        status
      }
    })
  } catch (err) {
    // Logging must never break the request path; surface but don't throw.
    process.stderr.write(`[log] write failed: ${err.message}\n`)
  }
}

module.exports = { writeLog }
