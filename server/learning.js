const crypto = require('crypto');
const { query, execute } = require('./db');
const { normalizeEvaluation } = require('./ai/practice');

function parseJson(value, fallback = []) { if (!value) return fallback; if (typeof value === 'object') return value; try { return JSON.parse(value); } catch { return fallback; } }
function todayKey(date = new Date()) { return date.toISOString().slice(0, 10); }
function dateKey(value) { return value instanceof Date ? value.toISOString().slice(0, 10) : String(value).slice(0, 10); }
function streakFromDates(rows) {
  const dates = new Set(rows.map(row => dateKey(row.day)));
  let cursor = new Date(`${todayKey()}T00:00:00Z`);
  if (!dates.has(todayKey())) cursor.setUTCDate(cursor.getUTCDate() - 1);
  let streak = 0;
  while (dates.has(todayKey(cursor))) { streak++; cursor.setUTCDate(cursor.getUTCDate() - 1); }
  return streak;
}
function skillKey(value) { return String(value || '').trim().toLowerCase().slice(0, 120); }
function clamp(value, min, max) { return Math.max(min, Math.min(max, Number(value))); }

async function syncConceptsFromSkills(userId) {
  const [concepts] = await query('SELECT id, concept_key, topic, title FROM concept_catalog WHERE is_active=TRUE ORDER BY sort_order');
  for (const concept of concepts) {
    const tokens = concept.concept_key.split('-').filter(token => token.length > 2);
    const patterns = [concept.topic, ...tokens, concept.title.split(/\s+/)[0]].map(value => `%${String(value).toLowerCase()}%`);
    const clauses = patterns.map(() => 'LOWER(skill_key) LIKE ?').join(' OR ');
    const [skills] = await query(`SELECT AVG(inferred_proficiency_score) AS inferred_proficiency_score, AVG(inferred_confidence_score) AS inferred_confidence_score, SUM(inferred_evidence_count) AS inferred_evidence_count, AVG(CASE WHEN demonstrated_evidence_count > 0 THEN demonstrated_proficiency_score ELSE NULL END) AS demonstrated_proficiency_score, SUM(demonstrated_evidence_count) AS demonstrated_evidence_count FROM learner_skills WHERE user_id=? AND (${clauses})`, [userId, ...patterns]);
    const skill = skills[0];
    const inferredEvidence = Number(skill?.inferred_evidence_count || 0);
    const demonstratedEvidence = Number(skill?.demonstrated_evidence_count || 0);
    if (!inferredEvidence && !demonstratedEvidence) continue;
    const inferred = clamp(skill?.inferred_proficiency_score || 0, 0, 100);
    const demonstrated = clamp(skill?.demonstrated_proficiency_score || 0, 0, 100);
    const effective = demonstratedEvidence > 0 ? demonstrated : inferred;
    const confidence = clamp(Number(skill?.inferred_confidence_score || 0) * 100, 0, 100);
    const status = effective >= 75 ? 'solid' : effective >= 50 ? 'stretching' : effective > 0 ? 'growing' : 'new';
    await execute(`INSERT INTO learner_concepts (user_id, concept_id, proficiency_score, confidence_score, evidence_count, inferred_proficiency_score, inferred_evidence_count, demonstrated_proficiency_score, demonstrated_evidence_count, status, last_seen_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP(3)) ON DUPLICATE KEY UPDATE proficiency_score=VALUES(proficiency_score), confidence_score=VALUES(confidence_score), evidence_count=VALUES(evidence_count), inferred_proficiency_score=VALUES(inferred_proficiency_score), inferred_evidence_count=VALUES(inferred_evidence_count), demonstrated_proficiency_score=VALUES(demonstrated_proficiency_score), demonstrated_evidence_count=VALUES(demonstrated_evidence_count), status=VALUES(status), last_seen_at=CURRENT_TIMESTAMP(3)`, [userId, concept.id, effective, confidence, inferredEvidence + demonstratedEvidence, inferred, inferredEvidence, demonstrated, demonstratedEvidence, status]);
  }
}

