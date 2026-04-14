-- Sliding-window token bucket, atomic under Redis single-threaded execution.
--
-- KEYS[1] = bucket key (e.g. "qf:tb:{api_key_id}")
-- ARGV[1] = capacity (tokens per window)
-- ARGV[2] = window seconds
-- ARGV[3] = refill rate per second (capacity / window, pre-computed by caller)
-- ARGV[4] = requested tokens
-- ARGV[5] = now (ms, from caller for determinism)
--
-- Returns: { allowed (1|0), remaining_int, retry_after_ms }

local capacity    = tonumber(ARGV[1])
local window_sec  = tonumber(ARGV[2])
local refill_rate = tonumber(ARGV[3])
local requested   = tonumber(ARGV[4])
local now_ms      = tonumber(ARGV[5])

local state = redis.call('HMGET', KEYS[1], 'tokens', 'ts')
local tokens = tonumber(state[1])
local ts     = tonumber(state[2])

if tokens == nil then
  tokens = capacity
  ts = now_ms
end

local elapsed_ms = math.max(0, now_ms - ts)
local refilled = (elapsed_ms / 1000.0) * refill_rate
tokens = math.min(capacity, tokens + refilled)

local allowed = 0
local retry_after_ms = 0
if tokens >= requested then
  tokens = tokens - requested
  allowed = 1
else
  local deficit = requested - tokens
  retry_after_ms = math.ceil((deficit / refill_rate) * 1000)
end

redis.call('HSET', KEYS[1], 'tokens', tokens, 'ts', now_ms)
redis.call('EXPIRE', KEYS[1], window_sec * 2)

return { allowed, math.floor(tokens), retry_after_ms }
