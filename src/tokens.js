'use strict'

const { encoding_for_model, get_encoding } = require('tiktoken')

const encoderCache = new Map()

function getEncoder (model) {
  if (encoderCache.has(model)) return encoderCache.get(model)
  let enc
  try {
    enc = encoding_for_model(model)
  } catch {
    enc = get_encoding('cl100k_base')
  }
  encoderCache.set(model, enc)
  return enc
}

function countMessageTokens (messages, model = 'gpt-4o-mini') {
  const enc = getEncoder(model)
  let total = 0
  for (const m of messages) {
    total += 4 // per-message overhead (role/content framing)
    if (typeof m.content === 'string') {
      total += enc.encode(m.content).length
    } else if (Array.isArray(m.content)) {
      for (const part of m.content) {
        if (part && typeof part.text === 'string') {
          total += enc.encode(part.text).length
        }
      }
    }
    if (m.role) total += enc.encode(m.role).length
    if (m.name) total += enc.encode(m.name).length
  }
  total += 2 // priming
  return total
}

function countString (text, model = 'gpt-4o-mini') {
  if (!text) return 0
  return getEncoder(model).encode(text).length
}

module.exports = { countMessageTokens, countString }
