'use strict'

// Benchmarks end-to-end gateway throughput against a fake upstream.
// Outputs req/s, p50/p99/p999 latency in the same JSON shape autocannon prints.

const http = require('node:http')
const autocannon = require('autocannon')

const DURATION = Number(process.env.BENCH_DURATION || 10)
const CONCURRENCY = Number(process.env.BENCH_CONCURRENCY || 50)

const fakeUpstream = http.createServer((req, res) => {
  req.resume()
  req.on('end', () => {
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify({
      id: 'cmpl-bench',
      choices: [{ message: { content: 'ok' } }],
      usage: { prompt_tokens: 8, completion_tokens: 2, total_tokens: 10 }
    }))
  })
})

async function main () {
  await new Promise(r => fakeUpstream.listen(0, '127.0.0.1', r))
  const fakePort = fakeUpstream.address().port
  process.env.UPSTREAM_URL = `http://127.0.0.1:${fakePort}`
  process.env.OPENAI_API_KEY = 'sk-fake'
  process.env.LOG_LEVEL = 'warn'

  const { build } = require('../src/server')
  const redis = require('../src/redis')
  const prisma = require('../src/prisma')
  const queueMod = require('../src/queue')

  const key = await prisma.apiKey.findUnique({ where: { key: 'qf_dev_pro' } })
  await redis.del(`qf:tb:${key.id}`)

  const app = await build()
  await app.listen({ port: 0, host: '127.0.0.1' })
  const { port } = app.server.address()

  const body = JSON.stringify({
    model: 'gpt-4o-mini',
    messages: [{ role: 'user', content: 'ping' }]
  })

  const result = await autocannon({
    url: `http://127.0.0.1:${port}/v1/chat/completions`,
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: 'Bearer qf_dev_pro'
    },
    body,
    connections: CONCURRENCY,
    duration: DURATION
  })

  console.log('')
  console.log('=== queueflow-gateway bench ===')
  console.log(`duration=${DURATION}s connections=${CONCURRENCY}`)
  console.log(`req/s    avg=${result.requests.average.toFixed(0)}  max=${result.requests.max}`)
  const p999 = result.latency.p999 != null ? `${result.latency.p999}ms` : 'n/a'
  console.log(`latency  p50=${result.latency.p50}ms  p99=${result.latency.p99}ms  p999=${p999}  max=${result.latency.max}ms`)
  console.log(`2xx=${result['2xx']}  non-2xx=${result.non2xx}  errors=${result.errors}`)

  await require('../src/interceptor/log').drain()
  await app.close()
  await queueMod.shutdown()
  await new Promise(r => fakeUpstream.close(r))
  await redis.quit()
  await prisma.$disconnect()
  process.exit(result.errors > 0 || result.non2xx > 0 ? 1 : 0)
}

main().catch(err => { console.error(err); process.exit(1) })
