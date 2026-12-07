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

test('provider configuration and timeout failures retain stable internal codes', async () => {
  const provider = require('../server/ai/provider');
  const saved = {};
  for (const key of ['AI_PROVIDER', 'AI_BASE_URL', 'AI_API_KEY', 'AI_MODEL', 'MANUS_LLM_MODEL', 'AI_MODEL_DISCOVERY']) saved[key] = process.env[key];
  const originalFetch = global.fetch;
  try {
    process.env.AI_PROVIDER = 'openai-compatible';
    process.env.AI_BASE_URL = 'https://provider-a.example/v1';
    process.env.AI_API_KEY = 'test-key';
    delete process.env.AI_MODEL;
    delete process.env.MANUS_LLM_MODEL;
    process.env.AI_MODEL_DISCOVERY = 'false';
    provider.clearProviderCaches();
    await assert.rejects(() => provider.runMentor([]), error => error.code === 'AI_MODEL_NOT_CONFIGURED');

    process.env.AI_MODEL = 'model-a';
    provider.clearProviderCaches();
    global.fetch = async () => { throw Object.assign(new Error('aborted'), { name:'AbortError' }); };
    await assert.rejects(() => provider.runMentor([]), error => error.code === 'AI_PROVIDER_TIMEOUT');

    global.fetch = async () => ({ ok:false, status:503, headers:{ get:() => null }, json:async () => ({ error:{ message:'upstream unavailable' } }) });
    await assert.rejects(() => provider.runMentor([]), error => error.code === 'AI_PROVIDER_REQUEST_FAILED' && error.status === 503);
  } finally {
    global.fetch = originalFetch;
    for (const [key, value] of Object.entries(saved)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
    provider.clearProviderCaches();
  }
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

test('failed mentor retries preserve the session and do not duplicate the learner payload', async () => {
  const { execute, query } = require('../server/db');
  const { upsertUser, signJwt, cookieHeader } = require('../server/auth');
  const providerMock = http.createServer((req, res) => {
    if (req.url === '/v1/chat/completions') {
      res.writeHead(200, { 'Content-Type':'application/json' });
      return res.end(JSON.stringify({ choices:[{ message:{ content:'{"kind":"analysis"}' } }] }));
    }
    res.writeHead(404); res.end();
  });
  await new Promise(resolve => providerMock.listen(0, '127.0.0.1', resolve));
  const appPort = await getFreePort();
  const child = spawn(process.execPath, ['server.js'], {
    cwd: projectRoot,
    env: { ...process.env, PORT:String(appPort), APP_ORIGIN:`http://127.0.0.1:${appPort}`, AI_PROVIDER:'openai-compatible', AI_BASE_URL:`http://127.0.0.1:${providerMock.address().port}/v1`, AI_API_KEY:'test-key', AI_MODEL:'test-model', AI_MODEL_DISCOVERY:'false' },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  let user;
  try {
    await waitForServer(`http://127.0.0.1:${appPort}/api/health`, child);
    user = await upsertUser({ openId:`retry-audit-${Date.now()}-${Math.random()}`, provider:'retry-audit', name:'Retry Audit Learner' });
    const jti = require('crypto').randomUUID();
    await execute("INSERT INTO app_sessions (user_id,session_jti,expires_at,user_agent,ip_hash) VALUES (?,?,DATE_ADD(CURRENT_TIMESTAMP(3), INTERVAL 10 MINUTE),?,?)", [user.id, jti, 'retry-audit', 'audit']);
    const token = signJwt({ iss:'codecompass', appId:process.env.MANUS_PROJECT_ID, sub:String(user.id), userId:user.id, jti, iat:Math.floor(Date.now()/1000), exp:Math.floor(Date.now()/1000)+600 });
    const headers = { 'Content-Type':'application/json', Origin:`http://127.0.0.1:${appPort}`, Cookie:cookieHeader('webdev_app_session', token, { maxAge:600, secure:false, sameSite:'Lax' }) };
    const body = { action:'analysis', question:'Why does this fail?', code:'const x = undefined.value;', language:'JavaScript' };
    const firstResponse = await fetch(`http://127.0.0.1:${appPort}/api/ai/mentor`, { method:'POST', headers, body:JSON.stringify(body) });
    const first = await firstResponse.json();
    assert.equal(firstResponse.status, 502);
    assert.equal(first.code, 'AI_RESPONSE_INVALID');
    assert.ok(first.session_id);
    const secondResponse = await fetch(`http://127.0.0.1:${appPort}/api/ai/mentor`, { method:'POST', headers, body:JSON.stringify({ ...body, session_id:first.session_id }) });
    const second = await secondResponse.json();
    assert.equal(secondResponse.status, 502);
    assert.equal(second.code, 'AI_RESPONSE_INVALID');
    assert.equal(second.session_id, first.session_id);
    const [sessions] = await query('SELECT COUNT(*) AS count FROM learning_sessions WHERE user_id=?', [user.id]);
    const [messages] = await query("SELECT COUNT(*) AS count FROM session_messages WHERE user_id=? AND role='learner'", [user.id]);
    const [runs] = await query("SELECT COUNT(*) AS count FROM ai_runs WHERE user_id=? AND status='failed'", [user.id]);
    assert.equal(Number(sessions[0].count), 1);
    assert.equal(Number(messages[0].count), 1);
    assert.equal(Number(runs[0].count), 2);
  } finally {
    if (user) await execute('DELETE FROM users WHERE id=?', [user.id]);
    child.kill('SIGTERM');
    await new Promise(resolve => child.once('exit', resolve));
    await new Promise(resolve => providerMock.close(resolve));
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


test('teaching bands require demonstrated evidence and distinguish levels', () => {
  const { teachingBand } = require('../server/ai/mentor');
  const base = { profile: { experience_level: 'Advanced' }, skills: [] };
  assert.equal(teachingBand(base, 'JavaScript', 'arrays'), 'beginner');
  assert.equal(teachingBand({ ...base, skills: [{ skill_key: 'javascript arrays', demonstrated_evidence_count: 1, demonstrated_proficiency_score: 55, inferred_proficiency_score: 90 }] }, 'JavaScript', 'arrays'), 'intermediate');
  assert.equal(teachingBand({ ...base, skills: [{ skill_key: 'javascript arrays', demonstrated_evidence_count: 2, demonstrated_proficiency_score: 85, inferred_proficiency_score: 90 }] }, 'JavaScript', 'arrays'), 'advanced');
  assert.equal(teachingBand({ ...base, skills: [{ skill_key: 'javascript arrays', inferred_proficiency_score: 80, inferred_evidence_count: 2 }] }, 'JavaScript', 'arrays'), 'intermediate');
});

test('compact context is bounded, deterministic, and valid JSON', () => {
  const { compactContext, contextPrompt } = require('../server/ai/mentor');
  const context = { profile: { experience_level: 'Beginner', adaptive_summary: 'x'.repeat(10000) }, skills: Array.from({ length: 30 }, (_, i) => ({ skill_type: 'language', skill_key: `skill-${i}`, inferred_proficiency_score: i })), recent_progress: Array.from({ length: 20 }, (_, i) => ({ event_type: 'event', subject_key: String(i), metadata_json: 'y'.repeat(2000) })), recent_messages: Array.from({ length: 20 }, (_, i) => ({ role: 'user', message_type: 'question', content: `message-${i}-${'z'.repeat(3000)}` })) };
  const first = contextPrompt(context); const second = contextPrompt(context);
  assert.equal(first, second);
  assert.ok(first.length < 20000);
  assert.doesNotThrow(() => JSON.parse(first));
  assert.equal(compactContext(context).skills.length, 12);
});

test('mentor policies enforce progressive hints and hide solutions outside solution workflow', () => {
  const { applyMentorPolicy } = require('../server/ai/mentor');
  const output = { solution: 'full answer', should_reveal_solution: true, hints: [{ level: 1, text: 'inspect', rationale: 'predict' }, { level: 2, text: 'check index', rationale: 'narrow' }, { level: 3, text: 'use a guard', rationale: 'specific' }], exercise: { title: 'x' }, evaluation: { overall_score: 50 } };
  assert.equal(applyMentorPolicy(output, 'analysis', 3).solution, null);
  assert.equal(applyMentorPolicy(output, 'hint', 1).hints.length, 1);
  assert.equal(applyMentorPolicy(output, 'hint', 2).hints[0].level, 2);
  assert.equal(applyMentorPolicy(output, 'solution', 5).solution, 'full answer');
});

test('practice evaluation normalization ignores client score semantics and requires structured scores', () => {
  const { normalizeEvaluation } = require('../server/ai/practice');
  const normalized = normalizeEvaluation({ correctness_score: 88.4, reasoning_score: 70, understanding_score: 65, overall_score: 74.5, passed: true, feedback: 'Good work', strengths: ['clear'], improvements: ['edge case'], criteria_results: [{ criterion: 'handles empty input', met: true, evidence: 'guard present' }], confidence: 0.8, score: 10000 });
  assert.equal(normalized.overall_score, 74.5);
  assert.equal(normalized.score, undefined);
  assert.equal(normalized.criteria_results.length, 1);
  assert.equal(normalizeEvaluation({ overall_score: 40 }), null);
});

test('mentor prompts cover five languages and all educational workflows without invented execution claims', () => {
  const { mentorMessages } = require('../server/ai/mentor');
  for (const language of ['JavaScript', 'Python', 'C', 'C++', 'Java']) {
    for (const action of ['analysis', 'hint', 'explanation', 'review', 'solution', 'exercise']) {
      const prompt = mentorMessages({ action, language, question: 'Why does this fail?', code: 'return value;', hint_level: 2 }, { profile: {}, skills: [], recent_progress: [], recent_messages: [] }, action).map(item => item.content).join('\n');
      assert.match(prompt, new RegExp(language.replace('+', '\\+')));
      assert.match(prompt, /Never claim code executed|Do not claim code executed/);
      assert.match(prompt, /success criteria/);
    }
  }
});

test('completion path is server-evaluation gated in source', () => {
  const learning = fs.readFileSync(path.join(projectRoot, 'server/learning.js'), 'utf8');
  assert.match(learning, /source === 'server-ai'/);
  assert.match(learning, /PRACTICE_EVALUATION_REQUIRED/);
  assert.match(learning, /recordDemonstratedEvidence\(userId, rows\[0\], score\)/);
  assert.match(learning, /if \(score == null\) return/);
});

test('structured mentor schema rejects unsafe workflow and incomplete educational payloads', () => {
  const { validateMentorOutput } = require('../server/ai/schemas');
  const valid = { kind: 'analysis', headline: 'h', summary: 's', diagnosis: 'd', next_step: 'n', hints: [{ level: 1, text: 'inspect', rationale: 'predict' }], explanation: 'e', review_points: [], solution: null, exercise: null, evaluation: null, confidence: 0.5, should_reveal_solution: false, learned_signals: [], learner_model_update: '' };
  assert.match(validateMentorOutput({ ...valid, kind: 'not-a-workflow' }).join(';'), /kind is invalid/);
  assert.match(validateMentorOutput({ ...valid, hints: [{ level: 2, text: 'x', rationale: 'y' }, { level: 2, text: 'z', rationale: 'q' }] }).join(';'), /strictly increasing/);
  assert.match(validateMentorOutput({ ...valid, confidence: 2 }).join(';'), /confidence/);
  assert.match(validateMentorOutput({ ...valid, exercise: { title: 't', prompt: 'p', starter_code: '', success_criteria: ['one', 'two'] } }).join(';'), /at least three/);
  assert.match(validateMentorOutput({ ...valid, evaluation: { correctness_score: 50, passed: true } }).join(';'), /evaluation is invalid/);
  assert.match(validateMentorOutput({ ...valid, evaluation: { correctness_score: 50, reasoning_score: 50, understanding_score: 50, overall_score: 50, passed: true, feedback: 'f', strengths: [], improvements: [], criteria_results: [{ criterion: 'c', met: 'yes', evidence: 'e' }], confidence: 0.5 } }).join(';'), /evaluation is invalid/);
});


test('Phase 1 knowledge notebook migration is additive and applied with safe ownership constraints', async () => {
  const migration = fs.readFileSync(path.join(projectRoot, 'db/migrations/004_knowledge_notebook.sql'), 'utf8');
  assert.match(migration, /ALTER TABLE learner_profiles[\s\S]*knowledge_capture_enabled BOOLEAN NOT NULL DEFAULT TRUE/);
  assert.match(migration, /CREATE TABLE knowledge_entries/);
  assert.match(migration, /source_context_json JSON/);
  assert.match(migration, /ON DELETE SET NULL/);
  assert.match(migration, /CREATE TABLE knowledge_capture_jobs/);
  assert.doesNotMatch(migration, /DROP TABLE|DROP COLUMN|TRUNCATE/i);
  const { query } = require('../server/db');
  const [tables] = await query("SELECT table_name FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name IN ('knowledge_entries','knowledge_capture_jobs')");
  assert.deepEqual(new Set(tables.map(row => row.table_name)), new Set(['knowledge_entries', 'knowledge_capture_jobs']));
  const [columns] = await query("SELECT column_name, column_default, is_nullable FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='learner_profiles' AND column_name='knowledge_capture_enabled'");
  assert.equal(columns.length, 1);
  assert.equal(String(columns[0].column_default).toUpperCase(), '1');
  assert.equal(columns[0].is_nullable, 'NO');
});

test('profile capture setting is explicitly allowlisted, boolean-validated, defaulted on, and user-scoped', () => {
  const source = fs.readFileSync(path.join(projectRoot, 'server.js'), 'utf8');
  assert.match(source, /knowledge_capture_enabled, theme/);
  assert.match(source, /knowledge_capture_enabled:Boolean/);
  assert.match(source, /rule === Boolean && typeof input\[key\] !== 'boolean'/);
  assert.match(source, /WHERE user_id=\?/);
  assert.doesNotMatch(source, /knowledge_capture_enabled:String/);
  const migration = fs.readFileSync(path.join(projectRoot, 'db/migrations/004_knowledge_notebook.sql'), 'utf8');
  assert.match(migration, /knowledge_capture_enabled BOOLEAN NOT NULL DEFAULT TRUE/);
  assert.match(migration, /fk_knowledge_user FOREIGN KEY \(user_id\) REFERENCES users\(id\)/);
});

test('personal notebook service filters ordinary interactions and bounds source snapshots', () => {
  const knowledge = require('../server/knowledge');
  assert.equal(knowledge.meaningful({ question:'hello', mentor:{ summary:'A useful answer that is long enough', explanation:'This is a detailed explanation that would otherwise qualify.' } }), false);
  assert.equal(knowledge.meaningful({ question:'Why does my promise stay pending in this function?', mentor:{ summary:'Promise state and future value timing', explanation:'A promise represents a future result and this explanation is long enough to qualify.' } }), true);
  const snapshot=knowledge.buildSnapshot({ question:'q'.repeat(10000), code:'c'.repeat(50000), language:'JavaScript', mentor:{ headline:'h', summary:'s', explanation:'e', solution:'x' } });
  assert.ok(snapshot.question.length <= 4000);
  assert.ok(snapshot.code.length <= 30000);
  assert.ok(snapshot.mentor_response.explanation.length <= 12000);
});

test('notebook duplicate handling and ownership isolation are user-scoped', async () => {
  const { query } = require('../server/db');
  const knowledge = require('../server/knowledge');
  const [users] = await query('SELECT id FROM users ORDER BY id LIMIT 1');
  if (!users[0]) return;
  const userId=users[0].id;
  const input={title:`Audit notebook ${Date.now()}`, category:'Programming Concepts', language:'JavaScript', question:'Why does this async value need await?', mentor:{headline:'Async value',summary:'Promises represent future values.',explanation:'A promise is an object representing a future result; await reads that result inside an async function.',next_step:'Predict the value before awaiting.'}};
  const first=await knowledge.createEntry(userId,input);
  const second=await knowledge.createEntry(userId,input);
  assert.equal(second.duplicate,'exact');
  assert.equal((await knowledge.getEntry(0,first.entry.id)), null);
  const similar=await knowledge.createEntry(userId,{...input,mentor:{...input.mentor,explanation:'A different explanation: await pauses the async function until settlement, while the promise remains a separate object.'}});
  assert.equal(similar.duplicate,'similar');
  await knowledge.deleteEntry(userId,first.entry.id);
  await knowledge.deleteEntry(userId,similar.entry.id);
});

test('notebook API contracts enforce source ownership and manual saving without a second AI call', () => {
  const source=fs.readFileSync(path.join(projectRoot,'server/knowledge.js'),'utf8');
  assert.match(source,/session_messages WHERE id=\? AND session_id=\? AND user_id=\?/);
  assert.match(source,/knowledge_entries WHERE id=\? AND user_id=\?/);
  assert.match(source,/saveMentorMessage/);
  assert.doesNotMatch(source,/saveMentorMessage[\s\S]{0,1200}runMentor/);
  assert.match(fs.readFileSync(path.join(projectRoot,'server.js'),'utf8'),/mentor_message_id/);
});


test('mentor normalization tolerates provider contract drift without weakening workflow validation', () => {
  const { normalizeMentorOutput, validateMentorOutput } = require('../server/ai/schemas');
  const drifted = {
    kind:'analysis', headline:'h', summary:'s', diagnosis:'d', next_step:'n',
    hints:['inspect the input', 'predict the output'], explanation:'e', review_points:['r'],
    solution:'unexpected solution', exercise:{ task:'legacy shape', steps:[], success_criteria:['one'] },
    evaluation:{ correctness_score:100 }, confidence:0.7, should_reveal_solution:false,
    learned_signals:{ needs_conceptual_explanation:true },
    learner_model_update:{ notes:'Keep practicing predictions.' }
  };
  const normalized = normalizeMentorOutput(drifted);
  assert.deepEqual(normalized.hints[0], { level:1, text:'inspect the input', rationale:'Use this step to inspect or predict before changing the code.' });
  assert.equal(normalized.exercise, null);
  assert.equal(normalized.evaluation, null);
  assert.deepEqual(normalized.learned_signals, []);
  assert.equal(normalized.learner_model_update, 'Keep practicing predictions.');
  assert.deepEqual(validateMentorOutput(normalized), []);
});
