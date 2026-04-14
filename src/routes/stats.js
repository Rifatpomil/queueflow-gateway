'use strict'

const prisma = require('../prisma')
const redis = require('../redis')
const { queue } = require('../queue')

async function getStats () {
  const since = new Date(Date.now() - 5 * 60_000)

  const [totals, recent, keys, queueCounts] = await Promise.all([
    prisma.requestLog.aggregate({
      where: { createdAt: { gte: since } },
      _count: { _all: true },
      _sum: { promptTokens: true, completionTokens: true, queueWaitMs: true },
      _avg: { latencyMs: true }
    }),
    prisma.requestLog.findMany({
      orderBy: { createdAt: 'desc' },
      take: 25,
      include: { apiKey: { select: { name: true } } }
    }),
    prisma.apiKey.findMany({ select: { id: true, name: true, tpmLimit: true, priority: true, priorityQueue: true } }),
    queue.getJobCounts('waiting', 'active', 'completed', 'failed', 'delayed')
  ])

  const keyStates = await Promise.all(keys.map(async k => {
    const [tokens, ts] = await redis.hmget(`qf:tb:${k.id}`, 'tokens', 'ts')
    return {
      id: k.id,
      name: k.name,
      tpmLimit: k.tpmLimit,
      priority: k.priority,
      priorityQueue: k.priorityQueue,
      tokensRemaining: tokens != null ? Math.floor(Number(tokens)) : k.tpmLimit,
      lastUsedMsAgo: ts != null ? Date.now() - Number(ts) : null
    }
  }))

  return {
    windowMinutes: 5,
    totals: {
      requests: totals._count._all,
      promptTokens: totals._sum.promptTokens || 0,
      completionTokens: totals._sum.completionTokens || 0,
      queueWaitMsSum: totals._sum.queueWaitMs || 0,
      avgLatencyMs: Math.round(totals._avg.latencyMs || 0)
    },
    queue: queueCounts,
    apiKeys: keyStates,
    recent: recent.map(r => ({
      id: r.id,
      createdAt: r.createdAt,
      apiKey: r.apiKey?.name || r.apiKeyId,
      model: r.model,
      status: r.status,
      latencyMs: r.latencyMs,
      queueWaitMs: r.queueWaitMs,
      promptTokens: r.promptTokens,
      completionTokens: r.completionTokens
    }))
  }
}

module.exports = { getStats }
