const crypto = require('crypto');
const { normalizeOrigin, publicOriginFromRequest } = require('./config');

const buckets = new Map();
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

function clientIdentity(req) {
  const forwarded = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
  const address = forwarded || req.socket?.remoteAddress || 'unknown';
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
  let bucket = buckets.get(key);
  if (!bucket || bucket.resetAt <= now) bucket = { count: 0, resetAt: now + config.windowMs };
  bucket.count += 1;
  buckets.set(key, bucket);
  if (buckets.size > 5000) {
    for (const [candidate, item] of buckets) if (item.resetAt <= now) buckets.delete(candidate);
  }
  const retryAfter = Math.max(1, Math.ceil((bucket.resetAt - now) / 1000));
  return {
    allowed: bucket.count <= config.max,
    limit: config.max,
    remaining: Math.max(0, config.max - bucket.count),
    retryAfter,
    scope
  };
}

function isMutatingMethod(method) { return MUTATING_METHODS.has(String(method || '').toUpperCase()); }
function resetRateLimits() { buckets.clear(); }

module.exports = { assertSameOrigin, isMutatingMethod, rateLimit, rateLimitConfig, resetRateLimits };