async function refreshRecommendations(userId) {
  const [profileRows] = await query('SELECT current_focus, learning_goal FROM learner_profiles WHERE user_id=? LIMIT 1', [userId]);
  const profile = profileRows[0] || {};
  const [skills] = await query('SELECT skill_key, inferred_proficiency_score, demonstrated_proficiency_score, demonstrated_evidence_count FROM learner_skills WHERE user_id=? ORDER BY demonstrated_evidence_count DESC, inferred_evidence_count DESC LIMIT 40', [userId]);
  const [exercises] = await query('SELECT id, title, language, topic, difficulty FROM practice_exercises WHERE is_active=TRUE ORDER BY title');
  const [completed] = await query("SELECT exercise_id FROM practice_attempts WHERE user_id=? AND status='completed'", [userId]);
  const completedIds = new Set(completed.map(row => row.exercise_id));
  const ranked = exercises.filter(exercise => !completedIds.has(exercise.id)).map(exercise => {
    const matching = skills.filter(skill => `${skill.skill_key} ${exercise.language} ${exercise.topic}`.toLowerCase().includes(String(skill.skill_key).toLowerCase())).reduce((sum, skill) => {
      const demonstrated = Number(skill.demonstrated_evidence_count || 0) > 0;
      const proficiency = demonstrated ? Number(skill.demonstrated_proficiency_score || 0) : Number(skill.inferred_proficiency_score || 0);
      return sum + (100 - proficiency) / 100;
    }, 0);
    const focusMatch = `${profile.current_focus || ''} ${profile.learning_goal || ''}`.toLowerCase().includes(exercise.topic.toLowerCase()) ? 0.6 : 0;
    const difficultyWeight = exercise.difficulty === 'hard' ? 0.15 : exercise.difficulty === 'easy' ? 0.25 : 0.4;
    return { exercise, score:matching + focusMatch + difficultyWeight, reason:focusMatch ? `Matches your current focus on ${exercise.topic}.` : `Builds demonstrated evidence in ${exercise.topic}.` };
  }).sort((a, b) => b.score - a.score).slice(0, 6);
  for (const item of ranked) await execute(`INSERT INTO learner_recommendations (user_id, exercise_id, reason, score, status, generated_at) VALUES (?, ?, ?, ?, 'recommended', CURRENT_TIMESTAMP(3)) ON DUPLICATE KEY UPDATE reason=VALUES(reason), score=VALUES(score), generated_at=CURRENT_TIMESTAMP(3), status=IF(status IN ('started','completed'), status, 'recommended')`, [userId, item.exercise.id, item.reason, item.score]);
  return ranked;
}

