const { query } = require('../db');

async function learnerContext(userId, sessionId) {
  const [profiles] = await query('SELECT experience_level, learning_goal, teaching_style, solution_reveal_preference, plain_language_preference, celebrate_attempt_preference, current_focus, adaptive_summary FROM learner_profiles WHERE user_id=? LIMIT 1', [userId]);
  const [skills] = await query('SELECT skill_type, skill_key, inferred_proficiency_score, inferred_confidence_score, inferred_evidence_count, demonstrated_proficiency_score, demonstrated_confidence_score, demonstrated_evidence_count FROM learner_skills WHERE user_id=? ORDER BY demonstrated_evidence_count DESC, inferred_confidence_score DESC, inferred_evidence_count DESC LIMIT 24', [userId]);
  const [events] = await query('SELECT event_type, subject_key, metadata_json, created_at FROM progress_events WHERE user_id=? ORDER BY created_at DESC LIMIT 12', [userId]);
  let messages = [];
  if (sessionId) { const [rows] = await query('SELECT role, message_type, content, created_at FROM session_messages WHERE user_id=? AND session_id=? ORDER BY created_at DESC LIMIT 12', [userId, sessionId]); messages = rows.reverse(); }
  return { profile:profiles[0] || null, skills, recent_progress:events, recent_messages:messages };
}
function contextPrompt(context) { return JSON.stringify(context, null, 2).slice(0, 24000); }
module.exports = { learnerContext, contextPrompt };
