const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { loadDotEnv, publicOriginFromRequest } = require('./server/config');
const { databaseUrl, databaseHealth, query, execute } = require('./server/db');
const { getAuthenticatedUser, requireUser, beginOAuth, finishOAuth, logout } = require('./server/auth');
const { send, json, redirect, readJson, safePath } = require('./server/http');
const { providerStatus, runMentor } = require('./server/ai/provider');
const { learnerContext, contextPrompt } = require('./server/ai/context');
const { dashboardFor, practiceFor, historyFor, conceptsFor, startPracticeAttempt, updatePracticeAttempt, refreshDashboardMetrics } = require('./server/learning');

loadDotEnv();
const PORT = Number(process.env.PORT || 3000);
const ROOT = __dirname;
const MIME = { '.html':'text/html; charset=utf-8', '.css':'text/css; charset=utf-8', '.js':'text/javascript; charset=utf-8', '.json':'application/json; charset=utf-8', '.png':'image/png', '.jpg':'image/jpeg', '.svg':'image/svg+xml', '.ttf':'font/ttf', '.txt':'text/plain; charset=utf-8' };
const WORKFLOWS = new Set(['analysis','hint','explanation','solution','review','exercise']);
const MESSAGE_TYPES = { analysis:'observation', hint:'hint', explanation:'explanation', solution:'solution', review:'review', exercise:'observation' };

