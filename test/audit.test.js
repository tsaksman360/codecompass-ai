const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { Readable } = require('node:stream');
const { spawn } = require('node:child_process');

const projectRoot = path.resolve(__dirname, '..');

function requestFor(headers = {}) {
  return { headers, socket: { remoteAddress: '127.0.0.1' } };
}

test('same-origin validation honors APP_ORIGIN over spoofed forwarding headers', () => {
  const original = process.env.APP_ORIGIN;
  process.env.APP_ORIGIN = 'https://codecompass.example';
  const { assertSameOrigin } = require('../server/security');
  assert.equal(assertSameOrigin(requestFor({
    origin: 'https://codecompass.example',
    'x-forwarded-proto': 'https',
    'x-forwarded-host': 'attacker.example'
  })), 'https://codecompass.example');
  assert.throws(() => assertSameOrigin(requestFor({ origin: 'https://attacker.example' })), error => error.code === 'CSRF_ORIGIN_MISMATCH');
  if (original === undefined) delete process.env.APP_ORIGIN; else process.env.APP_ORIGIN = original;
});

test('same-origin validation requires matching Origin or Referer and rejects disagreement', () => {
  const { assertSameOrigin } = require('../server/security');
  const original = process.env.APP_ORIGIN;
  process.env.APP_ORIGIN = 'https://codecompass.example';
  assert.equal(assertSameOrigin(requestFor({ referer: 'https://codecompass.example/mentor' })), 'https://codecompass.example');
  assert.throws(() => assertSameOrigin(requestFor({ origin: 'https://codecompass.example', referer: 'https://other.example/page' })), error => error.code === 'CSRF_ORIGIN_MISMATCH');
  if (original === undefined) delete process.env.APP_ORIGIN; else process.env.APP_ORIGIN = original;
});

test('mutation and AI rate-limit buckets return bounded retry metadata', () => {
  const { rateLimit, resetRateLimits } = require('../server/security');
  const oldMutation = process.env.MUTATION_RATE_LIMIT_MAX;
  const oldAi = process.env.AI_RATE_LIMIT_MAX;
  process.env.MUTATION_RATE_LIMIT_MAX = '2';
  process.env.AI_RATE_LIMIT_MAX = '1';
  resetRateLimits();
  const req = requestFor({ cookie: 'webdev_app_session=stable' });
  assert.equal(rateLimit(req, 'mutation').allowed, true);
  assert.equal(rateLimit(req, 'mutation').allowed, true);
  const blockedMutation = rateLimit(req, 'mutation');
  assert.equal(blockedMutation.allowed, false);
  assert.equal(blockedMutation.remaining, 0);
  assert.ok(blockedMutation.retryAfter >= 1);
  resetRateLimits();
  assert.equal(rateLimit(req, 'ai').allowed, true);
  const blockedAi = rateLimit(req, 'ai');
  assert.equal(blockedAi.allowed, false);
  assert.ok(blockedAi.retryAfter >= 1);
  resetRateLimits();
  if (oldMutation === undefined) delete process.env.MUTATION_RATE_LIMIT_MAX; else process.env.MUTATION_RATE_LIMIT_MAX = oldMutation;
  if (oldAi === undefined) delete process.env.AI_RATE_LIMIT_MAX; else process.env.AI_RATE_LIMIT_MAX = oldAi;
});