async function refreshDashboardMetrics(userId) {
  await syncConceptsFromSkills(userId);
  const [counts] = await query("SELECT COUNT(*) AS started, SUM(status='completed' OR completed_at IS NOT NULL) AS completed FROM learning_sessions WHERE user_id=? AND session_type IN ('mentor','practice','review')", [userId]);
  const [confidenceRows] = await query('SELECT AVG(confidence_score) AS confidence, AVG(CASE WHEN demonstrated_evidence_count > 0 THEN demonstrated_proficiency_score ELSE NULL END) AS demonstrated FROM learner_concepts WHERE user_id=?', [userId]);
  const [dates] = await query('SELECT DISTINCT DATE(created_at) AS day FROM progress_events WHERE user_id=? AND created_at >= DATE_SUB(CURRENT_DATE, INTERVAL 90 DAY) ORDER BY day DESC', [userId]);
  const streak = streakFromDates(dates);
  const [bestRows] = await query('SELECT COALESCE(MAX(streak_days), 0) AS best FROM learner_dashboard_metrics WHERE user_id=?', [userId]);
  const [threadRows] = await query("SELECT topic, language, COUNT(*) AS sessions FROM learning_sessions WHERE user_id=? AND status='active' GROUP BY topic, language ORDER BY MAX(started_at) DESC LIMIT 1", [userId]);
  const thread = threadRows[0] || {};
  const started = Number(counts[0]?.started || 0); const completed = Number(counts[0]?.completed || 0); const cycleProgress = Math.min(100, Math.round((completed / 6) * 100));
  await execute(`INSERT INTO learner_dashboard_metrics (user_id, cycle_start, cycle_end, sessions_completed, sessions_started, concept_confidence, demonstrated_progress, cycle_progress, streak_days, best_streak_days, current_thread_topic, current_thread_progress, current_thread_total) VALUES (?, DATE_SUB(CURRENT_DATE, INTERVAL WEEKDAY(CURRENT_DATE) DAY), DATE_ADD(DATE_SUB(CURRENT_DATE, INTERVAL WEEKDAY(CURRENT_DATE) DAY), INTERVAL 6 DAY), ?, ?, ?, ?, ?, ?, ?, ?, ?, 6) ON DUPLICATE KEY UPDATE sessions_completed=VALUES(sessions_completed), sessions_started=VALUES(sessions_started), concept_confidence=VALUES(concept_confidence), demonstrated_progress=VALUES(demonstrated_progress), cycle_progress=VALUES(cycle_progress), streak_days=VALUES(streak_days), best_streak_days=GREATEST(best_streak_days, VALUES(best_streak_days)), current_thread_topic=VALUES(current_thread_topic), current_thread_progress=VALUES(current_thread_progress), current_thread_total=VALUES(current_thread_total), updated_at=CURRENT_TIMESTAMP(3)`, [userId, completed, started, Number(confidenceRows[0]?.confidence || 0), Number(confidenceRows[0]?.demonstrated || 0), cycleProgress, streak, Math.max(streak, Number(bestRows[0]?.best || 0)), thread.topic || thread.language || null, Math.min(100, Number(thread.sessions || 0) / 6 * 100)]);
  await refreshRecommendations(userId);
}

async function dashboardFor(userId) {
  await refreshDashboardMetrics(userId);
  const [metrics] = await query('SELECT cycle_start, cycle_end, sessions_completed, sessions_started, concept_confidence, demonstrated_progress, cycle_progress, streak_days, best_streak_days, current_thread_topic, current_thread_progress, current_thread_total, updated_at FROM learner_dashboard_metrics WHERE user_id=? LIMIT 1', [userId]);
  const [sessions] = await query("SELECT id, session_type, title, language, topic, status, started_at, completed_at FROM learning_sessions WHERE user_id=? ORDER BY started_at DESC LIMIT 4", [userId]);
  const [recommendations] = await query(`SELECT r.id, r.reason, r.score, e.id AS exercise_id, e.title, e.description, e.language, e.topic, e.difficulty, e.estimated_minutes, e.prompt, e.starter_code, e.success_criteria_json FROM learner_recommendations r JOIN practice_exercises e ON e.id=r.exercise_id WHERE r.user_id=? AND r.status IN ('recommended','started') ORDER BY r.score DESC, r.generated_at DESC LIMIT 1`, [userId]);
  return { metrics:metrics[0] || null, current_thread:sessions[0] || null, recent_sessions:sessions, recommendation:recommendations[0] ? {...recommendations[0], success_criteria:parseJson(recommendations[0].success_criteria_json)} : null };
}

