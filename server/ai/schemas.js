const mentorSchema = {
  type: 'object',
  properties: {
    kind: { type: 'string', enum: ['analysis','hint','explanation','solution','review','exercise'] },
    headline: { type: 'string' },
    summary: { type: 'string' },
    diagnosis: { type: 'string' },
    next_step: { type: 'string' },
    hints: { type: 'array', items: { type: 'object', properties: { level: { type: 'integer' }, text: { type: 'string' }, rationale: { type: 'string' } }, required: ['level','text','rationale'], additionalProperties: false } },
    explanation: { type: 'string' },
    review_points: { type: 'array', items: { type: 'string' } },
    solution: { type: ['string','null'] },
    exercise: { anyOf: [{ type:'null' }, { type:'object', properties: { title:{type:'string'}, prompt:{type:'string'}, starter_code:{type:'string'}, success_criteria:{type:'array',items:{type:'string',minLength:1}} }, required:['title','prompt','starter_code','success_criteria'], additionalProperties:false }] },
    evaluation: { anyOf: [{ type:'null' }, { type:'object', properties: { correctness_score:{type:'number'}, reasoning_score:{type:'number'}, understanding_score:{type:'number'}, overall_score:{type:'number'}, passed:{type:'boolean'}, feedback:{type:'string'}, strengths:{type:'array',items:{type:'string'}}, improvements:{type:'array',items:{type:'string'}}, criteria_results:{type:'array',items:{type:'object',properties:{criterion:{type:'string'},met:{type:'boolean'},evidence:{type:'string'}},required:['criterion','met','evidence'],additionalProperties:false}}, confidence:{type:'number'} }, required:['correctness_score','reasoning_score','understanding_score','overall_score','passed','feedback','strengths','improvements','criteria_results','confidence'], additionalProperties:false }] },
    confidence: { type: 'number' },
    should_reveal_solution: { type: 'boolean' },
    learned_signals: { type: 'array', items: { type:'object', properties: { skill_key:{type:'string'}, skill_type:{type:'string',enum:['language','topic','technology']}, evidence:{type:'string'}, direction:{type:'string',enum:['strengthen','weaken','unknown']}, confidence:{type:'number'} }, required:['skill_key','skill_type','evidence','direction','confidence'], additionalProperties:false } },
    learner_model_update: { type: 'string' }
  },
  required: ['kind','headline','summary','diagnosis','next_step','hints','explanation','review_points','solution','exercise','evaluation','confidence','should_reveal_solution','learned_signals','learner_model_update'],
  additionalProperties: false
};

function normalizeMentorOutput(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return value;
  const output = { ...value };
  output.hints = Array.isArray(output.hints) ? output.hints.map((item, index) => {
    if (typeof item === 'string' && item.trim()) return { level:index + 1, text:item.trim(), rationale:'Use this step to inspect or predict before changing the code.' };
    return item;
  }).filter(item => item && Number.isInteger(item.level) && item.level >= 1 && item.level <= 5 && typeof item.text === 'string' && item.text.trim() && typeof item.rationale === 'string' && item.rationale.trim()).sort((a, b) => a.level - b.level).slice(0, 5) : [];
  output.review_points = Array.isArray(output.review_points) ? output.review_points.filter(item => typeof item === 'string') : [];
  output.solution = typeof output.solution === 'string' ? output.solution : null;
  output.exercise = output.exercise && typeof output.exercise === 'object' && typeof output.exercise.title === 'string' && typeof output.exercise.prompt === 'string' && typeof output.exercise.starter_code === 'string' && Array.isArray(output.exercise.success_criteria) ? { ...output.exercise, success_criteria:output.exercise.success_criteria.filter(item => typeof item === 'string' && item.trim()).slice(0, 8) } : null;
  if (output.kind !== 'exercise') output.exercise = null;
  output.evaluation = output.kind === 'review' && output.evaluation && typeof output.evaluation === 'object' ? output.evaluation : null;
  output.confidence = typeof output.confidence === 'number' ? Math.max(0, Math.min(1, output.confidence)) : 0.5;
  output.should_reveal_solution = typeof output.should_reveal_solution === 'boolean' ? output.should_reveal_solution : false;
  output.learned_signals = Array.isArray(output.learned_signals) ? output.learned_signals.filter(item => item && typeof item.skill_key === 'string' && item.skill_key.trim() && ['language','topic','technology'].includes(item.skill_type) && typeof item.evidence === 'string' && item.evidence.trim() && ['strengthen','weaken','unknown'].includes(item.direction) && Number.isFinite(item.confidence)).map(item => ({ ...item, skill_key:item.skill_key.slice(0, 120), evidence:item.evidence.slice(0, 1000), confidence:Math.max(0, Math.min(1, item.confidence)) })) : [];
  output.learner_model_update = typeof output.learner_model_update === 'string' ? output.learner_model_update : typeof output.learner_model_update?.notes === 'string' ? output.learner_model_update.notes : '';
  return output;
}

