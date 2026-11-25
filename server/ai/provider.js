const { mentorSchema, normalizeMentorOutput, validateMentorOutput } = require('./schemas');

let providerInstance;
let catalogCache = { expiresAt: 0, models: [] };

function trimBase(url) { return String(url || '').replace(/\/$/, ''); }
function isRetryable(status) { return status === 408 || status === 409 || status === 429 || status >= 500; }
function wait(ms) { return new Promise(resolve => setTimeout(resolve, ms)); }
function extractText(data) {
  const content = data?.choices?.[0]?.message?.content;
  if (Array.isArray(content)) return content.filter(part => part.type === 'text').map(part => part.text).join('\n');
  return typeof content === 'string' ? content : '';
}
function parseJsonText(text) {
  let candidate = String(text || '').trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
  try { return JSON.parse(candidate); } catch {}
  const start = candidate.indexOf('{'); const end = candidate.lastIndexOf('}');
  if (start >= 0 && end > start) return JSON.parse(candidate.slice(start, end + 1));
  throw new Error('The mentor returned no valid JSON object.');
}
function modelCatalogUrl(baseUrl) { return `${trimBase(baseUrl)}/models`; }
async function getCatalog(baseUrl, apiKey) {
  if (catalogCache.expiresAt > Date.now() && catalogCache.models.length) return catalogCache.models;
  const response = await fetch(modelCatalogUrl(baseUrl), { headers:{ Authorization:`Bearer ${apiKey}` } });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || data.error) throw new Error(data.error?.message || 'AI model catalog is unavailable.');
  const models = Array.isArray(data.data) ? data.data : [];
  catalogCache = { expiresAt:Date.now() + 10 * 60 * 1000, models };
  return models;
}

class LlmProvider {
  constructor({ kind, baseUrl, apiKey, model, catalogBacked }) { this.kind=kind; this.baseUrl=trimBase(baseUrl); this.apiKey=apiKey; this.model=model || null; this.catalogBacked=Boolean(catalogBacked); }
  configured() { return Boolean(this.baseUrl && this.apiKey && (this.catalogBacked || this.model)); }
  async resolveModel() {
    if (this.model) {
      if (!this.catalogBacked) return this.model;
      const models = await getCatalog(this.baseUrl, this.apiKey);
      if (models.length && !models.some(item => item.id === this.model)) throw new Error(`Configured AI model ${this.model} is not available in the current catalog.`);
      return this.model;
    }
    const models = await getCatalog(this.baseUrl, this.apiKey);
    const available = models.filter(item => item.status !== 'temporarily_unavailable' && item.status !== 'deprecated');
    const preferred = ['gpt-5-mini','gpt-5','gpt-5-nano','gemini-3.8-flash','gemini-3-flash-preview'];
    const selected = preferred.map(id => available.find(item => item.id === id)).find(Boolean) || available[0];
    if (!selected) throw new Error('No usable AI model is available in the current catalog.');
    return selected.id;
  }
  async completeJson(messages, { temperature = 0.2 } = {}) {
    const model = await this.resolveModel();
    let useJsonMode = true;
    let lastError;
    for (let attempt=0; attempt<2; attempt++) {
      const controller = new AbortController(); const timer = setTimeout(() => controller.abort(), 90000);
      try {
        const body = { model, messages, temperature, ...(useJsonMode ? { response_format:{ type:'json_object' } } : {}) };
        const response = await fetch(`${this.baseUrl}/chat/completions`, { method:'POST', headers:{'Content-Type':'application/json',Authorization:`Bearer ${this.apiKey}`}, body:JSON.stringify(body), signal:controller.signal });
        const data = await response.json().catch(() => ({}));
        if (!response.ok || data.error) {
          const error = new Error(data.error?.message || `AI provider returned HTTP ${response.status}.`); error.status=response.status; error.retryAfter=response.headers.get('retry-after');
          if (attempt === 0 && useJsonMode && (response.status === 400 || response.status === 404) && /response.?format|json|structured|unsupported/i.test(error.message)) { useJsonMode=false; lastError=error; continue; }
          if (!isRetryable(response.status) || attempt === 1) throw error;
          lastError=error; await wait(Math.min(5000, Number(error.retryAfter || 0) * 1000 || 500 * (attempt + 1))); continue;
        }
        const content = extractText(data);
        if (!content) { if (attempt === 0 && useJsonMode) { useJsonMode=false; continue; } throw new Error('AI provider returned empty content.'); }
        const parsed = normalizeMentorOutput(parseJsonText(content)); const validationErrors = validateMentorOutput(parsed);
        if (validationErrors.length) throw new Error(`Mentor response failed validation: ${validationErrors.join('; ')}`);
        return { data:parsed, model, usage:data.usage || null };
      } catch (error) {
        if (error.name === 'AbortError') error = new Error('AI provider request timed out.');
        lastError=error;
        if (attempt === 0 && (error.status === 429 || error.status >= 500 || error.code === 'ECONNRESET')) { await wait(600); continue; }
        throw error;
      } finally { clearTimeout(timer); }
    }
    throw lastError || new Error('AI provider request failed.');
  }
}

function getProvider() {
  if (providerInstance) return providerInstance;
  const explicitProvider = process.env.AI_PROVIDER || '';
  const baseUrl = process.env.AI_BASE_URL || process.env.MANUS_API_URL || process.env.BUILT_IN_FORGE_API_URL || '';
  const apiKey = process.env.AI_API_KEY || process.env.MANUS_API_KEY || process.env.BUILT_IN_FORGE_API_KEY || '';
  const model = process.env.AI_MODEL || process.env.MANUS_LLM_MODEL || '';
  if (explicitProvider === 'none') return providerInstance = null;
  const catalogBacked = !process.env.AI_BASE_URL && Boolean(process.env.MANUS_API_URL || process.env.BUILT_IN_FORGE_API_URL);
  if (baseUrl && apiKey) return providerInstance = new LlmProvider({ kind:catalogBacked ? 'manus-built-in' : (explicitProvider || 'openai-compatible'), baseUrl:baseUrl.endsWith('/v1') ? baseUrl : `${baseUrl}/v1`, apiKey, model, catalogBacked });
  return providerInstance = null;
}
function providerStatus() {
  const provider = getProvider();
  if (!provider) return { configured:false, provider:null, model:null, message:'No AI provider is configured yet. Add server-side credentials to enable live mentor workflows.' };
  return { configured:provider.configured(), provider:provider.kind, model:provider.model || 'catalog-selected', message:'Live mentor workflows are configured on the server.' };
}
async function runMentor(messages) { const provider=getProvider(); if (!provider || !provider.configured()) { const error=new Error('No AI provider is configured.'); error.code='AI_PROVIDER_NOT_CONFIGURED'; throw error; } return provider.completeJson(messages); }

module.exports = { mentorSchema, getProvider, providerStatus, runMentor };