async function practiceFor(userId, filters = {}) {
  const params = [userId, userId]; const clauses = ['e.is_active=TRUE'];
  if (filters.language) { clauses.push('e.language=?'); params.push(String(filters.language).slice(0, 80)); }
  if (filters.topic) { clauses.push('e.topic=?'); params.push(String(filters.topic).slice(0, 120)); }
  const [exercises] = await query(`SELECT e.id, e.title, e.description, e.language, e.topic, e.difficulty, e.estimated_minutes, e.prompt, e.starter_code, e.success_criteria_json, a.id AS attempt_id, a.session_id, a.status AS attempt_status, a.source_code, a.answer_text, a.score, a.hints_used, a.updated_at AS attempt_updated_at FROM practice_exercises e LEFT JOIN (SELECT pa.id, pa.exercise_id, pa.session_id, pa.status, pa.source_code, pa.answer_text, pa.score, pa.hints_used, pa.updated_at FROM practice_attempts pa JOIN (SELECT exercise_id, MAX(updated_at) AS latest_updated_at FROM practice_attempts WHERE user_id=? GROUP BY exercise_id) latest ON latest.exercise_id=pa.exercise_id AND latest.latest_updated_at=pa.updated_at WHERE pa.user_id=?) a ON a.exercise_id=e.id WHERE ${clauses.join(' AND ')} ORDER BY e.title`, params);
  const [activeRows] = await query(`SELECT id AS attempt_id, exercise_id, session_id, status AS attempt_status, source_code, answer_text, score, hints_used, updated_at AS attempt_updated_at FROM practice_attempts WHERE user_id=? AND status IN ('started','submitted') ORDER BY updated_at DESC LIMIT 1`, [userId]);
  return { exercises:exercises.map(exercise => ({...exercise, success_criteria:parseJson(exercise.success_criteria_json)})), active_attempt:activeRows[0] || null };
}

async function historyFor(userId) {
  const [sessions] = await query(`SELECT s.id, s.session_type, s.title, s.language, s.topic, s.status, s.started_at, s.completed_at, COUNT(m.id) AS message_count, (SELECT m2.content FROM session_messages m2 WHERE m2.session_id=s.id ORDER BY m2.created_at DESC LIMIT 1) AS latest_message FROM learning_sessions s LEFT JOIN session_messages m ON m.session_id=s.id WHERE s.user_id=? GROUP BY s.id, s.session_type, s.title, s.language, s.topic, s.status, s.started_at, s.completed_at ORDER BY s.started_at DESC LIMIT 50`, [userId]);
  const [attempts] = await query(`SELECT a.id, a.exercise_id, a.status, a.score, a.hints_used, a.started_at, a.submitted_at, a.completed_at, e.title, e.language, e.topic FROM practice_attempts a JOIN practice_exercises e ON e.id=a.exercise_id WHERE a.user_id=? ORDER BY a.updated_at DESC LIMIT 50`, [userId]);
  return { sessions, practice_attempts:attempts };
}

async function conceptsFor(userId) {
  await syncConceptsFromSkills(userId);
  const [concepts] = await query(`SELECT c.id, c.concept_key, c.title, c.description, c.language, c.topic, c.quote, COALESCE(l.proficiency_score, 0) AS proficiency_score, COALESCE(l.confidence_score, 0) AS confidence_score, COALESCE(l.evidence_count, 0) AS evidence_count, COALESCE(l.inferred_proficiency_score, 0) AS inferred_proficiency_score, COALESCE(l.inferred_evidence_count, 0) AS inferred_evidence_count, COALESCE(l.demonstrated_proficiency_score, 0) AS demonstrated_proficiency_score, COALESCE(l.demonstrated_evidence_count, 0) AS demonstrated_evidence_count, COALESCE(l.status, 'new') AS status, l.last_seen_at FROM concept_catalog c LEFT JOIN learner_concepts l ON l.concept_id=c.id AND l.user_id=? WHERE c.is_active=TRUE ORDER BY c.sort_order`, [userId]);
  return concepts;
}

async function startPracticeAttempt(userId, input) {
  const [exerciseRows] = await query('SELECT id, title, language, topic FROM practice_exercises WHERE id=? AND is_active=TRUE LIMIT 1', [input.exercise_id]);
  if (!exerciseRows[0]) { const error=new Error('Practice exercise not found.'); error.statusCode=404; error.code='PRACTICE_NOT_FOUND'; throw error; }
  const sessionId=crypto.randomUUID(); const attemptId=crypto.randomUUID();
  await execute('INSERT INTO learning_sessions (id, user_id, session_type, title, language, topic) VALUES (?, ?, \'practice\', ?, ?, ?)', [sessionId,userId,exerciseRows[0].title,exerciseRows[0].language,exerciseRows[0].topic]);
  await execute('INSERT INTO practice_attempts (id, user_id, exercise_id, session_id, status) VALUES (?, ?, ?, ?, \'started\')', [attemptId,userId,exerciseRows[0].id,sessionId]);
  await execute('INSERT INTO progress_events (user_id, event_type, subject_key, metadata_json) VALUES (?, \'practice_started\', ?, ?)', [userId,exerciseRows[0].topic,JSON.stringify({attemptId,exerciseId:exerciseRows[0].id})]);
  return { attempt_id:attemptId, session_id:sessionId, exercise:exerciseRows[0] };
}

