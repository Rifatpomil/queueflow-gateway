'use strict'

// Verifies the BullMQ priority queue: over-limit requests wait instead of 429ing.
// Uses key qf_dev_queued (tpmLimit=1500, priorityQueue=true).

const http = require('node:http')

const fakeUpstream = http.createServer((req, res) => {
  req.resume()
  req.on('end', () => {
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ id: 'cmpl-fake', choices: [{ message: { content: 'ok' } }] }))
  })
})

async function main () {
  await new Promise(r => fakeUpstream.listen(0, '127.0.0.1', r))
  const fakePort = fakeUpstream.address().port
  process.env.UPSTREAM_URL = `http://127.0.0.1:${fakePort}`
  process.env.OPENAI_API_KEY = 'sk-fake'
  process.env.LOG_LEVEL = 'warn'
  process.env.QUEUE_TIMEOUT_MS = '60000'

  const { build } = require('../src/server')
  const redis = require('../src/redis')
  const prisma = require('../src/prisma')
  const queueMod = require('../src/queue')

  const key = await prisma.apiKey.findUnique({ where: { key: 'qf_dev_queued' } })
  await redis.del(`qf:tb:${key.id}`)

  const app = await build()
  await app.listen({ port: 0, host: '127.0.0.1' })
  const { port } = app.server.address()
  const url = `http://127.0.0.1:${port}/v1/chat/completions`

  // Capacity 1500, refill 25/sec. Each request is ~140 tokens.
  // 15 requests ≈ 2100 tokens: first ~10 drain bucket immediately,
  // remaining ~5 must wait for refill (~6s each). Total < 40s.
  const body = JSON.stringify({
    model: 'gpt-4o-mini',
    messages: [{ role: 'user', content: 'hello world '.repeat(80) }]
  })

  const N = 15
  const started = Date.now()
  const results = await Promise.all(
    Array.from({ length: N }, (_, i) =>
      fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: 'Bearer qf_dev_queued' },
        body
      }).then(async r => ({
        i,
        status: r.status,
        wait: Number(r.headers.get('x-queue-wait-ms') || 0),
        remaining: r.headers.get('x-ratelimit-remaining')
      }))
    )
  )
  const elapsed = Date.now() - started

  const ok = results.filter(r => r.status === 200)
  const queued = results.filter(r => r.wait > 0)
  const rl = results.filter(r => r.status === 429)
  const timeout = results.filter(r => r.status === 504)
  const maxWait = queued.reduce((m, r) => Math.max(m, r.wait), 0)

  console.log(`sent=${N} 200=${ok.length} 429=${rl.length} 504=${timeout.length} queued(wait>0)=${queued.length} maxWaitMs=${maxWait} totalMs=${elapsed}`)
  console.log('sample queued:', queued.slice(0, 3).map(r => ({ i: r.i, status: r.status, wait: r.wait })))

  await app.close()
  await queueMod.shutdown()
  await new Promise(r => fakeUpstream.close(r))
  await redis.quit()
  await prisma.$disconnect()

  const pass = ok.length === N && queued.length > 0 && rl.length === 0 && timeout.length === 0
  console.log(pass ? 'PASS' : 'FAIL')
  process.exit(pass ? 0 : 1)
}

main().catch(err => { console.error(err); process.exit(1) })
