const crypto = require('crypto');
const { query, execute } = require('./db');
const { runMentor, providerStatus } = require('./ai/provider');

const CATEGORIES = ['Errors & Debugging','Programming Concepts','Code Techniques','Best Practices','Tools & Technologies','Other'];
const MAX = { title:255, category:80, language:80, summary:1000, explanation:12000, code_example:30000, application:4000, question:4000, mentor:16000 };
let workerTimer = null;
let workerRunning = false;

function text(value, max) { return typeof value === 'string' ? value.trim().slice(0, max) : ''; }
function canonicalize(value) { return text(value, 255).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().replace(/\s+/g, '-'); }
function digest(value) { return crypto.createHash('sha256').update(String(value)).digest('hex'); }
function safeJson(value) { try { return JSON.stringify(value); } catch { return '{}'; } }
function parseJson(value, fallback = {}) { try { return typeof value === 'string' ? JSON.parse(value) : (value || fallback); } catch { return fallback; } }
function mentorFields(mentor) {
  const data = mentor && typeof mentor === 'object' ? mentor : {};
  const explanation = text(data.explanation || data.summary || data.diagnosis, MAX.explanation);
  const summary = text(data.summary || data.headline || explanation, MAX.summary);
  const code = text(data.solution || '', MAX.code_example);
  const application = text(data.next_step || data.diagnosis || '', MAX.application);
  const title = text(data.headline || 'Mentor learning note', MAX.title);
  return { title, summary, explanation, code_example:code || null, application:application || null };
}
function buildSnapshot({ question, mentor, code, language }) {
  return { question:text(question, MAX.question), mentor_response:mentorFields(mentor), code:text(code, MAX.code_example) || null, language:text(language, MAX.language) || null };
}
function entryParts(input) {
  const fields = mentorFields(input.mentor || input);
  const title = text(input.title || fields.title || 'Learning note', MAX.title);
  const category = CATEGORIES.includes(input.category) ? input.category : 'Programming Concepts';
  const language = text(input.language, MAX.language) || null;
  const summary = text(input.summary || fields.summary, MAX.summary);
  const explanation = text(input.explanation || fields.explanation, MAX.explanation);
  const codeExample = text(input.code_example || fields.code_example, MAX.code_example) || null;
  const application = text(input.application || fields.application, MAX.application) || null;
  const canonicalKey = canonicalize(input.canonical_key || title);
  const contentHash = digest([canonicalKey, summary, explanation, codeExample || '', application || ''].join('\n'));
  if (!summary || !explanation) { const error = new Error('A knowledge entry needs a useful summary and explanation.'); error.code = 'KNOWLEDGE_ENTRY_INVALID'; error.statusCode = 400; throw error; }
  return { title, category, language, summary, explanation, code_example:codeExample, application, canonical_key:canonicalKey || null, content_hash:contentHash };
}
function meaningful({ question, mentor }) {
  const q = text(question, MAX.question).toLowerCase();
  if (q.length < 20 || /^(hi|hello|hey|thanks|thank you|ok|okay|test)\b/.test(q)) return false;
  const fields = mentorFields(mentor?.mentor || mentor);
  return fields.explanation.length >= 40 && fields.summary.length >= 20;
}
async function findDuplicate(userId, parts) {
  const [rows] = await query('SELECT id, title, category, language, summary, explanation, code_example, application, canonical_key, content_hash, status, source_context_json, created_at, updated_at FROM knowledge_entries WHERE user_id=? AND (content_hash=? OR (canonical_key IS NOT NULL AND canonical_key=?)) ORDER BY content_hash=? DESC, updated_at DESC LIMIT 5', [userId, parts.content_hash, parts.canonical_key, parts.content_hash]);
  const exact = rows.find(row => row.content_hash === parts.content_hash);
  const similar = rows.find(row => row.canonical_key && row.canonical_key === parts.canonical_key);
  return { exact, similar };
}
async function createEntry(userId, input, options = {}) {
  const parts = entryParts(input);
  const duplicate = await findDuplicate(userId, parts);
  if (duplicate.exact) return { entry:duplicate.exact, duplicate:'exact' };
  const id = crypto.randomUUID();
  const snapshot = input.source_context || buildSnapshot(input);
  await execute('INSERT INTO knowledge_entries (id,user_id,source_session_id,source_message_id,source_context_json,title,category,language,summary,explanation,code_example,application,canonical_key,content_hash,status) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)', [id, userId, input.source_session_id || null, input.source_message_id || null, safeJson(snapshot), parts.title, parts.category, parts.language, parts.summary, parts.explanation, parts.code_example, parts.application, parts.canonical_key, parts.content_hash, options.status === 'archived' ? 'archived' : 'active']);
  const [rows] = await query('SELECT * FROM knowledge_entries WHERE id=? AND user_id=? LIMIT 1', [id, userId]);
  return { entry:rows[0], duplicate:duplicate.similar ? 'similar' : null, similar:duplicate.similar || null };
}
async function listEntries(userId, filters = {}) {
  const where = ['user_id=?']; const values = [userId];
  const status = filters.status === 'archived' ? 'archived' : 'active'; where.push('status=?'); values.push(status);
  if (filters.search) { where.push('(title LIKE ? OR summary LIKE ? OR explanation LIKE ? OR category LIKE ? OR language LIKE ?)'); const term=`%${text(filters.search,100)}%`; values.push(term,term,term,term,term); }
  if (filters.category && CATEGORIES.includes(filters.category)) { where.push('category=?'); values.push(filters.category); }
  if (filters.language) { where.push('language=?'); values.push(text(filters.language,80)); }
  const [rows] = await query(`SELECT id,title,category,language,summary,explanation,code_example,application,status,source_session_id,source_message_id,source_context_json,created_at,updated_at FROM knowledge_entries WHERE ${where.join(' AND ')} ORDER BY updated_at DESC LIMIT 100`, values);
  return rows.map(row => ({ ...row, source_context:parseJson(row.source_context_json, null) }));
}
async function getEntry(userId, id) { const [rows] = await query('SELECT * FROM knowledge_entries WHERE id=? AND user_id=? LIMIT 1', [id, userId]); if (!rows[0]) return null; return { ...rows[0], source_context:parseJson(rows[0].source_context_json, null) }; }
async function updateEntry(userId, id, input) {
  const current = await getEntry(userId, id); if (!current) return null;
  const merged = { ...current, ...input, mentor:current };
  const parts = entryParts(merged);
  const updates = ['title=?','category=?','language=?','summary=?','explanation=?','code_example=?','application=?','canonical_key=?','content_hash=?'];
  const values = [parts.title,parts.category,parts.language,parts.summary,parts.explanation,parts.code_example,parts.application,parts.canonical_key,parts.content_hash];
  if (input.status === 'active' || input.status === 'archived') { updates.push('status=?'); values.push(input.status); }
  values.push(id,userId); await execute(`UPDATE knowledge_entries SET ${updates.join(', ')}, updated_at=CURRENT_TIMESTAMP(3) WHERE id=? AND user_id=?`, values);
  return getEntry(userId, id);
}
async function deleteEntry(userId, id) { const result = await execute('DELETE FROM knowledge_entries WHERE id=? AND user_id=?', [id,userId]); return result[0].affectedRows > 0; }
async function mentorSource(userId, sessionId, messageId) {
  const [messages] = await query('SELECT id,session_id,user_id,role,content FROM session_messages WHERE id=? AND session_id=? AND user_id=? LIMIT 1', [messageId, sessionId, userId]);
  if (!messages[0] || messages[0].role !== 'mentor') return null;
  const [learners] = await query('SELECT content FROM session_messages WHERE session_id=? AND user_id=? AND role=\'learner\' AND id<? ORDER BY id DESC LIMIT 1', [sessionId,userId,messageId]);
  const mentor = parseJson(messages[0].content, {}); const learner = parseJson(learners[0]?.content, {});
  return { message:messages[0], mentor, question:learner.question || '', code:learner.code || '', language:learner.language || '' };
}
async function saveMentorMessage(userId, sessionId, messageId, overrides = {}) {
  const source = await mentorSource(userId, sessionId, messageId); if (!source) { const error = new Error('Mentor response not found.'); error.code='KNOWLEDGE_SOURCE_NOT_FOUND'; error.statusCode=404; throw error; }
  return createEntry(userId, { ...source, ...overrides, source_session_id:sessionId, source_message_id:messageId, source_context:buildSnapshot(source) });
}
async function enqueueCapture(userId, sessionId, messageId, payload) {
  const [profileRows] = await query('SELECT knowledge_capture_enabled FROM learner_profiles WHERE user_id=? LIMIT 1', [userId]);
  if (profileRows[0] && !profileRows[0].knowledge_capture_enabled) return { queued:false, reason:'disabled' };
  if (!meaningful(payload)) return { queued:false, reason:'not_meaningful' };
  await execute('INSERT INTO knowledge_capture_jobs (user_id,session_id,mentor_message_id,payload_json) VALUES (?,?,?,?)', [userId,sessionId,messageId,safeJson({ question:payload.question, code:payload.code, language:payload.language, mentor:mentorFields(payload.mentor) })]);
  setImmediate(processOneJob);
  return { queued:true };
}
async function processOneJob() {
  if (workerRunning || !providerStatus().configured) return false;
  workerRunning = true;
  try {
    const [jobs] = await query("SELECT * FROM knowledge_capture_jobs WHERE status='queued' AND next_attempt_at<=CURRENT_TIMESTAMP(3) ORDER BY id LIMIT 1");
    if (!jobs[0]) return false;
    const job=jobs[0]; await execute("UPDATE knowledge_capture_jobs SET status='processing', attempts=attempts+1 WHERE id=? AND status='queued'", [job.id]);
    let aiRunId = null; const started = Date.now();
    try {
      const payload=parseJson(job.payload_json, {});
      const info=providerStatus();
      const [runRows]=await execute("INSERT INTO ai_runs (user_id,session_id,provider,model,workflow_type,status) VALUES (?,?,?,?,?,'started')", [job.user_id,job.session_id,info.provider,info.model,'knowledge_extraction']); aiRunId=runRows.insertId;
      const result=await runMentor([{ role:'system', content:'Extract a concise personal learning note from this mentor interaction. Return a normal valid mentor JSON response, with headline as the note title, summary and explanation as the useful takeaway, next_step as application, and solution as a compact code example when present. Do not invent facts or execution results.' }, { role:'user', content:JSON.stringify(payload) }]);
      await createEntry(job.user_id, { ...payload, mentor:result.data, source_session_id:job.session_id, source_message_id:job.mentor_message_id, source_context:buildSnapshot({ ...payload, mentor:result.data }) });
      const usage=result.usage||{}; await execute("UPDATE ai_runs SET model=?,input_tokens=?,output_tokens=?,latency_ms=?,status='succeeded' WHERE id=?", [result.model,usage.prompt_tokens||null,usage.completion_tokens||null,Date.now()-started,aiRunId]);
      await execute("UPDATE knowledge_capture_jobs SET status='succeeded', last_error_code=NULL WHERE id=?", [job.id]);
    } catch (error) {
      if (aiRunId) await execute("UPDATE ai_runs SET latency_ms=?,status='failed',error_code=? WHERE id=?", [Date.now()-started,text(error.code||'KNOWLEDGE_CAPTURE_FAILED',120),aiRunId]).catch(()=>{});
      const attempts=Number(job.attempts||0)+1; const terminal=attempts>=3;
      await execute("UPDATE knowledge_capture_jobs SET status=?, next_attempt_at=DATE_ADD(CURRENT_TIMESTAMP(3), INTERVAL 5 MINUTE), last_error_code=? WHERE id=?", [terminal?'failed':'queued', text(error.code || 'KNOWLEDGE_CAPTURE_FAILED',120), job.id]);
    }
    return true;
  } finally { workerRunning=false; }
}
function startWorker() { if (!workerTimer) workerTimer=setInterval(() => processOneJob().catch(() => {}), 5000); }

module.exports = { CATEGORIES, meaningful, buildSnapshot, createEntry, listEntries, getEntry, updateEntry, deleteEntry, saveMentorMessage, enqueueCapture, processOneJob, startWorker };