async function recordDemonstratedEvidence(userId, exercise, score) {
  if (score == null) return;
  const confidence = 0.85;
  const proficiency = clamp(score, 0, 100);
  for (const [type, key] of [['language', exercise.language], ['topic', exercise.topic]]) {
    await execute(`INSERT INTO learner_skills (user_id, skill_type, skill_key, proficiency_score, confidence_score, evidence_count, inferred_proficiency_score, inferred_confidence_score, inferred_evidence_count, demonstrated_proficiency_score, demonstrated_confidence_score, demonstrated_evidence_count) VALUES (?, ?, ?, 0, 0, 0, 0, 0, 0, ?, ?, 1) ON DUPLICATE KEY UPDATE demonstrated_proficiency_score=ROUND((demonstrated_proficiency_score * demonstrated_evidence_count + VALUES(demonstrated_proficiency_score)) / (demonstrated_evidence_count + 1), 2), demonstrated_confidence_score=GREATEST(demonstrated_confidence_score, VALUES(demonstrated_confidence_score)), demonstrated_evidence_count=demonstrated_evidence_count + 1`, [userId, type, skillKey(key), proficiency, confidence]);
  }
}

async function savePracticeEvaluation(userId, attemptId, input, evaluation) {
  const normalized = normalizeEvaluation(evaluation);
  if (!normalized) { const error = new Error('Practice evaluation is invalid.'); error.statusCode = 502; error.code = 'PRACTICE_EVALUATION_INVALID'; throw error; }
  const [rows] = await query('SELECT a.id, a.exercise_id, a.session_id, a.status, e.topic FROM practice_attempts a JOIN practice_exercises e ON e.id=a.exercise_id WHERE a.id=? AND a.user_id=? LIMIT 1', [attemptId, userId]);
  if (!rows[0]) { const error = new Error('Practice attempt not found.'); error.statusCode = 404; error.code = 'PRACTICE_ATTEMPT_NOT_FOUND'; throw error; }
  if (rows[0].status === 'completed') { const error = new Error('Completed practice attempts are read-only.'); error.statusCode = 409; error.code = 'PRACTICE_ATTEMPT_FINALIZED'; throw error; }
  const sourceCode = typeof input.source_code === 'string' ? input.source_code.slice(0, 200000) : null;
  const answerText = typeof input.answer_text === 'string' ? input.answer_text.slice(0, 10000) : null;
  const feedback = JSON.stringify({ ...normalized, source: 'server-ai', evaluated_at: new Date().toISOString() });
  await execute(`UPDATE practice_attempts SET status='submitted', source_code=COALESCE(?, source_code), answer_text=COALESCE(?, answer_text), feedback_json=?, score=?, submitted_at=COALESCE(submitted_at,CURRENT_TIMESTAMP(3)), updated_at=CURRENT_TIMESTAMP(3) WHERE id=? AND user_id=? AND status <> 'completed'`, [sourceCode, answerText, feedback, normalized.overall_score, attemptId, userId]);
  await execute('INSERT INTO progress_events (user_id, event_type, subject_key, metadata_json) VALUES (?, \'practice_evaluated\', ?, ?)', [userId, rows[0].topic, JSON.stringify({ attemptId, exerciseId: rows[0].exercise_id, passed: normalized.passed, overallScore: normalized.overall_score })]);
  return { ...normalized, status: 'submitted', attempt_id: attemptId };
}

