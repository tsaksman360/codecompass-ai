const WORKFLOWS = new Set(['analysis', 'hint', 'explanation', 'solution', 'review', 'exercise']);
const MESSAGE_TYPES = { analysis: 'observation', hint: 'hint', explanation: 'explanation', solution: 'solution', review: 'review', exercise: 'observation' };

function number(value, fallback = 0) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function teachingBand(context = {}, language, topic) {
  const profileLevel = String(context.profile?.experience_level || '').toLowerCase();
  const relevant = (context.skills || []).filter(skill => {
    const key = String(skill.skill_key || '').toLowerCase();
    return !language && !topic || key.includes(String(language || '').toLowerCase()) || key.includes(String(topic || '').toLowerCase());
  });
  const demonstratedCount = relevant.reduce((sum, skill) => sum + number(skill.demonstrated_evidence_count), 0);
  const demonstratedScores = relevant.filter(skill => number(skill.demonstrated_evidence_count) > 0).map(skill => number(skill.demonstrated_proficiency_score));
  const demonstrated = demonstratedScores.length ? demonstratedScores.reduce((sum, score) => sum + score, 0) / demonstratedScores.length : 0;
  const inferredScores = relevant.map(skill => number(skill.inferred_proficiency_score));
  const inferred = inferredScores.length ? inferredScores.reduce((sum, score) => sum + score, 0) / inferredScores.length : 0;
  if (demonstratedCount >= 2 && demonstrated >= 75) return 'advanced';
  if (demonstratedCount >= 1 && demonstrated >= 45) return 'intermediate';
  if (demonstratedCount === 0 && profileLevel === 'advanced' && inferred >= 70) return 'intermediate';
  return 'beginner';
}

function compactContext(context = {}) {
  return {
    profile: context.profile ? {
      experience_level: context.profile.experience_level || null,
      learning_goal: context.profile.learning_goal || null,
      teaching_style: context.profile.teaching_style || null,
      solution_reveal_preference: Boolean(context.profile.solution_reveal_preference),
      plain_language_preference: Boolean(context.profile.plain_language_preference),
      current_focus: context.profile.current_focus || null,
      adaptive_summary: String(context.profile.adaptive_summary || '').slice(0, 1200)
    } : null,
    skills: (context.skills || []).slice(0, 12).map(skill => ({
      skill_type: skill.skill_type,
      skill_key: skill.skill_key,
      inferred_proficiency_score: number(skill.inferred_proficiency_score),
      inferred_confidence_score: number(skill.inferred_confidence_score),
      inferred_evidence_count: number(skill.inferred_evidence_count),
      demonstrated_proficiency_score: number(skill.demonstrated_proficiency_score),
      demonstrated_confidence_score: number(skill.demonstrated_confidence_score),
      demonstrated_evidence_count: number(skill.demonstrated_evidence_count)
    })),
    recent_progress: (context.recent_progress || []).slice(0, 6).map(event => ({
      event_type: event.event_type,
      subject_key: event.subject_key,
      created_at: event.created_at,
      metadata_json: String(event.metadata_json || '').slice(0, 600)
    })),
    recent_messages: (context.recent_messages || []).slice(-6).map(message => ({
      role: message.role,
      message_type: message.message_type,
      content: String(message.content || '').slice(0, 1800),
      created_at: message.created_at
    }))
  };
}

function contextPrompt(context) {
  return JSON.stringify(compactContext(context));
}

function mentorMessages(input, context, action) {
  const band = teachingBand(context, input.language, input.topic);
  const requestedHintLevel = Number.isInteger(input.hint_level) ? Math.min(5, Math.max(1, input.hint_level)) : null;
  const outputContract = `Return exactly one JSON object with these required keys: kind, headline, summary, diagnosis, next_step, hints, explanation, review_points, solution, exercise, evaluation, confidence, should_reveal_solution, learned_signals, learner_model_update. kind must be ${action}. evaluation is null unless kind is review; otherwise it is {correctness_score,reasoning_score,understanding_score,overall_score,passed,feedback,strengths,improvements,criteria_results,confidence}. hints must contain at most five ordered items with levels 1 through 5. Do not claim code executed, tests passed, output observed, or tools used unless the learner supplied that evidence. Do not use Markdown fences or commentary outside JSON.`;
  const system = `You are CodeCompass, an adaptive programming mentor. Guide, do not just give answers. The learner's evidence-aware teaching band for this request is ${band}. Demonstrated evidence outranks self-reported experience and prior exposure; when demonstrated evidence is absent, teach as a beginner while respecting the learner's goals. For beginners, use plain language and one concrete mental model. For intermediate learners, ask for a prediction and focus on trade-offs. For advanced learners, probe edge cases, constraints, and design decisions. For hint level ${requestedHintLevel || 'not specified'}, reveal only the smallest next step at that level. Level 1 must ask the learner to inspect, predict, or explain before naming a fix. Levels 2–4 may expose increasingly specific causes or strategies. Level 5 may show a near-complete path but not the full solution unless the learner explicitly requests the solution workflow. Honor solution_reveal_preference, but treat an explicit solution workflow as a direct request. ${outputContract}`;
  const user = `Learner context (compact and bounded):\n${contextPrompt(context)}\n\nCurrent request:\n${JSON.stringify({ action, language: input.language, topic: input.topic, question: input.question, code: input.code, requestedHintLevel }, null, 2)}\n\nAdaptation rules: distinguish syntax errors, conceptual gaps, and missing reasoning; attach learned signals only to evidence in this request; keep explanations proportional to the teaching band; make generated exercises have at least three observable success criteria.`;
  return [{ role: 'system', content: system }, { role: 'user', content: user }];
}

function applyMentorPolicy(output, action, requestedHintLevel) {
  const value = { ...output };
  if (action !== 'solution') {
    value.solution = null;
    value.should_reveal_solution = false;
  }
  if (action === 'hint') {
    const level = Math.min(5, Math.max(1, Number(requestedHintLevel || 1)));
    value.hints = (value.hints || []).filter(item => item.level <= level).sort((a, b) => a.level - b.level).slice(-1);
  }
  if (action !== 'exercise' && value.exercise) value.exercise = null;
  if (action !== 'review' && value.evaluation) value.evaluation = null;
  return value;
}

module.exports = { WORKFLOWS, MESSAGE_TYPES, compactContext, contextPrompt, teachingBand, mentorMessages, applyMentorPolicy };
