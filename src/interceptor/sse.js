'use strict'

const { Transform } = require('node:stream')
const { countString } = require('../tokens')

// Parses `data: {...}\n\n` frames from an OpenAI-compatible stream,
// accumulates completion tokens via tiktoken, passes bytes through unchanged.
class SSETokenStream extends Transform {
  constructor ({ model = 'gpt-4o-mini' } = {}) {
    super()
    this.model = model
    this.buffer = ''
    this.text = ''
    this.usageTokens = null
  }

  _transform (chunk, _enc, cb) {
    this.push(chunk)
    this.buffer += chunk.toString('utf8')
    let idx
    while ((idx = this.buffer.indexOf('\n')) !== -1) {
      const line = this.buffer.slice(0, idx).replace(/\r$/, '')
      this.buffer = this.buffer.slice(idx + 1)
      if (!line.startsWith('data:')) continue
      const payload = line.slice(5).trim()
      if (payload === '' || payload === '[DONE]') continue
      try {
        const obj = JSON.parse(payload)
        const delta = obj?.choices?.[0]?.delta?.content
        if (typeof delta === 'string') this.text += delta
        if (obj?.usage?.completion_tokens != null) {
          this.usageTokens = obj.usage.completion_tokens
        }
      } catch { /* malformed frame, ignore */ }
    }
    cb()
  }

  completionTokens () {
    if (this.usageTokens != null) return this.usageTokens
    return countString(this.text, this.model)
  }
}

module.exports = { SSETokenStream }
