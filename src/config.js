'use strict'

require('node:fs')
try { require('dotenv').config() } catch { /* dotenv optional */ }

module.exports = {
  port: Number(process.env.PORT || 3001),
  host: process.env.HOST || '0.0.0.0',
  logLevel: process.env.LOG_LEVEL || 'info',
  upstreamUrl: process.env.UPSTREAM_URL || 'https://api.openai.com',
  openaiApiKey: process.env.OPENAI_API_KEY || '',
  redis: {
    host: process.env.REDIS_HOST || 'localhost',
    port: Number(process.env.REDIS_PORT || 6379)
  }
}
