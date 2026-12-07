const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { loadDotEnv, publicOriginFromRequest } = require('./server/config');
const { databaseUrl, databaseHealth, query, execute } = require('./server/db');
const { getAuthenticatedUser, requireUser, beginOAuth, finishOAuth, logout } = require('./server/auth');
const { send, json, redirect, readJson, safePath, requestId } = require('./server/http');
const { assertSameOrigin, isMutatingMethod, rateLimit } = require('./server/security');
const { logEvent, safeError, sanitizeEndpoint } = require('./server/logger');
const { providerStatus, getProvider, runMentor } = require('./server/ai/provider');
const { learnerContext } = require('./server/ai/context');
const { WORKFLOWS, MESSAGE_TYPES, mentorMessages, contextPrompt, applyMentorPolicy } = require('./server/ai/mentor');
const { practiceEvaluationMessages } = require('./server/ai/practice');
const { dashboardFor, practiceFor, historyFor, conceptsFor, startPracticeAttempt, updatePracticeAttempt, savePracticeEvaluation, refreshDashboardMetrics } = require('./server/learning');
const { CATEGORIES, listEntries, getEntry, updateEntry, deleteEntry, saveMentorMessage, enqueueCapture, startWorker } = require('./server/knowledge');

loadDotEnv();
const PORT = Number(process.env.PORT || 3000);
const ROOT = __dirname;
const MIME = { '.html':'text/html; charset=utf-8', '.css':'text/css; charset=utf-8', '.js':'text/javascript; charset=utf-8', '.json':'application/json; charset=utf-8', '.png':'image/png', '.jpg':'image/jpeg', '.svg':'image/svg+xml', '.ttf':'font/ttf', '.txt':'text/plain; charset=utf-8' };

function apiFailure(req, res, status, code, message, error, headers = {}, payload = {}) {
  if (error) logEvent('api_request_failed', { requestId:req.requestId, path:String(req.url || '').split('?')[0], status, code, error:safeError(error) });
  return json(res, status, { error:message, code, request_id:req.requestId, ...payload }, headers);
}
function publicStatus(error, fallback = 500) { return Number.isInteger(error?.statusCode) && error.statusCode >= 400 && error.statusCode < 500 ? error.statusCode : fallback; }
function mentorFailure(error) {
  const code = String(error?.code || '');
  if (code === 'AI_PROVIDER_NOT_CONFIGURED') return { status:503, code, message:'The live mentor provider is not configured.', headers:{} };
  if (code === 'AI_MODEL_NOT_CONFIGURED') return { status:503, code, message:'The live mentor model is not configured.', headers:{} };
  if (code === 'AI_MODEL_CATALOG_FAILED' || code === 'AI_MODEL_UNAVAILABLE') return { status:503, code:'AI_PROVIDER_UNAVAILABLE', message:'The live mentor provider is temporarily unavailable.', headers:{} };
  if (code === 'AI_PROVIDER_TIMEOUT') return { status:504, code, message:'The live mentor provider took too long to respond. Your request is still available for retry.', headers:{} };
  if (code === 'AI_PROVIDER_REQUEST_FAILED') return { status:error?.status === 429 ? 429 : 502, code, message:'The live mentor provider could not complete the request. Your request is still available for retry.', headers:error?.status === 429 ? { 'Retry-After':String(error.retryAfter || 30) } : {} };
  if (code === 'AI_EMPTY_RESPONSE' || code === 'AI_RESPONSE_INVALID') return { status:502, code, message:'The mentor returned an unusable response. Your request is still available for retry.', headers:{} };
  return { status:502, code:'AI_WORKFLOW_FAILED', message:'The mentor workflow could not complete.', headers:{} };
}