async function profileFor(userId) {
  const [rows] = await query('SELECT user_id, experience_level, learning_goal, teaching_style, solution_reveal_preference, plain_language_preference, celebrate_attempt_preference, theme, current_focus, adaptive_summary, created_at, updated_at FROM learner_profiles WHERE user_id=? LIMIT 1', [userId]);
  return rows[0] || null;
}
async function authStatus(req) {
  try {
    const user = await getAuthenticatedUser(req);
    if (!user) return { authenticated:false, configured:Boolean(databaseUrl()), loginUrl:'/api/auth/login', message:databaseUrl() ? 'Sign in to save your learning progress.' : 'Database configuration is required for account sign-in.' };
    return { authenticated:true, user, profile:await profileFor(user.id), logoutUrl:'/api/auth/logout' };
  } catch { return { authenticated:false, configured:Boolean(databaseUrl()), loginUrl:'/api/auth/login', message:'Authentication is not available until the database is ready.' }; }
}
async function handleProfile(req, res, user) {
  if (req.method === 'GET') return json(res, 200, { user, profile: await profileFor(user.id) });
  if (req.method !== 'PATCH') return json(res, 405, { error:'Method not allowed.' });
  const input = await readJson(req, 64 * 1024);
  const allowed = { experience_level:['Beginner','Intermediate','Advanced'], learning_goal:String, teaching_style:String, solution_reveal_preference:Boolean, plain_language_preference:Boolean, celebrate_attempt_preference:Boolean, theme:['light','dark'], current_focus:String };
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
  const id = crypto.randomUUID(); const title = String(input.title || 'Untitled mentor session').slice(0, 255); const language = input.language ? String(input.language).slice(0, 80) : null; const topic = input.topic ? String(input.topic).slice(0, 120) : null;
  await execute('INSERT INTO learning_sessions (id, user_id, session_type, title, language, topic) VALUES (?, ?, ?, ?, ?, ?)', [id, user.id, ['mentor','practice','review'].includes(input.session_type) ? input.session_type : 'mentor', title, language, topic]);
  if (input.code) await execute('INSERT INTO code_snapshots (session_id, user_id, language, filename, source_code) VALUES (?, ?, ?, ?, ?)', [id, user.id, language || 'text', input.filename ? String(input.filename).slice(0, 255) : null, String(input.code).slice(0, 200000)]);
  await refreshDashboardMetrics(user.id);
  return json(res, 201, { session:{ id, title, language, topic, status:'active' } });
}
async function ensureMentorSession(user, input) {
  const requested = typeof input.session_id === 'string' ? input.session_id : '';
  if (requested) { const [rows] = await query('SELECT id FROM learning_sessions WHERE id=? AND user_id=? LIMIT 1', [requested, user.id]); if (rows[0]) return requested; }
  const id = crypto.randomUUID();
  await execute('INSERT INTO learning_sessions (id, user_id, session_type, title, language, topic) VALUES (?, ?, \'mentor\', ?, ?, ?)', [id, user.id, String(input.title || 'Adaptive mentor session').slice(0, 255), String(input.language || 'JavaScript').slice(0, 80), String(input.topic || input.language || 'programming').slice(0, 120)]);
  return id;
}
function mentorMessages(input, context, action) {
  const outputContract = `Return exactly one JSON object with these required keys: kind, headline, summary, diagnosis, next_step, hints, explanation, review_points, solution, exercise, confidence, should_reveal_solution, learned_signals, learner_model_update. kind must be ${action}. hints is an array of {level:number,text:string,rationale:string}. solution is a string or null. exercise is null or {title,prompt,starter_code,success_criteria}. learned_signals is an array of {skill_key,skill_type,evidence,direction,confidence}. Do not use Markdown fences or add commentary outside JSON.`;
  const system = `You are CodeCompass, an adaptive programming mentor. Your job is to improve the learner's reasoning, not merely output code. Be precise, encouraging, and honest. Start from the learner's current evidence and profile. Use one smallest next step, then progressively deepen. Never invent runtime results. For solution workflow, explain the reasoning and reveal a solution only when requested. ${outputContract}`;
  const user = `Learner context:\n${contextPrompt(context)}\n\nCurrent request:\n${JSON.stringify({ action, level:input.level, language:input.language, question:input.question, code:input.code, requestedHintLevel:input.hint_level }, null, 2).slice(0, 30000)}\n\nAdaptation rules: honor solution_reveal_preference, plain_language_preference, and teaching_style; distinguish a syntax error from a conceptual gap; attach skill signals only when the evidence supports them.`;
  return [{ role:'system', content:system }, { role:'user', content:user }];
}
async function recordSkillSignals(userId, signals) {
  for (const signal of signals || []) {
    const scoreDelta = signal.direction === 'strengthen' ? Math.min(8, 2 + Number(signal.confidence || 0) * 4) : signal.direction === 'weaken' ? -Math.min(3, 1 + Number(signal.confidence || 0) * 2) : 0;
    await execute(`INSERT INTO learner_skills (user_id, skill_type, skill_key, proficiency_score, confidence_score, evidence_count, last_evaluated_at) VALUES (?, ?, ?, ?, ?, 1, CURRENT_TIMESTAMP(3)) ON DUPLICATE KEY UPDATE proficiency_score=LEAST(100, GREATEST(0, proficiency_score + ?)), confidence_score=GREATEST(confidence_score, ?), evidence_count=evidence_count+1, last_evaluated_at=CURRENT_TIMESTAMP(3)`, [userId, signal.skill_type, signal.skill_key.slice(0, 120), Math.max(0, scoreDelta), Math.max(0, Math.min(1, Number(signal.confidence || 0))), scoreDelta, Math.max(0, Math.min(1, Number(signal.confidence || 0)))]);
  }
}
async function handleMentor(req, res) {
  let user;
  try { user = await requireUser(req); } catch (error) { return json(res, error.statusCode || 401, { error:error.message, code:'AUTH_REQUIRED' }); }
  const status = providerStatus();
  if (!status.configured) return json(res, 503, { ...status, code:'AI_PROVIDER_NOT_CONFIGURED' });
  let aiRunId = null; let sessionId = null; const started = Date.now();
  try {
    const input = await readJson(req, 1024 * 1024); const action = WORKFLOWS.has(input.action) ? input.action : 'analysis';
    input.question = String(input.question || '').slice(0, 6000); input.code = String(input.code || '').slice(0, 30000); input.language = String(input.language || 'JavaScript').slice(0, 80);
    sessionId = await ensureMentorSession(user, input);
    const context = await learnerContext(user.id, sessionId);
    await execute('INSERT INTO session_messages (session_id, user_id, role, message_type, content) VALUES (?, ?, \'learner\', ?, ?)', [sessionId, user.id, input.question ? 'question' : 'attempt', JSON.stringify({ question:input.question, code:input.code, language:input.language })]);
    if (input.code) await execute('INSERT INTO code_snapshots (session_id, user_id, language, filename, source_code) VALUES (?, ?, ?, ?, ?)', [sessionId, user.id, input.language, input.filename ? String(input.filename).slice(0, 255) : null, input.code]);
    const [runRows] = await execute('INSERT INTO ai_runs (user_id, session_id, provider, model, workflow_type, status) VALUES (?, ?, ?, ?, ?, \'started\')', [user.id, sessionId, status.provider, status.model, action]); aiRunId = runRows.insertId;
    const result = await runMentor(mentorMessages(input, context, action));
    if (action === 'solution' && result.data.solution) result.data.should_reveal_solution = true;
    if (action !== 'solution') { result.data.solution = null; result.data.should_reveal_solution = false; }
    const latency = Date.now() - started; const usage = result.usage || {};
    await execute('UPDATE ai_runs SET model=?, input_tokens=?, output_tokens=?, latency_ms=?, status=\'succeeded\' WHERE id=?', [result.model, usage.prompt_tokens || null, usage.completion_tokens || null, latency, aiRunId]);
    const mentorContent = JSON.stringify(result.data);
    await execute('INSERT INTO session_messages (session_id, user_id, role, message_type, content, is_solution) VALUES (?, ?, \'mentor\', ?, ?, ?)', [sessionId, user.id, MESSAGE_TYPES[action], mentorContent, action === 'solution' || result.data.should_reveal_solution ? 1 : 0]);
    await execute('INSERT INTO progress_events (user_id, event_type, subject_key, metadata_json) VALUES (?, ?, ?, ?)', [user.id, 'mentor_workflow_completed', input.language, JSON.stringify({ action, confidence:result.data.confidence, sessionId, aiRunId })]);
    await recordSkillSignals(user.id, result.data.learned_signals);
    if (result.data.learner_model_update) await execute('UPDATE learner_profiles SET adaptive_summary=?, updated_at=CURRENT_TIMESTAMP(3) WHERE user_id=?', [result.data.learner_model_update.slice(0, 4000), user.id]);
    await refreshDashboardMetrics(user.id);
    return json(res, 200, { configured:true, provider:status.provider, model:result.model, session_id:sessionId, action, mentor:result.data, usage:result.usage || null });
  } catch (error) {
    if (aiRunId) await execute('UPDATE ai_runs SET latency_ms=?, status=\'failed\', error_code=? WHERE id=?', [Date.now() - started, String(error.code || error.message || 'AI_FAILURE').slice(0, 120), aiRunId]).catch(() => {});
    const statusCode = error.code === 'AI_PROVIDER_NOT_CONFIGURED' ? 503 : error.status === 429 ? 429 : 502;
    return json(res, statusCode, { configured:true, error:'The mentor workflow could not complete.', code:error.code || 'AI_WORKFLOW_FAILED', detail:error.message, session_id:sessionId });
  }
}
async function handleLearningApi(req, res, pathname, url, user) {
  if (pathname === '/api/dashboard' && req.method === 'GET') return json(res, 200, await dashboardFor(user.id));
  if (pathname === '/api/practice' && req.method === 'GET') return json(res, 200, { exercises:await practiceFor(user.id, { language:url.searchParams.get('language'), topic:url.searchParams.get('topic') }) });
  if (pathname === '/api/practice/attempts' && req.method === 'POST') return json(res, 201, { attempt:await startPracticeAttempt(user.id, await readJson(req, 64 * 1024)) });
  if (pathname.startsWith('/api/practice/attempts/') && req.method === 'PATCH') return json(res, 200, { attempt:await updatePracticeAttempt(user.id, pathname.split('/').pop(), await readJson(req, 256 * 1024)) });
  if (pathname === '/api/history' && req.method === 'GET') return json(res, 200, await historyFor(user.id));
  if (pathname === '/api/concepts' && req.method === 'GET') return json(res, 200, { concepts:await conceptsFor(user.id) });
  return null;
}
async function handleApi(req, res, pathname, url) {
  if (pathname === '/api/ai/status' && req.method === 'GET') return json(res, 200, providerStatus());
  if (pathname === '/api/health' && req.method === 'GET') { try { await databaseHealth(); return json(res, 200, { ok:true, database:true, ai:providerStatus().configured }); } catch { return json(res, 503, { ok:false, database:false, error:'Database is not ready.' }); } }
  if (pathname === '/api/auth/status' && req.method === 'GET') return json(res, 200, await authStatus(req));
  if (pathname === '/api/auth/login' && req.method === 'GET') { try { return redirect(res, await beginOAuth(req, res, url.searchParams.get('origin'))); } catch (error) { return json(res, error.statusCode || 503, { error:error.message, code:'AUTH_START_FAILED' }); } }
  if (pathname === '/api/auth/callback' && req.method === 'GET') { if (url.searchParams.get('error')) return json(res, 400, { error:'OAuth sign-in was cancelled or denied.', detail:url.searchParams.get('error_description') || url.searchParams.get('error') }); try { const origin = await finishOAuth(req, res, url.searchParams.get('code'), url.searchParams.get('state')); return redirect(res, `${origin}/`); } catch (error) { return json(res, error.statusCode || 400, { error:error.message, code:'AUTH_CALLBACK_FAILED' }); } }
  if (pathname === '/api/auth/logout' && req.method === 'POST') { await logout(req, res); return json(res, 200, { authenticated:false }); }
  if (pathname === '/api/me' && req.method === 'GET') { try { const user=await requireUser(req); return json(res, 200, { user, profile:await profileFor(user.id) }); } catch (error) { return json(res, 401, { error:error.message, code:'AUTH_REQUIRED' }); } }
  if (pathname === '/api/profile') { try { return await handleProfile(req, res, await requireUser(req)); } catch (error) { return json(res, error.statusCode || 500, { error:error.message, code:error.statusCode === 401 ? 'AUTH_REQUIRED' : 'PROFILE_FAILED' }); } }
  if (pathname === '/api/sessions') { try { return await handleSessions(req, res, await requireUser(req)); } catch (error) { return json(res, error.statusCode || 500, { error:error.message, code:error.statusCode === 401 ? 'AUTH_REQUIRED' : 'SESSIONS_FAILED' }); } }
  if (pathname === '/api/dashboard' || pathname === '/api/practice' || pathname === '/api/practice/attempts' || pathname.startsWith('/api/practice/attempts/') || pathname === '/api/history' || pathname === '/api/concepts') { try { const user=await requireUser(req); return await handleLearningApi(req, res, pathname, url, user); } catch (error) { return json(res, error.statusCode || 500, { error:error.message, code:error.statusCode === 401 ? 'AUTH_REQUIRED' : 'LEARNING_API_FAILED' }); } }
  if (pathname === '/api/ai/mentor' && req.method === 'POST') return handleMentor(req, res);
  return null;
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url || '/', publicOriginFromRequest(req)); const pathname = url.pathname;
    if (pathname.startsWith('/api/')) { const handled = await handleApi(req, res, pathname, url); if (handled !== null) return; return json(res, 404, { error:'API route not found.' }); }
    if (pathname === '/manus-routes.json') return send(res, 200, 'application/json; charset=utf-8', fs.readFileSync(path.join(ROOT, 'public', 'manus-routes.json')));
    let requestPath = safePath(req.url); if (!requestPath) return send(res, 400, 'text/plain; charset=utf-8', 'Bad request'); if (requestPath === '/') requestPath='/index.html';
    const filePath = path.resolve(ROOT, `.${requestPath}`); if (!filePath.startsWith(`${ROOT}${path.sep}`) || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) return send(res, 404, 'text/plain; charset=utf-8', 'Not found');
    const ext = path.extname(filePath).toLowerCase(); return send(res, 200, MIME[ext] || 'application/octet-stream', fs.readFileSync(filePath));
  } catch (error) { if (res.headersSent) return res.end(); return json(res, error.statusCode || 500, { error:error.message || 'Internal server error.' }); }
});
server.listen(PORT, '0.0.0.0', () => console.log(`CodeCompass AI listening on ${PORT}`));
