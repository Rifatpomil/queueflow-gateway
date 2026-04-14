'use strict'

// Verifies SSE token counting + DB log for both streaming and non-streaming.

const http = require('node:http')

// Fake upstream: returns SSE if stream=true, plain JSON otherwise.
const fakeUpstream = http.createServer((req, res) => {
  let body = ''
  req.on('data', c => { body += c })
  req.on('end', () => {
    let parsed = {}
    try { parsed = JSON.parse(body) } catch {}
    if (parsed.stream) {
      res.writeHead(200, { 'content-type': 'text/event-stream' })
      const chunks = ['Hello', ' world', ', this', ' is a', ' streamed', ' response.']
      let i = 0
      const iv = setInterval(() => {
        if (i >= chunks.length) {
          res.write('data: [DONE]\n\n')
          res.end()
          clearInterval(iv)
          return
        }
        const frame = { choices: [{ delta: { content: chunks[i++] } }] }
        res.write(`data: ${JSON.stringify(frame)}\n\n`)
      }, 15)
    } else {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({
        id: 'cmpl-fake',
        choices: [{ message: { role: 'assistant', content: 'Hello, this is a non-stream reply.' } }],
        usage: { prompt_tokens: 10, completion_tokens: 9, total_tokens: 19 }
      }))
    }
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
  await prisma.requestLog.deleteMany({ where: { apiKeyId: key.id } })

  const app = await build()
  await app.listen({ port: 0, host: '127.0.0.1' })
  const { port } = app.server.address()
  const url = `http://127.0.0.1:${port}/v1/chat/completions`

  async function send (stream) {
    const r = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer qf_dev_pro' },
      body: JSON.stringify({
        model: 'gpt-4o-mini',
        stream,
        messages: [{ role: 'user', content: 'Say hi.' }]
      })
    })
    const text = await r.text()
    return { status: r.status, bytes: text.length, text }
  }

  const nonStream = await send(false)
  const stream = await send(true)

  await require('../src/interceptor/log').drain()
  const logs = await prisma.requestLog.findMany({ where: { apiKeyId: key.id }, orderBy: { createdAt: 'asc' } })

  console.log('nonStream:', { status: nonStream.status, bytes: nonStream.bytes })
  console.log('stream:   ', { status: stream.status, bytes: stream.bytes, preview: stream.text.slice(0, 60) })
  console.log('logs:     ', logs.map(l => ({
    prompt: l.promptTokens, completion: l.completionTokens, total: l.totalTokens,
    latency: l.latencyMs, status: l.status
  })))

  await app.close()
  await queueMod.shutdown()
  await new Promise(r => fakeUpstream.close(r))
  await redis.quit()
  await prisma.$disconnect()

  const pass =
    nonStream.status === 200 &&
    stream.status === 200 &&
    stream.text.includes('data:') &&
    logs.length === 2 &&
    logs.every(l => l.promptTokens > 0 && l.completionTokens > 0 && l.latencyMs > 0)
  console.log(pass ? 'PASS' : 'FAIL')
  process.exit(pass ? 0 : 1)
}

main().catch(err => { console.error(err); process.exit(1) })