test('provider model selection and cache keys isolate configurations', () => {
  const provider = require('../server/ai/provider');
  const saved = {};
  for (const key of ['AI_PROVIDER', 'AI_BASE_URL', 'AI_API_KEY', 'AI_MODEL', 'MANUS_LLM_MODEL', 'AI_MODEL_DISCOVERY']) saved[key] = process.env[key];
  process.env.AI_PROVIDER = 'openai-compatible';
  process.env.AI_BASE_URL = 'https://provider-a.example/v1/';
  process.env.AI_API_KEY = 'key-a';
  process.env.AI_MODEL = 'model-a';
  process.env.AI_MODEL_DISCOVERY = 'false';
  provider.clearProviderCaches();
  const first = provider.getProvider();
  assert.equal(first.model, 'model-a');
  assert.equal(first.discoveryEnabled, false);
  process.env.AI_MODEL = 'model-b';
  const second = provider.getProvider();
  assert.notEqual(second, first);
  assert.equal(second.model, 'model-b');
  assert.notEqual(provider.modelCatalogCacheKey({ kind: 'openai-compatible', baseUrl: 'https://provider-a.example/v1', apiKey: 'key-a', discoveryEnabled: true }), provider.modelCatalogCacheKey({ kind: 'openai-compatible', baseUrl: 'https://provider-a.example/v1', apiKey: 'key-b', discoveryEnabled: true }));
  for (const [key, value] of Object.entries(saved)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
  provider.clearProviderCaches();
});

test('structured error records do not retain raw provider messages', () => {
  const { safeError } = require('../server/logger');
  const result = safeError(Object.assign(new Error('provider echoed prompt=TOP_SECRET and source_code=const token="SECRET"'), { code: 'AI_PROVIDER_REQUEST_FAILED', status: 500 }));
  assert.equal(result.message, '[REDACTED]');
  assert.equal(result.code, 'AI_PROVIDER_REQUEST_FAILED');
  assert.equal(result.status, 500);
  assert.equal(JSON.stringify(result).includes('TOP_SECRET'), false);
  assert.equal(JSON.stringify(result).includes('SECRET'), false);
});

test('CSP and frontend persistence contracts remain compatible with the vanilla UI', () => {
  const html = fs.readFileSync(path.join(projectRoot, 'index.html'), 'utf8');
  const frontend = fs.readFileSync(path.join(projectRoot, 'js/main.js'), 'utf8');
  assert.match(html, /<script type="module" src="\/js\/main\.js"><\/script>/);
  assert.doesNotMatch(html, /<script(?! type="module" src="\/js\/main\.js")[^>]*>/);
  assert.match(frontend, /cc-practice-state/);
  assert.match(frontend, /active_attempt/);
  assert.match(frontend, /Math\.min\(5/);
  assert.match(frontend, /hints_used/);
});

function getFreePort() {
  return new Promise((resolve, reject) => {
    const server = http.createServer().listen(0, '127.0.0.1', () => {
      const port = server.address().port;
      server.close(() => resolve(port));
    });
    server.on('error', reject);
  });
}

async function waitForServer(url, child) {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    if (child.exitCode !== null) throw new Error(`server exited with ${child.exitCode}`);
    try { return await fetch(url); } catch { await new Promise(resolve => setTimeout(resolve, 50)); }
  }
  throw new Error('server did not become reachable');
}

test('live HTTP regression: security headers, CSRF rejection, generic errors, and Retry-After', async () => {
  const port = await getFreePort();
  const child = spawn(process.execPath, ['server.js'], {
    cwd: projectRoot,
    env: { ...process.env, PORT: String(port), APP_ORIGIN: `http://127.0.0.1:${port}`, AI_PROVIDER: 'none', MUTATION_RATE_LIMIT_MAX: '10', AI_RATE_LIMIT_MAX: '1' },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  try {
    const base = `http://127.0.0.1:${port}`;
    const health = await waitForServer(`${base}/api/health`, child);
    assert.ok([200, 503].includes(health.status));
    assert.equal(health.headers.get('x-content-type-options'), 'nosniff');
    assert.match(health.headers.get('content-security-policy') || '', /default-src 'self'/);
    const mutatingRoutes = [
      ['POST', '/api/auth/logout'],
      ['PATCH', '/api/profile'],
      ['POST', '/api/sessions'],
      ['POST', '/api/practice/attempts'],
      ['PATCH', '/api/practice/attempts/not-an-id'],
      ['POST', '/api/ai/mentor']
    ];
    for (const [method, route] of mutatingRoutes) {
      const blocked = await fetch(`${base}${route}`, { method });
      assert.equal(blocked.status, 403, `${method} ${route} must reject requests without Origin/Referer`);
      assert.equal((await blocked.json()).error, 'This request was rejected because it was not same-origin.');
    }
    const allowedFirst = await fetch(`${base}/api/not-real`, { method: 'POST', headers: { Origin: base } });
    assert.equal(allowedFirst.status, 404);
    for (let i = 0; i < 9; i += 1) await fetch(`${base}/api/not-real`, { method: 'POST', headers: { Origin: base } });
    const limited = await fetch(`${base}/api/not-real`, { method: 'POST', headers: { Origin: base } });
    assert.equal(limited.status, 429);
    assert.ok(Number(limited.headers.get('retry-after')) >= 1);
    assert.equal((await limited.json()).error, 'Too many requests. Please try again later.');
    const aiFirst = await fetch(`${base}/api/ai/mentor`, { method: 'POST', headers: { Origin: base } });
    assert.equal(aiFirst.status, 401);
    const aiLimited = await fetch(`${base}/api/ai/mentor`, { method: 'POST', headers: { Origin: base } });
    assert.equal(aiLimited.status, 429);
    assert.ok(Number(aiLimited.headers.get('retry-after')) >= 1);
  } finally {
    child.kill('SIGTERM');
    await new Promise(resolve => child.once('exit', resolve));
  }
});

test('rate-limit identity ignores spoofed forwarded IPs unless the proxy peer is explicitly trusted', () => {
  const { clientIdentity, rateLimit, resetRateLimits } = require('../server/security');
  const oldTrust = process.env.TRUST_PROXY;
  const oldPeers = process.env.TRUSTED_PROXY_IPS;
  process.env.TRUST_PROXY = 'false';
  delete process.env.TRUSTED_PROXY_IPS;
  const first = requestFor({ cookie: 'stable=1', 'x-forwarded-for': '198.51.100.10' });
  const second = requestFor({ cookie: 'stable=1', 'x-forwarded-for': '198.51.100.11' });
  assert.equal(clientIdentity(first), clientIdentity(second));
  process.env.TRUST_PROXY = 'true';
  process.env.TRUSTED_PROXY_IPS = '127.0.0.1';
  assert.notEqual(clientIdentity(first), clientIdentity(second));
  process.env.TRUST_PROXY = oldTrust === undefined ? 'false' : oldTrust;
  if (oldPeers === undefined) delete process.env.TRUSTED_PROXY_IPS; else process.env.TRUSTED_PROXY_IPS = oldPeers;
  resetRateLimits();
  assert.equal(rateLimit(first, 'mutation').allowed, true);
});

test('Redis-compatible adapter uses namespaced atomic fixed-window increments', async () => {
  const { RedisRateLimitStore } = require('../server/rate-limit-store');
  const { rateLimitWithStore } = require('../server/security');
  const calls = [];
  const client = { eval: async (script, options) => { calls.push({ script, options }); return [2, 4500]; } };
  const store = new RedisRateLimitStore(client, { namespace: 'audit' });
  const result = await store.increment('mutation:identity', 60000);
  assert.equal(result.count, 2);
  assert.ok(result.resetAt > Date.now());
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].options.arguments, ['60000']);
  assert.match(calls[0].script, /INCR/);
  assert.match(calls[0].script, /PEXPIRE/);
  assert.match(calls[0].options.keys[0], /^audit:[a-f0-9]{64}$/);
  const limited = await rateLimitWithStore(requestFor(), 'mutation', store);
  assert.equal(limited.allowed, true);
  assert.equal(limited.remaining, 58);
});

test('malformed cookies and invalid JWTs fail safely', () => {
  const auth = require('../server/auth');
  const parsed = auth.parseCookies({ headers: { cookie: 'good=value%20ok; broken=%E0%A4%A; webdev_app_session=bad' } });
  assert.equal(parsed.good, 'value ok');
  assert.equal(parsed.broken, undefined);
  const oldSecret = process.env.APP_SESSION_SECRET;
  process.env.APP_SESSION_SECRET = 'audit-secret';
  assert.throws(() => auth.verifyJwt('not-a-valid-token'), error => error.statusCode === 401);
  const token = auth.signJwt({ iss: 'codecompass', typ: 'session', exp: Math.floor(Date.now() / 1000) + 60 });
  assert.equal(auth.verifyJwt(token).iss, 'codecompass');
  const cookie = auth.cookieHeader('webdev_app_session', token, { maxAge: 60, secure: true, sameSite: 'None', partitioned: true });
  assert.match(cookie, /HttpOnly/);
  assert.match(cookie, /Secure/);
  assert.match(cookie, /SameSite=None/);
  assert.match(cookie, /Partitioned/);
  if (oldSecret === undefined) delete process.env.APP_SESSION_SECRET; else process.env.APP_SESSION_SECRET = oldSecret;
});

test('OAuth callback rejects a validly encoded but wrong-origin or wrong-path state', async () => {
  const auth = require('../server/auth');
  const original = process.env.APP_ORIGIN;
  process.env.APP_ORIGIN = 'https://codecompass.example';
  const state = Buffer.from(JSON.stringify({ redirectUri: 'https://attacker.example/steal', nonce: 'nonce' })).toString('base64url');
  await assert.rejects(() => auth.finishOAuth({ headers: { cookie: `cc_oauth_state=${state}`, host: 'codecompass.example' } }, { setHeader() {} }, 'code', state), error => error.statusCode === 401);
  if (original === undefined) delete process.env.APP_ORIGIN; else process.env.APP_ORIGIN = original;
});

test('request parsing rejects arrays, null, oversized bodies, and malformed encoded paths safely', async () => {
  const { readJson, safePath } = require('../server/http');
  await assert.rejects(() => readJson(Readable.from(['null']), 100), error => error.code === 'INVALID_JSON_BODY' && error.statusCode === 400);
  await assert.rejects(() => readJson(Readable.from(['{"ok":true}']), 4), error => error.code === 'REQUEST_BODY_TOO_LARGE' && error.statusCode === 413);
  assert.throws(() => safePath('/api/%E0%A4%A'), error => error.code === 'MALFORMED_URL' && error.statusCode === 400);
});

test('external deployment mode fails closed without APP_ORIGIN and normalizes the exact configured origin', () => {
  const config = require('../server/config');
  const oldExternal = process.env.EXTERNAL_DEPLOYMENT;
  const oldOrigin = process.env.APP_ORIGIN;
  process.env.EXTERNAL_DEPLOYMENT = 'true';
  delete process.env.APP_ORIGIN;
  assert.throws(() => config.publicOriginFromRequest(requestFor({ host: 'attacker.example' })), error => error.code === 'APP_ORIGIN_REQUIRED' && error.statusCode === 503);
  process.env.APP_ORIGIN = 'https://codecompass.example/';
  assert.equal(config.publicOriginFromRequest(requestFor({ 'x-forwarded-host': 'attacker.example', 'x-forwarded-proto': 'http' })), 'https://codecompass.example');
  if (oldExternal === undefined) delete process.env.EXTERNAL_DEPLOYMENT; else process.env.EXTERNAL_DEPLOYMENT = oldExternal;
  if (oldOrigin === undefined) delete process.env.APP_ORIGIN; else process.env.APP_ORIGIN = oldOrigin;
});
