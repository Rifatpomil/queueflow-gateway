'use strict'

// Verifies the limiter under burst + concurrency.
// Uses a fake upstream so no OpenAI calls are made.

const http = require('node:http')

const fakeUpstream = http.createServer((req, res) => {
  let body = ''
  req.on('data', c => { body += c })
  req.on('end', () => {
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ id: 'cmpl-fake', path: req.url, choices: [{ message: { content: 'ok' } }] }))
  })
})

async function main () {
  await new Promise(resolve => fakeUpstream.listen(0, '127.0.0.1', resolve))
  const fakePort = fakeUpstream.address().port
  process.env.UPSTREAM_URL = `http://127.0.0.1:${fakePort}`
  process.env.OPENAI_API_KEY = 'sk-fake'

  const { build } = require('../src/server')
  const redis = require('../src/redis')
  const prisma = require('../src/prisma')

  await redis.del('qf:tb:' + (await prisma.apiKey.findUnique({ where: { key: 'qf_dev_free' } })).id)

  const app = await build()
  await app.listen({ port: 0, host: '127.0.0.1' })
  const { port } = app.server.address()
  const url = `http://127.0.0.1:${port}/v1/chat/completions`

  const body = JSON.stringify({
    model: 'gpt-4o-mini',
    messages: [{ role: 'user', content: 'x'.repeat(2000) }]
  })

  const N = 40
  const results = await Promise.all(
    Array.from({ length: N }, () =>
      fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: 'Bearer qf_dev_free' },
        body
      }).then(r => ({ status: r.status, remaining: r.headers.get('x-ratelimit-remaining') }))
    )
  )

  const ok = results.filter(r => r.status === 200).length
  const rl = results.filter(r => r.status === 429).length
  const other = N - ok - rl

  console.log(`sent=${N} ok=${ok} 429=${rl} other=${other}`)
  console.log(`first 5:`, results.slice(0, 5))
  console.log(`last 5: `, results.slice(-5))

  await app.close()
  await new Promise(resolve => fakeUpstream.close(resolve))
  await redis.quit()
  await prisma.$disconnect()

  const pass = ok > 0 && rl > 0 && other === 0
  console.log(pass ? 'PASS' : 'FAIL')
  process.exit(pass ? 0 : 1)
}

main().catch(err => { console.error(err); process.exit(1) })