async function updatePracticeAttempt(userId, attemptId, input) {
  const [rows] = await query('SELECT a.id, a.exercise_id, a.session_id, a.status, a.feedback_json, e.topic, e.language, e.title FROM practice_attempts a JOIN practice_exercises e ON e.id=a.exercise_id WHERE a.id=? AND a.user_id=? LIMIT 1', [attemptId,userId]);
  if (!rows[0]) { const error=new Error('Practice attempt not found.'); error.statusCode=404; error.code='PRACTICE_ATTEMPT_NOT_FOUND'; throw error; }
  const previousStatus = rows[0].status;
  const status=['started','submitted','completed','abandoned'].includes(input.status) ? input.status : 'submitted';
  if (previousStatus === 'completed') { const error=new Error('Completed practice attempts are read-only.'); error.statusCode=409; error.code='PRACTICE_ATTEMPT_FINALIZED'; throw error; }
  const sourceCode=typeof input.source_code==='string' ? input.source_code.slice(0,200000) : null;
  const answerText=typeof input.answer_text==='string' ? input.answer_text.slice(0,10000) : null;
  const hintsUsed=Math.max(0, Math.min(99, Number(input.hints_used || 0)));
  const storedEvaluation = parseJson(rows[0].feedback_json, null);
  const verifiedScore = storedEvaluation && storedEvaluation.source === 'server-ai' && storedEvaluation.passed === true ? clamp(storedEvaluation.overall_score, 0, 100) : null;
  if (status === 'completed' && verifiedScore == null) { const error = new Error('Evaluate the practice attempt before completing it.'); error.statusCode = 422; error.code = 'PRACTICE_EVALUATION_REQUIRED'; throw error; }
  const score = status === 'completed' ? verifiedScore : null;
  const [updateResult] = await execute(`UPDATE practice_attempts SET status=?, source_code=COALESCE(?, source_code), answer_text=COALESCE(?, answer_text), score=?, hints_used=?, submitted_at=IF(? IN ('submitted','completed'), COALESCE(submitted_at,CURRENT_TIMESTAMP(3)), submitted_at), completed_at=IF(?='completed', COALESCE(completed_at,CURRENT_TIMESTAMP(3)), completed_at), updated_at=CURRENT_TIMESTAMP(3) WHERE id=? AND user_id=? AND (? <> 'completed' OR status <> 'completed')`, [status,sourceCode,answerText,score,hintsUsed,status,status,attemptId,userId,status]);
  if (status === 'completed' && Number(updateResult?.affectedRows || 0) !== 1) { const error=new Error('Completed practice attempts are read-only.'); error.statusCode=409; error.code='PRACTICE_ATTEMPT_FINALIZED'; throw error; }
  if (sourceCode) await execute('INSERT INTO code_snapshots (session_id, user_id, language, filename, source_code) SELECT session_id, user_id, e.language, e.title, ? FROM practice_attempts a JOIN practice_exercises e ON e.id=a.exercise_id WHERE a.id=?', [sourceCode,attemptId]);
  await execute('INSERT INTO progress_events (user_id, event_type, subject_key, metadata_json) VALUES (?, ?, ?, ?)', [userId, `practice_${status}`, rows[0].topic, JSON.stringify({attemptId,exerciseId:rows[0].exercise_id,hintsUsed,score})]);
  if (status==='completed') {
    await execute('UPDATE learner_recommendations SET status=\'completed\' WHERE user_id=? AND exercise_id=?', [userId,rows[0].exercise_id]);
    await execute("UPDATE learning_sessions SET status='completed', completed_at=COALESCE(completed_at, CURRENT_TIMESTAMP(3)) WHERE id=? AND user_id=?", [rows[0].session_id, userId]);
    if (previousStatus !== 'completed') await recordDemonstratedEvidence(userId, rows[0], score);
  }
  await refreshDashboardMetrics(userId);
  const [updated] = await query('SELECT id, exercise_id, session_id, status, score, hints_used, started_at, submitted_at, completed_at FROM practice_attempts WHERE id=?', [attemptId]);
  return updated[0];
}

module.exports = { dashboardFor, practiceFor, historyFor, conceptsFor, startPracticeAttempt, updatePracticeAttempt, savePracticeEvaluation, refreshDashboardMetrics, recordDemonstratedEvidence };
