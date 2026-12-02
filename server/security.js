const crypto = require('crypto');
const net = require('net');
const { normalizeOrigin, publicOriginFromRequest } = require('./config');
const { MemoryRateLimitStore } = require('./rate-limit-store');

const rateLimitStore = new MemoryRateLimitStore();
const MUTATING_METHODS = new Set(['POST', 'PATCH', 'PUT', 'DELETE']);

function securityError(message, code = 'CSRF_ORIGIN_MISMATCH') {
  const error = new Error(message);
  error.statusCode = 403;
  error.code = code;
  return error;
}

function originFromReferer(value) {
  try {
    return new URL(String(value)).origin;
  } catch {
    throw securityError('A valid same-origin request header is required.');
  }
}

function allowedOrigins(req) {
  const values = [publicOriginFromRequest(req), process.env.APP_ORIGIN];
  const origins = new Set();
  for (const value of values) {
    if (!value) continue;
    try { origins.add(normalizeOrigin(value)); } catch { /* invalid configuration is rejected by the comparison below */ }
  }
  return origins;
}

function assertSameOrigin(req) {
  const originHeader = String(req.headers.origin || '').trim();
  const refererHeader = String(req.headers.referer || '').trim();
  if (!originHeader && !refererHeader) throw securityError('A same-origin request header is required.');
  if (originHeader === 'null') throw securityError('Cross-origin requests are not allowed.');
  const requestOrigin = originHeader ? (() => {
    try { return normalizeOrigin(originHeader); } catch { throw securityError('The request origin is invalid.'); }
  })() : originFromReferer(refererHeader);
  const allowed = allowedOrigins(req);
  if (!allowed.has(requestOrigin)) throw securityError('Cross-origin requests are not allowed.');
  if (originHeader && refererHeader && originFromReferer(refererHeader) !== requestOrigin) throw securityError('Origin and Referer do not agree.');
  return requestOrigin;
}

function configuredTrustedProxyAddresses() {
  return new Set(String(process.env.TRUSTED_PROXY_IPS || '').split(',').map(value => value.trim()).filter(value => net.isIP(value)));
}

function isTrustedProxy(req) {
  if (String(process.env.TRUST_PROXY || '').toLowerCase() !== 'true') return false;
  const remoteAddress = String(req.socket?.remoteAddress || '').replace(/^::ffff:/, '');
  return configuredTrustedProxyAddresses().has(remoteAddress);
}

function clientAddress(req) {
  const remoteAddress = String(req.socket?.remoteAddress || 'unknown');
  if (!isTrustedProxy(req)) return remoteAddress;
  const forwarded = String(req.headers['x-forwarded-for'] || '').split(',').map(value => value.trim()).filter(value => net.isIP(value));
  return forwarded[0] || remoteAddress;
}

function clientIdentity(req) {
  const address = clientAddress(req);
  const cookie = String(req.headers.cookie || '');
  const cookieFingerprint = cookie ? crypto.createHash('sha256').update(cookie).digest('hex').slice(0, 16) : 'anonymous';
  return `${address}:${cookieFingerprint}`;
}

function positiveEnv(name, fallback) {
  const value = Number(process.env[name]);
  return Number.isFinite(value) && value > 0 ? Math.floor(value) : fallback;
}

function rateLimitConfig(scope) {
  if (scope === 'ai') return {
    windowMs: positiveEnv('AI_RATE_LIMIT_WINDOW_MS', 60_000),
    max: positiveEnv('AI_RATE_LIMIT_MAX', 10)
  };
  return {
    windowMs: positiveEnv('MUTATION_RATE_LIMIT_WINDOW_MS', 60_000),
    max: positiveEnv('MUTATION_RATE_LIMIT_MAX', 60)
  };
}

function rateLimit(req, scope = 'mutation') {
  const config = rateLimitConfig(scope);
  const now = Date.now();
  const key = `${scope}:${clientIdentity(req)}`;
  const bucket = rateLimitStore.increment(key, config.windowMs, now);
  const retryAfter = Math.max(1, Math.ceil((bucket.resetAt - now) / 1000));
  return {
    allowed: bucket.count <= config.max,
    limit: config.max,
    remaining: Math.max(0, config.max - bucket.count),
    retryAfter,
    scope
  };
}

async function rateLimitWithStore(req, scope = 'mutation', store) {
  if (!store || typeof store.increment !== 'function') throw new TypeError('A rate-limit store with increment(key, windowMs) is required.');
  const config = rateLimitConfig(scope);
  const now = Date.now();
  const bucket = await store.increment(`${scope}:${clientIdentity(req)}`, config.windowMs);
  const retryAfter = Math.max(1, Math.ceil((bucket.resetAt - now) / 1000));
  return { allowed:bucket.count <= config.max, limit:config.max, remaining:Math.max(0, config.max - bucket.count), retryAfter, scope };
}

function isMutatingMethod(method) { return MUTATING_METHODS.has(String(method || '').toUpperCase()); }
function resetRateLimits() { rateLimitStore.clear(); }

module.exports = { assertSameOrigin, clientAddress, clientIdentity, configuredTrustedProxyAddresses, isMutatingMethod, isTrustedProxy, rateLimit, rateLimitWithStore, rateLimitConfig, resetRateLimits };
