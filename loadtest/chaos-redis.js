'use strict'

// Verifies the limiter's fail-open behavior when Redis is unreachable.
// Uses a mock redis client that always throws; ARCHITECTURE.md claims
// we'd rather forward traffic than take the gateway offline.

const Module = require('node:module')
const path = require('node:path')

// Intercept ioredis before the limiter loads its redis singleton.
const original = Module.prototype.require
Module.prototype.require = function (id) {
  if (id === '../redis' || id === './redis') {
    const abs = path.resolve(path.dirname(this.filename), id + '.js')
    if (abs.endsWith(path.join('src', 'redis.js'))) {
      return new Proxy({}, {
        get () {
          return () => Promise.reject(new Error('simulated redis outage'))
        }
      })
    }
  }
  return original.apply(this, arguments)
}

async function main () {
  const { consume } = require('../src/limiter')
  const r = await consume('any-api-key-id', 100, 10_000)
  console.log('result:', r)
  const pass = r.allowed === true && r.degraded === true
  console.log(pass ? 'PASS' : 'FAIL')
  process.exit(pass ? 0 : 1)
}

main().catch(err => { console.error(err); process.exit(1) })
