'use strict'

// Verifies /metrics is populated with real numbers after traffic,
// and that x-request-id is propagated to upstream + returned to client.

const http = require('node:http')

const receivedRequestIds = new Set()

const fakeUpstream = http.createServer((req, res) => {
  const rid = req.headers['x-request-id']
  if (rid) receivedRequestIds.add(rid)
  req.resume()
  req.on('end', () => {
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify({
      id: 'cmpl-fake',
      choices: [{ message: { content: 'ok ok ok' } }],
      usage: { prompt_tokens: 12, completion_tokens: 5, total_tokens: 17 }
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

  const key = await prisma.apiKey.findUnique({ where: { key: 'qf_dev_free' } })
  await redis.del(`qf:tb:${key.id}`)

  const app = await build()
  await app.listen({ port: 0, host: '127.0.0.1' })
  const { port } = app.server.address()
  const url = `http://127.0.0.1:${port}/v1/chat/completions`

  const body = JSON.stringify({
    model: 'gpt-4o-mini',
    messages: [{ role: 'user', content: 'Hello, world!' }]
  })

  const firstRes = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: 'Bearer qf_dev_free' },
    body
  })
  const clientRequestId = firstRes.headers.get('x-request-id')
  await firstRes.text()

  await Promise.all(Array.from({ length: 5 }, () =>
    fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer qf_dev_free' },
      body
    }).then(r => r.text())
  ))

  const metricsRes = await fetch(`http://127.0.0.1:${port}/metrics`)
  const metricsText = await metricsRes.text()

  const pick = (name) => {
    const m = metricsText.match(new RegExp(`^${name}[^\\n]*\\s([0-9.]+)$`, 'm'))
    return m ? Number(m[1]) : null
  }
  const latencyCount = pick('qf_request_latency_ms_count')
  const tokensIn = pick('qf_tokens_total\\{model="gpt-4o-mini",direction="in"\\}')
  const tokensOut = pick('qf_tokens_total\\{model="gpt-4o-mini",direction="out"\\}')

  const ridPropagated = clientRequestId && receivedRequestIds.has(clientRequestId)
  console.log({ clientRequestId, ridPropagated, upstreamReceived: receivedRequestIds.size, latencyCount, tokensIn, tokensOut })

  await app.close()
  await queueMod.shutdown()
  await new Promise(r => fakeUpstream.close(r))
  await redis.quit()
  await prisma.$disconnect()

  const pass =
    ridPropagated &&
    receivedRequestIds.size === 6 &&
    latencyCount >= 6 &&
    tokensIn > 0 &&
    tokensOut > 0
  console.log(pass ? 'PASS' : 'FAIL')
  process.exit(pass ? 0 : 1)
}

main().catch(err => { console.error(err); process.exit(1) })
