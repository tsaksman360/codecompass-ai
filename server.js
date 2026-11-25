const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

function loadDotEnv() {
  const envPath = path.join(__dirname, '.env');
  if (!fs.existsSync(envPath)) return;
  for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (match && !process.env[match[1]]) process.env[match[1]] = match[2].replace(/^['"]|['"]$/g, '');
  }
}
loadDotEnv();

const PORT = Number(process.env.PORT || 3000);
const ROOT = __dirname;
const MIME = { '.html':'text/html; charset=utf-8', '.css':'text/css; charset=utf-8', '.js':'text/javascript; charset=utf-8', '.json':'application/json; charset=utf-8', '.png':'image/png', '.jpg':'image/jpeg', '.svg':'image/svg+xml', '.ico':'image/x-icon' };
const MODEL_CACHE = new Map();
const LIMITS = {
  ai: { windowMs: Number(process.env.AI_RATE_WINDOW_MS || 60_000), max: Number(process.env.AI_RATE_MAX || 12) },
  writes: { windowMs: Number(process.env.WRITE_RATE_WINDOW_MS || 60_000), max: Number(process.env.WRITE_RATE_MAX || 30) }
};
const rateBuckets = new Map();

function requestId(req) { return String(req.headers['x-request-id'] || crypto.randomUUID()).slice(0, 80); }
function safeEndpoint(value) { try { const url = new URL(value); return `${url.origin}${url.pathname}`; } catch { return '<invalid-provider-url>'; } }
function logError(event, details = {}) {
  const safe = { event, at: new Date().toISOString(), ...details };
  delete safe.apiKey; delete safe.authorization; delete safe.prompt; delete safe.code; delete safe.question;
  console.error(JSON.stringify(safe));
}
function send(res, code, type, body, headers = {}) {
  res.writeHead(code, {
    'Content-Type': type,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=()',
    'Content-Security-Policy': "default-src 'self'; base-uri 'self'; form-action 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'; connect-src 'self'; font-src 'self' data:",
    ...headers
  });
  res.end(body);
}
function json(res, code, payload, headers = {}) { return send(res, code, 'application/json; charset=utf-8', JSON.stringify(payload), headers); }
function publicOrigin(req) {
  if (process.env.APP_ORIGIN) return process.env.APP_ORIGIN.replace(/\/$/, '');
  const proto = String(req.headers['x-forwarded-proto'] || 'http').split(',')[0].trim();
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || `localhost:${PORT}`).split(',')[0].trim();
  return `${proto}://${host}`;
}
function originAllowed(req) {
  const origin = req.headers.origin;
  if (!origin) return true; // allows CLI/server-to-server use; browser requests carry Origin.
  try { return new URL(origin).origin === new URL(publicOrigin(req)).origin; } catch { return false; }
}
function clientKey(req) { return String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || 'unknown').split(',')[0].trim(); }
function rateLimit(req, bucketName) {
  const config = LIMITS[bucketName];
  const key = `${bucketName}:${clientKey(req)}`;
  const now = Date.now();
  let bucket = rateBuckets.get(key);
  if (!bucket || now - bucket.startedAt >= config.windowMs) bucket = { startedAt: now, count: 0 };
  bucket.count += 1; rateBuckets.set(key, bucket);
  if (rateBuckets.size > 5000) for (const [entryKey, entry] of rateBuckets) if (now - entry.startedAt >= config.windowMs) rateBuckets.delete(entryKey);
  const retryAfter = Math.max(1, Math.ceil((bucket.startedAt + config.windowMs - now) / 1000));
  return { allowed: bucket.count <= config.max, retryAfter, remaining: Math.max(0, config.max - bucket.count) };
}
function providerConfig() {
  return { provider: process.env.AI_PROVIDER || 'none', baseUrl: String(process.env.AI_BASE_URL || '').replace(/\/$/, ''), apiKey: process.env.AI_API_KEY || '', explicitModel: process.env.AI_MODEL || '', discovery: process.env.AI_MODEL_DISCOVERY !== 'false' };
}
function cacheKey(config) {
  const keyFingerprint = crypto.createHash('sha256').update(config.apiKey).digest('hex').slice(0, 16);
  return `${config.provider}|${config.baseUrl}|${keyFingerprint}|${config.discovery}`;
}
async function discoverModel(config) {
  const key = cacheKey(config); const ttl = Number(process.env.AI_MODEL_DISCOVERY_TTL_MS || 300_000); const cached = MODEL_CACHE.get(key);
  if (cached && cached.expiresAt > Date.now()) return cached.model;
  const response = await fetch(`${config.baseUrl}/models`, { headers: { Authorization: `Bearer ${config.apiKey}`, Accept: 'application/json' }, signal: AbortSignal.timeout(5000) });
  if (!response.ok) throw new Error(`model discovery returned ${response.status}`);
  const data = await response.json(); const models = Array.isArray(data.data) ? data.data : Array.isArray(data.models) ? data.models : [];
  const ids = models.map(item => String(item.id || item.name || '')).filter(Boolean);
  if (!ids.length) throw new Error('model discovery returned no usable models');
  const model = ids.find(id => /code|instruct|chat|gpt|claude|llama|qwen/i.test(id)) || ids[0];
  MODEL_CACHE.set(key, { model, expiresAt: Date.now() + ttl });
  return model;
}
async function resolveModel(config) {
  if (config.explicitModel) return { model: config.explicitModel, source: 'explicit' };
  if (!config.discovery) return { model: null, source: 'disabled' };
  return { model: await discoverModel(config), source: 'discovered' };
}
async function providerStatus() {
  const config = providerConfig();
  if (config.provider === 'none' || !config.baseUrl || !config.apiKey) return { configured: false, provider: null, model: null, modelSource: null, message: 'No AI provider is configured yet. Add server-side credentials to enable live mentor responses.' };
  try { const selected = await resolveModel(config); return { configured: Boolean(selected.model), provider: config.provider, model: selected.model, modelSource: selected.source, message: selected.model ? 'Provider configured on the server.' : 'No model is configured.' }; }
  catch (error) { logError('ai_model_status_failed', { provider: config.provider, baseUrl: safeEndpoint(config.baseUrl), message: error.message }); return { configured: false, provider: config.provider, model: null, modelSource: null, message: 'AI provider is configured but model selection is unavailable.' }; }
}
function readBody(req, maxBytes = 512 * 1024) { return new Promise((resolve, reject) => { let body = ''; req.on('data', chunk => { body += chunk; if (Buffer.byteLength(body) > maxBytes) { reject(new Error('request body too large')); req.destroy(); } }); req.on('end', () => resolve(body)); req.on('error', reject); }); }
async function handleMentor(req, res, id) {
  if (!originAllowed(req)) return json(res, 403, { error: 'Request origin is not allowed.', code: 'ORIGIN_REJECTED' });
  const limit = rateLimit(req, 'ai'); if (!limit.allowed) return json(res, 429, { error: 'Too many mentor requests. Please try again shortly.', code: 'RATE_LIMITED' }, { 'Retry-After': String(limit.retryAfter), 'X-RateLimit-Remaining': '0' });
  const config = providerConfig();
  try {
    if (config.provider === 'none' || !config.baseUrl || !config.apiKey) return json(res, 503, { configured: false, error: 'Live mentor service is not configured.', code: 'AI_NOT_CONFIGURED' });
    const selected = await resolveModel(config);
    if (!selected.model) return json(res, 503, { configured: false, error: 'No AI model is configured.', code: 'AI_MODEL_NOT_CONFIGURED' });
    const input = JSON.parse(await readBody(req));
    const action = String(input.action || 'analysis').slice(0, 32); const hintLevel = Math.max(1, Math.min(5, Number(input.hintLevel || input.hint_level || 1)));
    const prompt = `You are CodeCompass, a patient adaptive programming mentor. Workflow: ${action}. If this is a hint request, provide hint level ${hintLevel} only and do not reveal the full solution unless explicitly requested. Learner level: ${input.level || 'Intermediate'}. Language: ${input.language || 'JavaScript'}. Code:\n${input.code || '(no code submitted)'}\nQuestion:\n${input.question || '(no question submitted)'}`;
    const upstream = await fetch(`${config.baseUrl}/chat/completions`, { method:'POST', headers:{'Content-Type':'application/json','Authorization':`Bearer ${config.apiKey}`}, body:JSON.stringify({ model:selected.model, temperature:0.3, messages:[{role:'system',content:'You are a precise, encouraging programming tutor. Guide the learner and respect progressive disclosure.'},{role:'user',content:prompt}] }), signal: AbortSignal.timeout(Number(process.env.AI_TIMEOUT_MS || 30_000)) });
    const data = await upstream.json().catch(() => ({}));
    if (!upstream.ok) { logError('ai_provider_error', { requestId:id, provider:config.provider, model:selected.model, status:upstream.status }); return json(res, 502, { configured: true, error: 'The mentor service is temporarily unavailable.', code: 'AI_PROVIDER_ERROR' }); }
    const answer = data.choices?.[0]?.message?.content;
    if (!answer) { logError('ai_empty_response', { requestId:id, provider:config.provider, model:selected.model }); return json(res, 502, { configured: true, error: 'The mentor service returned no usable response.', code: 'AI_EMPTY_RESPONSE' }); }
    return json(res, 200, { configured:true, provider:config.provider, model:selected.model, modelSource:selected.source, action, hintLevel, answer }, { 'X-RateLimit-Remaining': String(limit.remaining) });
  } catch (error) {
    logError('ai_request_failed', { requestId:id, provider:config.provider, baseUrl:safeEndpoint(config.baseUrl), message:error.message });
    if (error instanceof SyntaxError) return json(res, 400, { error: 'The mentor request was not valid JSON.', code: 'INVALID_JSON' });
    return json(res, 502, { configured: Boolean(config.apiKey && config.baseUrl), error: 'The mentor service is temporarily unavailable.', code: 'AI_REQUEST_FAILED' });
  }
}
const server = http.createServer(async (req, res) => {
  const id = requestId(req); const url = new URL(req.url || '/', publicOrigin(req));
  if (url.pathname === '/api/health' && req.method === 'GET') return json(res, 200, { ok:true, service:'codecompass', ai: (await providerStatus()).configured, timestamp:new Date().toISOString() });
  if (url.pathname === '/api/ai/status' && req.method === 'GET') return json(res, 200, await providerStatus());
  if (url.pathname === '/api/ai/mentor' && req.method === 'POST') return handleMentor(req, res, id);
  if (req.method !== 'GET' && req.method !== 'HEAD') { const limit = rateLimit(req, 'writes'); if (!limit.allowed) return json(res, 429, { error:'Too many requests. Please try again shortly.', code:'RATE_LIMITED' }, { 'Retry-After':String(limit.retryAfter) }); if (!originAllowed(req)) return json(res, 403, { error:'Request origin is not allowed.', code:'ORIGIN_REJECTED' }); }
  if (url.pathname === '/manus-routes.json') return send(res, 200, MIME['.json'], fs.readFileSync(path.join(ROOT, 'public', 'manus-routes.json')));
  let requestPath = decodeURIComponent(url.pathname); if (requestPath === '/') requestPath = '/index.html';
  const filePath = path.resolve(ROOT, `.${requestPath}`);
  if (!filePath.startsWith(ROOT) || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) return send(res, 404, 'text/plain; charset=utf-8', 'Not found');
  const ext = path.extname(filePath).toLowerCase(); return send(res, 200, MIME[ext] || 'application/octet-stream', fs.readFileSync(filePath));
});
server.listen(PORT, '0.0.0.0', () => console.log(`CodeCompass AI listening on ${PORT}`));
