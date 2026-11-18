const http = require('http');
const fs = require('fs');
const path = require('path');
const { loadDotEnv, required, publicOriginFromRequest, cookieName } = require('./server/config');
const { databaseUrl, databaseHealth, query, execute } = require('./server/db');
const { AuthError, getAuthenticatedUser, requireUser, beginOAuth, finishOAuth, logout } = require('./server/auth');
const { send, json, redirect, readJson, safePath } = require('./server/http');

loadDotEnv();
const PORT = Number(process.env.PORT || 3000);
const ROOT = __dirname;
const MIME = { '.html':'text/html; charset=utf-8', '.css':'text/css; charset=utf-8', '.js':'text/javascript; charset=utf-8', '.json':'application/json; charset=utf-8', '.png':'image/png', '.jpg':'image/jpeg', '.svg':'image/svg+xml', '.ttf':'font/ttf', '.txt':'text/plain; charset=utf-8' };

function providerStatus() {
  const configured = Boolean(process.env.AI_PROVIDER && process.env.AI_PROVIDER !== 'none' && process.env.AI_API_KEY && process.env.AI_BASE_URL && process.env.AI_MODEL);
  return { configured, provider: configured ? process.env.AI_PROVIDER : null, message: configured ? 'Provider configured on the server.' : 'No AI provider is configured yet. Add server-side credentials to enable live mentor responses.' };
}
async function profileFor(userId) {
  const [rows] = await query('SELECT user_id, experience_level, learning_goal, teaching_style, solution_reveal_preference, plain_language_preference, celebrate_attempt_preference, theme, current_focus, adaptive_summary, created_at, updated_at FROM learner_profiles WHERE user_id=? LIMIT 1', [userId]);
  return rows[0] || null;
}
async function authStatus(req) {
  try {
    const user = await getAuthenticatedUser(req);
    if (!user) return { authenticated:false, configured:Boolean(databaseUrl()), loginUrl:'/api/auth/login', message:databaseUrl() ? 'Sign in to save your learning progress.' : 'Database configuration is required for account sign-in.' };
    return { authenticated:true, user, profile:await profileFor(user.id), logoutUrl:'/api/auth/logout' };
  } catch (error) { return { authenticated:false, configured:Boolean(databaseUrl()), loginUrl:'/api/auth/login', message:'Authentication is not available until the database is ready.' }; }
}
async function handleProfile(req, res, user) {
  if (req.method === 'GET') return json(res, 200, { user, profile: await profileFor(user.id) });
  if (req.method !== 'PATCH') return json(res, 405, { error:'Method not allowed.' });
  const input = await readJson(req, 64 * 1024);
  const allowed = {
    experience_level: ['Beginner','Intermediate','Advanced'],
    learning_goal: String,
    teaching_style: String,
    solution_reveal_preference: Boolean,
    plain_language_preference: Boolean,
    celebrate_attempt_preference: Boolean,
    theme: ['light','dark'],
    current_focus: String
  };
  const updates = []; const values = [];
  for (const [key, rule] of Object.entries(allowed)) {
    if (!(key in input)) continue;
    if (Array.isArray(rule) && !rule.includes(input[key])) return json(res, 400, { error:`Invalid ${key}.` });
    if (rule === String && typeof input[key] !== 'string') return json(res, 400, { error:`Invalid ${key}.` });
    if (rule === Boolean && typeof input[key] !== 'boolean') return json(res, 400, { error:`Invalid ${key}.` });
    const value = Array.isArray(rule) ? input[key] : rule === String ? input[key].slice(0, 160) : input[key];
    updates.push(`${key}=?`); values.push(value);
  }
  if (updates.length) { values.push(user.id); await execute(`UPDATE learner_profiles SET ${updates.join(', ')}, updated_at=CURRENT_TIMESTAMP(3) WHERE user_id=?`, values); }
  return json(res, 200, { user, profile: await profileFor(user.id) });
}
async function handleSessions(req, res, user) {
  if (req.method === 'GET') {
    const [rows] = await query('SELECT id, session_type, title, language, topic, status, started_at, completed_at FROM learning_sessions WHERE user_id=? ORDER BY started_at DESC LIMIT 50', [user.id]);
    return json(res, 200, { sessions:rows });
  }
  if (req.method !== 'POST') return json(res, 405, { error:'Method not allowed.' });
  const input = await readJson(req, 64 * 1024);
  const id = require('crypto').randomUUID();
  const title = String(input.title || 'Untitled mentor session').slice(0, 255);
  const language = input.language ? String(input.language).slice(0, 80) : null;
  const topic = input.topic ? String(input.topic).slice(0, 120) : null;
  await execute('INSERT INTO learning_sessions (id, user_id, session_type, title, language, topic) VALUES (?, ?, ?, ?, ?, ?)', [id, user.id, ['mentor','practice','review'].includes(input.session_type) ? input.session_type : 'mentor', title, language, topic]);
  if (input.code) await execute('INSERT INTO code_snapshots (session_id, user_id, language, filename, source_code) VALUES (?, ?, ?, ?, ?)', [id, user.id, language || 'text', input.filename ? String(input.filename).slice(0, 255) : null, String(input.code).slice(0, 200000)]);
  return json(res, 201, { session:{ id, title, language, topic, status:'active' } });
}
async function handleMentor(req, res) {
  let user;
  try { user = await requireUser(req); } catch (error) { return json(res, error.statusCode || 401, { error:error.message, code:'AUTH_REQUIRED' }); }
  const status = providerStatus();
  if (!status.configured) return json(res, 503, { ...status, code:'AI_PROVIDER_NOT_CONFIGURED' });
  try {
    const input = await readJson(req, 1024 * 1024);
    const prompt = `You are CodeCompass, a patient adaptive programming mentor. Guide rather than immediately solving. Learner level: ${input.level || 'Intermediate'}. Language: ${input.language || 'JavaScript'}. Code:\n${input.code || '(no code submitted)'}\nQuestion:\n${input.question || '(no question submitted)'}`;
    const upstream = await fetch(`${process.env.AI_BASE_URL.replace(/\/$/, '')}/chat/completions`, { method:'POST', headers:{'Content-Type':'application/json','Authorization':`Bearer ${process.env.AI_API_KEY}`}, body:JSON.stringify({ model:process.env.AI_MODEL, temperature:0.3, messages:[{role:'system',content:'You are a precise, encouraging programming tutor. Give one useful next step before a full solution.'},{role:'user',content:prompt}] }) });
    const data = await upstream.json();
    if (!upstream.ok) return json(res, 502, { configured:true, error:'The configured AI provider returned an error.', detail:data.error?.message || 'Upstream request failed.' });
    const answer = data.choices?.[0]?.message?.content;
    if (!answer) return json(res, 502, { configured:true, error:'The provider returned no mentor response.' });
    await execute('INSERT INTO progress_events (user_id, event_type, subject_key, metadata_json) VALUES (?, ?, ?, ?)', [user.id, 'mentor_request', input.language || 'unknown', JSON.stringify({ questionLength:String(input.question || '').length })]);
    return json(res, 200, { configured:true, provider:status.provider, answer });
  } catch (error) { return json(res, error.statusCode || 400, { configured:true, error:'Could not process the mentor request.', detail:error.message }); }
}
async function handleApi(req, res, pathname, url) {
  if (pathname === '/api/ai/status' && req.method === 'GET') return json(res, 200, providerStatus());
  if (pathname === '/api/health' && req.method === 'GET') {
    try { await databaseHealth(); return json(res, 200, { ok:true, database:true, ai:providerStatus().configured }); }
    catch (error) { return json(res, 503, { ok:false, database:false, error:'Database is not ready.' }); }
  }
  if (pathname === '/api/auth/status' && req.method === 'GET') return json(res, 200, await authStatus(req));
  if (pathname === '/api/auth/login' && req.method === 'GET') {
    try { return redirect(res, await beginOAuth(req, res, url.searchParams.get('origin'))); }
    catch (error) { return json(res, 503, { error:error.message, code:'AUTH_NOT_CONFIGURED' }); }
  }
  if (pathname === '/api/auth/callback' && req.method === 'GET') {
    if (url.searchParams.get('error')) return json(res, 400, { error:'OAuth sign-in was cancelled or denied.', detail:url.searchParams.get('error_description') || url.searchParams.get('error') });
    try { const origin = await finishOAuth(req, res, url.searchParams.get('code'), url.searchParams.get('state')); return redirect(res, `${origin}/`); }
    catch (error) { return json(res, error.statusCode || 400, { error:error.message, code:'AUTH_CALLBACK_FAILED' }); }
  }
  if (pathname === '/api/auth/logout' && req.method === 'POST') { await logout(req, res); return json(res, 200, { authenticated:false }); }
  if (pathname === '/api/me' && req.method === 'GET') { try { const user=await requireUser(req); return json(res, 200, { user, profile:await profileFor(user.id) }); } catch (error) { return json(res, 401, { error:error.message, code:'AUTH_REQUIRED' }); } }
  if (pathname === '/api/profile') { try { return await handleProfile(req, res, await requireUser(req)); } catch (error) { return json(res, error.statusCode || 500, { error:error.message, code:error.statusCode === 401 ? 'AUTH_REQUIRED' : 'PROFILE_FAILED' }); } }
  if (pathname === '/api/sessions') { try { return await handleSessions(req, res, await requireUser(req)); } catch (error) { return json(res, error.statusCode || 500, { error:error.message, code:error.statusCode === 401 ? 'AUTH_REQUIRED' : 'SESSIONS_FAILED' }); } }
  if (pathname === '/api/ai/mentor' && req.method === 'POST') return handleMentor(req, res);
  return null;
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url || '/', publicOriginFromRequest(req));
    const pathname = url.pathname;
    if (pathname.startsWith('/api/')) { const handled = await handleApi(req, res, pathname, url); if (handled !== null) return; return json(res, 404, { error:'API route not found.' }); }
    if (pathname === '/manus-routes.json') return send(res, 200, 'application/json; charset=utf-8', fs.readFileSync(path.join(ROOT, 'public', 'manus-routes.json')));
    let requestPath = safePath(req.url);
    if (!requestPath) return send(res, 400, 'text/plain; charset=utf-8', 'Bad request');
    if (requestPath === '/') requestPath = '/index.html';
    const filePath = path.resolve(ROOT, `.${requestPath}`);
    if (!filePath.startsWith(`${ROOT}${path.sep}`) || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) return send(res, 404, 'text/plain; charset=utf-8', 'Not found');
    const ext = path.extname(filePath).toLowerCase();
    return send(res, 200, MIME[ext] || 'application/octet-stream', fs.readFileSync(filePath));
  } catch (error) {
    if (res.headersSent) return res.end();
    return json(res, error.statusCode || 500, { error:error.message || 'Internal server error.' });
  }
});
server.listen(PORT, '0.0.0.0', () => console.log(`CodeCompass AI listening on ${PORT}`));
