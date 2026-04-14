'use strict'

const fs = require('node:fs')
const path = require('node:path')
const redis = require('../redis')

const LUA = fs.readFileSync(path.join(__dirname, 'token-bucket.lua'), 'utf8')
const WINDOW_SEC = 60

let sha
async function loadScript () {
  if (!sha) sha = await redis.script('LOAD', LUA)
  return sha
}

async function consume (apiKeyId, tokensRequested, capacity) {
  const key = `qf:tb:${apiKeyId}`
  const refillRate = capacity / WINDOW_SEC
  const now = Date.now()

  try {
    if (!sha) await loadScript()
    let res
    try {
      res = await redis.evalsha(sha, 1, key, capacity, WINDOW_SEC, refillRate, tokensRequested, now)
    } catch (err) {
      if (err && err.message && err.message.includes('NOSCRIPT')) {
        sha = null
        await loadScript()
        res = await redis.evalsha(sha, 1, key, capacity, WINDOW_SEC, refillRate, tokensRequested, now)
      } else {
        throw err
      }
    }
    return {
      allowed: res[0] === 1,
      remaining: Number(res[1]),
      retryAfterMs: Number(res[2])
    }
  } catch (err) {
    // Fail open: if Redis is unreachable we'd rather forward traffic with
    // a logged warning than take the gateway offline. Documented in ARCHITECTURE.md.
    process.stderr.write(`[limiter] redis unavailable, failing open: ${err.message}\n`)
    return { allowed: true, remaining: capacity, retryAfterMs: 0, degraded: true }
  }
}

module.exports = { consume, WINDOW_SEC }
