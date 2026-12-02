const crypto = require('crypto');

const LUA_INCREMENT_WINDOW = `
local current = redis.call('INCR', KEYS[1])
if current == 1 then redis.call('PEXPIRE', KEYS[1], ARGV[1]) end
local ttl = redis.call('PTTL', KEYS[1])
return { current, ttl }
`;

class MemoryRateLimitStore {
  constructor({ maxEntries = 5000 } = {}) {
    this.maxEntries = maxEntries;
    this.buckets = new Map();
  }

  increment(key, windowMs, now = Date.now()) {
    let bucket = this.buckets.get(key);
    if (!bucket || bucket.resetAt <= now) bucket = { count: 0, resetAt: now + windowMs };
    bucket.count += 1;
    this.buckets.set(key, bucket);
    if (this.buckets.size > this.maxEntries) {
      for (const [candidate, item] of this.buckets) if (item.resetAt <= now) this.buckets.delete(candidate);
    }
    return { count: bucket.count, resetAt: bucket.resetAt };
  }

  clear() { this.buckets.clear(); }
}

class RedisRateLimitStore {
  constructor(client, { namespace = 'codecompass:ratelimit' } = {}) {
    if (!client || typeof client.eval !== 'function') throw new TypeError('A Redis client with eval(script, options) is required.');
    this.client = client;
    this.namespace = namespace;
  }

  async increment(key, windowMs) {
    const namespacedKey = `${this.namespace}:${crypto.createHash('sha256').update(String(key)).digest('hex')}`;
    const result = await this.client.eval(LUA_INCREMENT_WINDOW, {
      keys: [namespacedKey],
      arguments: [String(windowMs)]
    });
    const values = Array.isArray(result) ? result : [result, 0];
    const count = Number(values[0]);
    const ttl = Math.max(1, Number(values[1]));
    if (!Number.isFinite(count) || count < 1) throw new Error('Redis rate-limit store returned an invalid count.');
    return { count, resetAt: Date.now() + ttl };
  }
}

function createRateLimitStore({ mode = process.env.RATE_LIMIT_STORE || 'memory', redisClient, namespace } = {}) {
  if (String(mode).toLowerCase() === 'redis') return new RedisRateLimitStore(redisClient, { namespace });
  return new MemoryRateLimitStore();
}

module.exports = { LUA_INCREMENT_WINDOW, MemoryRateLimitStore, RedisRateLimitStore, createRateLimitStore };
