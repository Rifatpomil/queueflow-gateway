'use strict'

const prisma = require('./prisma')

const cache = new Map()
const TTL_MS = 30_000

async function lookupApiKey (keyString) {
  const entry = cache.get(keyString)
  const now = Date.now()
  if (entry && entry.expiresAt > now) return entry.value

  const apiKey = await prisma.apiKey.findUnique({ where: { key: keyString } })
  cache.set(keyString, { value: apiKey, expiresAt: now + TTL_MS })
  return apiKey
}

function invalidate (keyString) {
  cache.delete(keyString)
}

module.exports = { lookupApiKey, invalidate }