function validateMentorOutput(value) {
  const errors = [];
  if (!value || typeof value !== 'object' || Array.isArray(value)) return ['result must be an object'];
  for (const key of mentorSchema.required) if (!(key in value)) errors.push(`missing ${key}`);
  for (const key of ['kind','headline','summary','diagnosis','next_step','explanation','learner_model_update']) if (typeof value[key] !== 'string') errors.push(`${key} must be a string`);
  if (!mentorSchema.properties.kind.enum.includes(value.kind)) errors.push('kind is invalid');
  if (!Array.isArray(value.hints) || value.hints.length > 5 || value.hints.some((item, index) => !item || !Number.isInteger(item.level) || item.level < 1 || item.level > 5 || (index && item.level <= value.hints[index - 1].level) || typeof item.text !== 'string' || !item.text.trim() || typeof item.rationale !== 'string' || !item.rationale.trim())) errors.push('hints must contain strictly increasing levels 1-5 and nonempty text');
  if (!Array.isArray(value.review_points) || value.review_points.some(item => typeof item !== 'string')) errors.push('review_points must be strings');
  if (value.solution !== null && typeof value.solution !== 'string') errors.push('solution must be a string or null');
  if (typeof value.confidence !== 'number' || value.confidence < 0 || value.confidence > 1) errors.push('confidence must be between 0 and 1');
  if (typeof value.should_reveal_solution !== 'boolean') errors.push('should_reveal_solution must be boolean');
  if (!Array.isArray(value.learned_signals) || value.learned_signals.some(item => !item || typeof item.skill_key !== 'string' || !mentorSchema.properties.learned_signals.items.properties.skill_type.enum.includes(item.skill_type) || typeof item.evidence !== 'string' || !['strengthen','weaken','unknown'].includes(item.direction) || typeof item.confidence !== 'number' || item.confidence < 0 || item.confidence > 1)) errors.push('learned_signals are invalid');
  if (value.exercise !== null && (!value.exercise || typeof value.exercise.title !== 'string' || typeof value.exercise.prompt !== 'string' || typeof value.exercise.starter_code !== 'string' || !Array.isArray(value.exercise.success_criteria) || value.exercise.success_criteria.length < 3 || value.exercise.success_criteria.some(item => typeof item !== 'string' || !item.trim()))) errors.push('exercise requires at least three nonempty success criteria');
  if (value.evaluation !== null && (!value.evaluation || !['correctness_score','reasoning_score','understanding_score','overall_score'].every(key => Number.isFinite(value.evaluation[key]) && value.evaluation[key] >= 0 && value.evaluation[key] <= 100) || typeof value.evaluation.passed !== 'boolean' || typeof value.evaluation.feedback !== 'string' || !Array.isArray(value.evaluation.strengths) || !Array.isArray(value.evaluation.improvements) || !Array.isArray(value.evaluation.criteria_results) || !Number.isFinite(value.evaluation.confidence) || value.evaluation.confidence < 0 || value.evaluation.confidence > 1 || value.evaluation.criteria_results.some(item => !item || typeof item.criterion !== 'string' || typeof item.met !== 'boolean' || typeof item.evidence !== 'string'))) errors.push('evaluation is invalid');
  return errors;
}

module.exports = { mentorSchema, normalizeMentorOutput, validateMentorOutput };