async function profileFor(userId) {
  const [rows] = await query('SELECT user_id, experience_level, learning_goal, teaching_style, solution_reveal_preference, plain_language_preference, celebrate_attempt_preference, knowledge_capture_enabled, theme, current_focus, adaptive_summary, created_at, updated_at FROM learner_profiles WHERE user_id=? LIMIT 1', [userId]);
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
  if (req.method !== 'PATCH') return json(res, 405, { error:'Method not allowed.', code:'METHOD_NOT_ALLOWED', request_id:req.requestId });
  const input = await readJson(req, 64 * 1024);
  const allowed = { experience_level:['Beginner','Intermediate','Advanced'], learning_goal:String, teaching_style:String, solution_reveal_preference:Boolean, plain_language_preference:Boolean, celebrate_attempt_preference:Boolean, knowledge_capture_enabled:Boolean, theme:['light','dark'], current_focus:String };
  const updates = []; const values = [];
  for (const [key, rule] of Object.entries(allowed)) {
    if (!(key in input)) continue;
    if (Array.isArray(rule) && !rule.includes(input[key])) return apiFailure(req, res, 400, 'INVALID_PROFILE_FIELD', 'The profile update is invalid.');
    if (rule === String && typeof input[key] !== 'string') return apiFailure(req, res, 400, 'INVALID_PROFILE_FIELD', 'The profile update is invalid.');
    if (rule === Boolean && typeof input[key] !== 'boolean') return apiFailure(req, res, 400, 'INVALID_PROFILE_FIELD', 'The profile update is invalid.');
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
  if (req.method !== 'POST') return json(res, 405, { error:'Method not allowed.', code:'METHOD_NOT_ALLOWED', request_id:req.requestId });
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
async function recordSkillSignals(userId, signals) {
  for (const signal of signals || []) {
    const skillKey = signal.skill_key.slice(0, 120);
    const evidence = signal.evidence.slice(0, 1000);
    const [duplicates] = await query("SELECT id FROM progress_events WHERE user_id=? AND event_type='mentor_skill_signal' AND subject_key=? AND JSON_UNQUOTE(JSON_EXTRACT(metadata_json, '$.evidence'))=? AND created_at >= DATE_SUB(CURRENT_TIMESTAMP(3), INTERVAL 24 HOUR) LIMIT 1", [userId, skillKey, evidence]);
    if (duplicates[0]) continue;
    const scoreDelta = signal.direction === 'strengthen' ? Math.min(8, 2 + Number(signal.confidence || 0) * 4) : signal.direction === 'weaken' ? -Math.min(3, 1 + Number(signal.confidence || 0) * 2) : 0;
    const confidence = Math.max(0, Math.min(1, Number(signal.confidence || 0)));
    await execute(`INSERT INTO learner_skills (user_id, skill_type, skill_key, proficiency_score, confidence_score, evidence_count, inferred_proficiency_score, inferred_confidence_score, inferred_evidence_count, demonstrated_proficiency_score, demonstrated_confidence_score, demonstrated_evidence_count) VALUES (?, ?, ?, 0, 0, 0, ?, ?, 1, 0, 0, 0) ON DUPLICATE KEY UPDATE inferred_proficiency_score=LEAST(100, GREATEST(0, inferred_proficiency_score + ?)), inferred_confidence_score=GREATEST(inferred_confidence_score, ?), inferred_evidence_count=inferred_evidence_count+1, last_evaluated_at=CURRENT_TIMESTAMP(3)`, [userId, signal.skill_type, skillKey, Math.max(0, scoreDelta), confidence, scoreDelta, confidence]);
    await execute("INSERT INTO progress_events (user_id, event_type, subject_key, metadata_json) VALUES (?, 'mentor_skill_signal', ?, ?)", [userId, skillKey, JSON.stringify({ evidence, direction:signal.direction, confidence })]);
  }
}
async function handleMentor(req, res) {
  let user;
  try { user = await requireUser(req); } catch (error) { return apiFailure(req, res, error.statusCode || 401, 'AUTH_REQUIRED', 'Sign-in is required for mentor workflows.', error); }
  const providerInfo = providerStatus();
  if (!providerInfo.configured) return apiFailure(req, res, 503, providerInfo.error_code || 'AI_PROVIDER_NOT_CONFIGURED', providerInfo.error_code === 'AI_MODEL_NOT_CONFIGURED' ? 'The live mentor model is not configured.' : 'The live mentor provider is not configured.');
  let aiRunId = null; let sessionId = null; const started = Date.now();
  try {
    const input = await readJson(req, 1024 * 1024); const action = WORKFLOWS.has(input.action) ? input.action : 'analysis';
    input.question = String(input.question || '').slice(0, 6000); input.code = String(input.code || '').slice(0, 30000); input.language = String(input.language || 'JavaScript').slice(0, 80); input.hint_level = Number.isFinite(Number(input.hint_level)) ? Math.min(5, Math.max(1, Number(input.hint_level))) : undefined;
    sessionId = await ensureMentorSession(user, input);
    const context = await learnerContext(user.id, sessionId);
    const learnerContent = JSON.stringify({ question:input.question, code:input.code, language:input.language });
    const [lastLearnerRows] = await query('SELECT content FROM session_messages WHERE session_id=? AND user_id=? AND role=\'learner\' ORDER BY id DESC LIMIT 1', [sessionId, user.id]);
    const [lastRunRows] = await query('SELECT status FROM ai_runs WHERE session_id=? AND user_id=? ORDER BY id DESC LIMIT 1', [sessionId, user.id]);
    const retryingFailedRequest = lastRunRows[0]?.status === 'failed' && lastLearnerRows[0]?.content === learnerContent;
    if (!retryingFailedRequest) {
      await execute('INSERT INTO session_messages (session_id, user_id, role, message_type, content) VALUES (?, ?, ?, ?, ?)', [sessionId, user.id, 'learner', input.question ? 'question' : 'attempt', learnerContent]);
      if (input.code) await execute('INSERT INTO code_snapshots (session_id, user_id, language, filename, source_code) VALUES (?, ?, ?, ?, ?)', [sessionId, user.id, input.language, input.filename ? String(input.filename).slice(0, 255) : null, input.code]);
    }
    const [runRows] = await execute('INSERT INTO ai_runs (user_id, session_id, provider, model, workflow_type, status) VALUES (?, ?, ?, ?, ?, \'started\')', [user.id, sessionId, providerInfo.provider, providerInfo.model, action]); aiRunId = runRows.insertId;
    const result = await runMentor(mentorMessages(input, context, action));
    result.data = applyMentorPolicy(result.data, action, input.hint_level);
    if (action === 'solution' && result.data.solution) result.data.should_reveal_solution = true;
    const latency = Date.now() - started; const usage = result.usage || {};
    await execute('UPDATE ai_runs SET model=?, input_tokens=?, output_tokens=?, latency_ms=?, status=\'succeeded\' WHERE id=?', [result.model, usage.prompt_tokens || null, usage.completion_tokens || null, latency, aiRunId]);
    const mentorContent = JSON.stringify(result.data);
    const [mentorMessageRows] = await execute('INSERT INTO session_messages (session_id, user_id, role, message_type, content, is_solution) VALUES (?, ?, \'mentor\', ?, ?, ?)', [sessionId, user.id, MESSAGE_TYPES[action], mentorContent, action === 'solution' || result.data.should_reveal_solution ? 1 : 0]);
    await execute('INSERT INTO progress_events (user_id, event_type, subject_key, metadata_json) VALUES (?, ?, ?, ?)', [user.id, 'mentor_workflow_completed', input.language, JSON.stringify({ action, confidence:result.data.confidence, sessionId, aiRunId })]);
    await recordSkillSignals(user.id, result.data.learned_signals);
    if (result.data.learner_model_update) await execute('UPDATE learner_profiles SET adaptive_summary=?, updated_at=CURRENT_TIMESTAMP(3) WHERE user_id=?', [result.data.learner_model_update.slice(0, 4000), user.id]);
    await refreshDashboardMetrics(user.id);
    enqueueCapture(user.id, sessionId, mentorMessageRows.insertId, { question:input.question, code:input.code, language:input.language, mentor:result.data }).catch(error => logEvent('knowledge_capture_enqueue_failed', { requestId:req.requestId, userId:user.id, error:safeError(error) }));
    return json(res, 200, { configured:true, provider:providerInfo.provider, model:result.model, model_source:result.modelSource, session_id:sessionId, mentor_message_id:mentorMessageRows.insertId, action, mentor:result.data, usage:result.usage || null, request_id:req.requestId });
  } catch (error) {
    if (aiRunId) await execute('UPDATE ai_runs SET latency_ms=?, status=\'failed\', error_code=? WHERE id=?', [Date.now() - started, String(error.code || 'AI_FAILURE').slice(0, 120), aiRunId]).catch(() => {});
    logEvent('ai_request_failed', { requestId:req.requestId, userId:user?.id, provider:providerInfo.provider, model:providerInfo.model, endpoint:sanitizeEndpoint(getProvider()?.baseUrl), error:safeError(error) });
    const failure = mentorFailure(error);
    return apiFailure(req, res, failure.status, failure.code, failure.message, error, failure.headers, sessionId ? { session_id:sessionId } : {});
  }
}
async function handlePracticeEvaluation(req, res, user, attemptId) {
  const providerInfo = providerStatus();
  if (!providerInfo.configured) return apiFailure(req, res, 503, 'AI_PROVIDER_NOT_CONFIGURED', 'The live mentor provider is not configured.');
  const started = Date.now(); let aiRunId = null;
  try {
    const input = await readJson(req, 256 * 1024);
    const [rows] = await query(`SELECT a.id, a.exercise_id, a.session_id, a.status, e.title, e.language, e.topic, e.prompt, e.success_criteria_json FROM practice_attempts a JOIN practice_exercises e ON e.id=a.exercise_id WHERE a.id=? AND a.user_id=? LIMIT 1`, [attemptId, user.id]);
    if (!rows[0]) return apiFailure(req, res, 404, 'PRACTICE_ATTEMPT_NOT_FOUND', 'Practice attempt not found.');
    if (rows[0].status === 'completed') return apiFailure(req, res, 409, 'PRACTICE_ATTEMPT_FINALIZED', 'Completed practice attempts are read-only.');
    const context = await learnerContext(user.id, rows[0].session_id);
    const exercise = { ...rows[0], success_criteria: (() => { try { return JSON.parse(rows[0].success_criteria_json || '[]'); } catch { return []; } })() };
    const submission = { source_code: typeof input.source_code === 'string' ? input.source_code : '', answer_text: typeof input.answer_text === 'string' ? input.answer_text : '' };
    const [runRows] = await execute('INSERT INTO ai_runs (user_id, session_id, provider, model, workflow_type, status) VALUES (?, ?, ?, ?, \'practice_evaluation\', \'started\')', [user.id, rows[0].session_id, providerInfo.provider, providerInfo.model]); aiRunId = runRows.insertId;
    const result = await runMentor(practiceEvaluationMessages(exercise, submission, contextPrompt(context)));
    const evaluation = result.data.evaluation;
    if (!evaluation) { const error = new Error('The practice evaluation was incomplete.'); error.code = 'PRACTICE_EVALUATION_INVALID'; throw error; }
    const saved = await savePracticeEvaluation(user.id, attemptId, submission, evaluation);
    const latency = Date.now() - started; const usage = result.usage || {};
    await execute('UPDATE ai_runs SET model=?, input_tokens=?, output_tokens=?, latency_ms=?, status=\'succeeded\' WHERE id=?', [result.model, usage.prompt_tokens || null, usage.completion_tokens || null, latency, aiRunId]);
    return json(res, 200, { evaluation: saved, provider: providerInfo.provider, model: result.model, model_source: result.modelSource, usage: result.usage || null, latency_ms: latency, request_id:req.requestId });
  } catch (error) {
    if (aiRunId) await execute('UPDATE ai_runs SET latency_ms=?, status=\'failed\', error_code=? WHERE id=?', [Date.now() - started, String(error.code || 'AI_FAILURE').slice(0, 120), aiRunId]).catch(() => {});
    logEvent('practice_evaluation_failed', { requestId:req.requestId, userId:user.id, provider:providerInfo.provider, model:providerInfo.model, endpoint:sanitizeEndpoint(getProvider()?.baseUrl), error:safeError(error) });
    const statusCode = error.code === 'AI_PROVIDER_NOT_CONFIGURED' || error.code === 'AI_MODEL_NOT_CONFIGURED' ? 503 : error.statusCode || error.status === 429 ? error.status || error.statusCode : 502;
    return apiFailure(req, res, statusCode, error.code === 'PRACTICE_EVALUATION_INVALID' ? 'PRACTICE_EVALUATION_FAILED' : 'PRACTICE_EVALUATION_FAILED', 'The practice evaluation could not complete.', error, error.status === 429 ? { 'Retry-After':'30' } : {});
  }
}
async function handleKnowledge(req, res, pathname, url, user) {
  const routeParts = pathname.split('/').filter(Boolean);
  const id = routeParts[2] || null;
  if (req.method === 'GET' && !id) return json(res, 200, { entries:await listEntries(user.id, { search:url.searchParams.get('search'), category:url.searchParams.get('category'), language:url.searchParams.get('language'), status:url.searchParams.get('status') }), categories:CATEGORIES });
  if (req.method === 'GET' && id) { const entry=await getEntry(user.id,id); return entry ? json(res,200,{entry}) : apiFailure(req,res,404,'KNOWLEDGE_ENTRY_NOT_FOUND','Knowledge entry not found.'); }
  if (req.method === 'POST' && routeParts[2] === 'from-mentor') {
    const input=await readJson(req,64*1024); const saved=await saveMentorMessage(user.id, String(input.session_id||''), Number(input.mentor_message_id), input); return json(res, saved.duplicate === 'exact' ? 200 : 201, saved);
  }
  if (req.method === 'PATCH' && id) { const saved=await updateEntry(user.id,id,await readJson(req,64*1024)); return saved ? json(res,200,{entry:saved}) : apiFailure(req,res,404,'KNOWLEDGE_ENTRY_NOT_FOUND','Knowledge entry not found.'); }
  if (req.method === 'DELETE' && id) return (await deleteEntry(user.id,id)) ? json(res,200,{deleted:true}) : apiFailure(req,res,404,'KNOWLEDGE_ENTRY_NOT_FOUND','Knowledge entry not found.');
  return apiFailure(req,res,405,'METHOD_NOT_ALLOWED','Method not allowed.');
}

async function handleLearningApi(req, res, pathname, url, user) {
  if (pathname === '/api/dashboard' && req.method === 'GET') return json(res, 200, await dashboardFor(user.id));
  if (pathname === '/api/practice' && req.method === 'GET') { const practice=await practiceFor(user.id, { language:url.searchParams.get('language'), topic:url.searchParams.get('topic') }); return json(res, 200, practice); }
  if (pathname === '/api/practice/attempts' && req.method === 'POST') return json(res, 201, { attempt:await startPracticeAttempt(user.id, await readJson(req, 64 * 1024)) });
  if (pathname.startsWith('/api/practice/attempts/') && pathname.endsWith('/evaluate') && req.method === 'POST') return handlePracticeEvaluation(req, res, user, pathname.split('/').slice(-2, -1)[0]);
  if (pathname.startsWith('/api/practice/attempts/') && req.method === 'PATCH') return json(res, 200, { attempt:await updatePracticeAttempt(user.id, pathname.split('/').pop(), await readJson(req, 256 * 1024)) });
  if (pathname === '/api/history' && req.method === 'GET') return json(res, 200, await historyFor(user.id));
  if (pathname === '/api/concepts' && req.method === 'GET') return json(res, 200, { concepts:await conceptsFor(user.id) });
  return null;
}
async function handleApi(req, res, pathname, url) {
  if (isMutatingMethod(req.method)) {
    try { assertSameOrigin(req); } catch (error) { return apiFailure(req, res, error.statusCode || 403, error.code || 'CSRF_ORIGIN_MISMATCH', 'This request was rejected because it was not same-origin.', error); }
    const limit = rateLimit(req, pathname === '/api/ai/mentor' ? 'ai' : 'mutation');
    const limitHeaders = { 'X-RateLimit-Limit':String(limit.limit), 'X-RateLimit-Remaining':String(limit.remaining) };
    if (!limit.allowed) return apiFailure(req, res, 429, 'RATE_LIMITED', 'Too many requests. Please try again later.', null, { ...limitHeaders, 'Retry-After':String(limit.retryAfter) });
  }
  if (pathname === '/api/ai/status' && req.method === 'GET') return json(res, 200, providerStatus());
  if (pathname === '/api/health' && req.method === 'GET') { try { await databaseHealth(); return json(res, 200, { ok:true, database:true, ai:providerStatus().configured }); } catch (error) { logEvent('health_check_failed', { requestId:req.requestId, error:safeError(error) }); return apiFailure(req, res, 503, 'DATABASE_NOT_READY', 'Database is not ready.', error); } }
  if (pathname === '/api/auth/status' && req.method === 'GET') return json(res, 200, await authStatus(req));
  if (pathname === '/api/auth/login' && req.method === 'GET') { try { return redirect(res, await beginOAuth(req, res, url.searchParams.get('origin'))); } catch (error) { return apiFailure(req, res, error.statusCode || 503, 'AUTH_START_FAILED', 'Sign-in could not be started.', error); } }
  if (pathname === '/api/auth/callback' && req.method === 'GET') { if (url.searchParams.get('error')) return apiFailure(req, res, 400, 'AUTH_CANCELLED', 'OAuth sign-in was cancelled or denied.'); try { const origin = await finishOAuth(req, res, url.searchParams.get('code'), url.searchParams.get('state')); return redirect(res, `${origin}/`); } catch (error) { return apiFailure(req, res, error.statusCode || 400, 'AUTH_CALLBACK_FAILED', 'Sign-in could not be completed.', error); } }
  if (pathname === '/api/auth/logout' && req.method === 'POST') { try { await logout(req, res); return json(res, 200, { authenticated:false, request_id:req.requestId }); } catch (error) { return apiFailure(req, res, 500, 'AUTH_LOGOUT_FAILED', 'Sign-out could not be completed.', error); } }
  if (pathname === '/api/me' && req.method === 'GET') { try { const user=await requireUser(req); return json(res, 200, { user, profile:await profileFor(user.id) }); } catch (error) { return apiFailure(req, res, 401, 'AUTH_REQUIRED', 'Sign-in is required.', error); } }
  if (pathname === '/api/profile') { try { return await handleProfile(req, res, await requireUser(req)); } catch (error) { return apiFailure(req, res, publicStatus(error), error.statusCode === 401 ? 'AUTH_REQUIRED' : error.code || 'PROFILE_FAILED', error.statusCode === 401 ? 'Sign-in is required.' : 'The profile request could not be completed.', error); } }
  if (pathname === '/api/knowledge' || pathname.startsWith('/api/knowledge/')) { try { return await handleKnowledge(req, res, pathname, url, await requireUser(req)); } catch (error) { return apiFailure(req, res, publicStatus(error), error.code || 'KNOWLEDGE_API_FAILED', error.statusCode === 401 ? 'Sign-in is required.' : error.code === 'KNOWLEDGE_ENTRY_INVALID' ? 'The knowledge entry is incomplete.' : 'The knowledge request could not be completed.', error); } }
  if (pathname === '/api/sessions') { try { return await handleSessions(req, res, await requireUser(req)); } catch (error) { return apiFailure(req, res, publicStatus(error), error.statusCode === 401 ? 'AUTH_REQUIRED' : error.code || 'SESSIONS_FAILED', error.statusCode === 401 ? 'Sign-in is required.' : 'The session request could not be completed.', error); } }
  if (pathname === '/api/dashboard' || pathname === '/api/practice' || pathname === '/api/practice/attempts' || pathname.startsWith('/api/practice/attempts/') || pathname === '/api/history' || pathname === '/api/concepts') { try { const user=await requireUser(req); return await handleLearningApi(req, res, pathname, url, user); } catch (error) { return apiFailure(req, res, publicStatus(error), error.statusCode === 401 ? 'AUTH_REQUIRED' : error.code || 'LEARNING_API_FAILED', error.statusCode === 401 ? 'Sign-in is required.' : 'The learning request could not be completed.', error); } }
  if (pathname === '/api/ai/mentor' && req.method === 'POST') return handleMentor(req, res);
  return null;
}

const server = http.createServer(async (req, res) => {
  requestId(req); res.requestId = req.requestId;
  try {
    let url;
    try { url = new URL(req.url || '/', publicOriginFromRequest(req)); }
    catch (error) {
      const status = error.statusCode || 400;
      if (String(req.url || '').startsWith('/api/')) return apiFailure(req, res, status, error.code || 'MALFORMED_URL', status === 503 ? 'Application origin configuration is required.' : 'The request URL is invalid.', error);
      return send(res, status, 'text/plain; charset=utf-8', status === 503 ? 'Application origin configuration is required.' : 'Bad request');
    }
    const pathname = url.pathname;
    if (pathname.startsWith('/api/')) { const handled = await handleApi(req, res, pathname, url); if (handled !== null) return; return apiFailure(req, res, 404, 'API_ROUTE_NOT_FOUND', 'API route not found.'); }
    if (pathname === '/manus-routes.json') return send(res, 200, 'application/json; charset=utf-8', fs.readFileSync(path.join(ROOT, 'public', 'manus-routes.json')));
    let requestPath; try { requestPath = safePath(req.url); } catch (error) { return send(res, 400, 'text/plain; charset=utf-8', 'Bad request'); }
    if (!requestPath) return send(res, 400, 'text/plain; charset=utf-8', 'Bad request'); if (requestPath === '/') requestPath='/index.html';
    const filePath = path.resolve(ROOT, `.${requestPath}`); if (!filePath.startsWith(`${ROOT}${path.sep}`) || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) return send(res, 404, 'text/plain; charset=utf-8', 'Not found');
    const ext = path.extname(filePath).toLowerCase(); return send(res, 200, MIME[ext] || 'application/octet-stream', fs.readFileSync(filePath));
  } catch (error) { logEvent('request_failed', { requestId:req.requestId, path:String(req.url || '').split('?')[0], error:safeError(error) }); if (res.headersSent) return res.end(); return apiFailure(req, res, error.statusCode || 500, 'INTERNAL_SERVER_ERROR', 'The request could not be completed.', error); }
});
server.listen(PORT, '0.0.0.0', () => console.log(`CodeCompass AI listening on ${PORT}`));
startWorker();
