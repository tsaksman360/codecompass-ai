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
    exercise: { anyOf: [{ type:'null' }, { type:'object', properties: { title:{type:'string'}, prompt:{type:'string'}, starter_code:{type:'string'}, success_criteria:{type:'array',items:{type:'string'}} }, required:['title','prompt','starter_code','success_criteria'], additionalProperties:false }] },
    confidence: { type: 'number' },
    should_reveal_solution: { type: 'boolean' },
    learned_signals: { type: 'array', items: { type:'object', properties: { skill_key:{type:'string'}, skill_type:{type:'string',enum:['language','topic','technology']}, evidence:{type:'string'}, direction:{type:'string',enum:['strengthen','weaken','unknown']}, confidence:{type:'number'} }, required:['skill_key','skill_type','evidence','direction','confidence'], additionalProperties:false } },
    learner_model_update: { type: 'string' }
  },
  required: ['kind','headline','summary','diagnosis','next_step','hints','explanation','review_points','solution','exercise','confidence','should_reveal_solution','learned_signals','learner_model_update'],
  additionalProperties: false
};

function normalizeMentorOutput(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return value;
  const output = { ...value };
  output.hints = Array.isArray(output.hints) ? output.hints.filter(item => item && Number.isInteger(item.level) && typeof item.text === 'string' && typeof item.rationale === 'string') : [];
  output.review_points = Array.isArray(output.review_points) ? output.review_points.filter(item => typeof item === 'string') : [];
  output.solution = typeof output.solution === 'string' ? output.solution : null;
  output.exercise = output.exercise && typeof output.exercise === 'object' && typeof output.exercise.title === 'string' && typeof output.exercise.prompt === 'string' && typeof output.exercise.starter_code === 'string' && Array.isArray(output.exercise.success_criteria) ? output.exercise : null;
  output.confidence = typeof output.confidence === 'number' ? Math.max(0, Math.min(1, output.confidence)) : 0.5;
  output.should_reveal_solution = typeof output.should_reveal_solution === 'boolean' ? output.should_reveal_solution : false;
  output.learned_signals = Array.isArray(output.learned_signals) ? output.learned_signals.filter(item => item && typeof item.skill_key === 'string' && ['language','topic','technology'].includes(item.skill_type) && typeof item.evidence === 'string' && ['strengthen','weaken','unknown'].includes(item.direction) && typeof item.confidence === 'number').map(item => ({ ...item, confidence:Math.max(0, Math.min(1, item.confidence)) })) : [];
  output.learner_model_update = typeof output.learner_model_update === 'string' ? output.learner_model_update : '';
  return output;
}

function validateMentorOutput(value) {
  const errors = [];
  if (!value || typeof value !== 'object' || Array.isArray(value)) return ['result must be an object'];
  for (const key of mentorSchema.required) if (!(key in value)) errors.push(`missing ${key}`);
  for (const key of ['kind','headline','summary','diagnosis','next_step','explanation','learner_model_update']) if (typeof value[key] !== 'string') errors.push(`${key} must be a string`);
  if (!mentorSchema.properties.kind.enum.includes(value.kind)) errors.push('kind is invalid');
  if (!Array.isArray(value.hints) || value.hints.some(item => !item || !Number.isInteger(item.level) || typeof item.text !== 'string' || typeof item.rationale !== 'string')) errors.push('hints must contain level, text, and rationale');
  if (!Array.isArray(value.review_points) || value.review_points.some(item => typeof item !== 'string')) errors.push('review_points must be strings');
  if (value.solution !== null && typeof value.solution !== 'string') errors.push('solution must be a string or null');
  if (typeof value.confidence !== 'number' || value.confidence < 0 || value.confidence > 1) errors.push('confidence must be between 0 and 1');
  if (typeof value.should_reveal_solution !== 'boolean') errors.push('should_reveal_solution must be boolean');
  if (!Array.isArray(value.learned_signals) || value.learned_signals.some(item => !item || typeof item.skill_key !== 'string' || !mentorSchema.properties.learned_signals.items.properties.skill_type.enum.includes(item.skill_type) || typeof item.evidence !== 'string' || !['strengthen','weaken','unknown'].includes(item.direction) || typeof item.confidence !== 'number' || item.confidence < 0 || item.confidence > 1)) errors.push('learned_signals are invalid');
  if (value.exercise !== null && (!value.exercise || typeof value.exercise.title !== 'string' || typeof value.exercise.prompt !== 'string' || typeof value.exercise.starter_code !== 'string' || !Array.isArray(value.exercise.success_criteria))) errors.push('exercise is invalid');
  return errors;
}

module.exports = { mentorSchema, normalizeMentorOutput, validateMentorOutput };
