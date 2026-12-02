function boundedScore(value) {
  const score = Number(value);
  return Number.isFinite(score) ? Math.max(0, Math.min(100, Math.round(score * 100) / 100)) : null;
}

function normalizeEvaluation(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const criteria = Array.isArray(value.criteria_results) ? value.criteria_results
    .filter(item => item && typeof item.criterion === 'string' && typeof item.met === 'boolean')
    .map(item => ({ criterion: item.criterion.slice(0, 500), met: item.met, evidence: typeof item.evidence === 'string' ? item.evidence.slice(0, 1000) : '' })) : [];
  const strengths = Array.isArray(value.strengths) ? value.strengths.filter(item => typeof item === 'string').map(item => item.slice(0, 500)).slice(0, 8) : [];
  const improvements = Array.isArray(value.improvements) ? value.improvements.filter(item => typeof item === 'string').map(item => item.slice(0, 500)).slice(0, 8) : [];
  const scores = {
    correctness_score: boundedScore(value.correctness_score),
    reasoning_score: boundedScore(value.reasoning_score),
    understanding_score: boundedScore(value.understanding_score),
    overall_score: boundedScore(value.overall_score),
    confidence: Number.isFinite(Number(value.confidence)) ? Math.max(0, Math.min(1, Number(value.confidence))) : 0
  };
  if (Object.values(scores).some(value => value === null)) return null;
  return {
    ...scores,
    passed: value.passed === true,
    feedback: typeof value.feedback === 'string' ? value.feedback.slice(0, 2400) : '',
    strengths,
    improvements,
    criteria_results: criteria
  };
}

function practiceEvaluationMessages(exercise, submission, contextPrompt) {
  return [{
    role: 'system',
    content: 'You are evaluating a programming exercise as a careful mentor. Assess only the submitted code and explanation against the stated criteria. Do not claim to have executed code or tests. If execution evidence is absent, judge correctness from inspection and say so. Score correctness, reasoning, and understanding separately from 0 to 100. Mark passed only when the core criteria are met and the evidence is sufficient. Give specific strengths and next improvements. Return the complete CodeCompass mentor JSON envelope with kind set to review, nonempty required text fields, hints as an ordered array (it may be empty), solution null, exercise null, learned_signals as an array (it may be empty), and the required evaluation object. Return JSON only.'
  }, {
    role: 'user',
    content: JSON.stringify({
      learner_context: contextPrompt,
      exercise: {
        title: exercise.title,
        language: exercise.language,
        topic: exercise.topic,
        prompt: exercise.prompt,
        success_criteria: exercise.success_criteria
      },
      submission: {
        source_code: String(submission.source_code || '').slice(0, 30000),
        answer_text: String(submission.answer_text || '').slice(0, 8000)
      },
      required_evaluation: ['correctness_score', 'reasoning_score', 'understanding_score', 'overall_score', 'passed', 'feedback', 'strengths', 'improvements', 'criteria_results', 'confidence']
    })
  }];
}

module.exports = { normalizeEvaluation, practiceEvaluationMessages };
