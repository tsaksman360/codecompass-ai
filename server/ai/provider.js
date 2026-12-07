const crypto = require('crypto');
const { mentorSchema, normalizeMentorOutput, validateMentorOutput } = require('./schemas');

let providerInstance;
let providerSignature = '';
const catalogCache = new Map();

function trimBase(url) { return String(url || '').replace(/\/+$/, ''); }
function apiKeyFingerprint(apiKey) { return crypto.createHash('sha256').update(String(apiKey || '')).digest('hex').slice(0, 16); }
function normalizedBaseUrl(url) {
  try {
    const parsed = new URL(trimBase(url));
    parsed.hash = '';
    parsed.search = '';
    parsed.hostname = parsed.hostname.toLowerCase();
    return trimBase(parsed.toString());
  } catch {
    return trimBase(url);
  }
}
function modelCatalogCacheKey({ kind, baseUrl, apiKey, discoveryEnabled }) {
  return [kind || 'unknown', normalizedBaseUrl(baseUrl), apiKeyFingerprint(apiKey), discoveryEnabled ? 'discovery-enabled' : 'discovery-disabled'].join('|');
}
function isRetryable(status) { return status === 408 || status === 409 || status === 429 || status >= 500; }
function wait(ms) { return new Promise(resolve => setTimeout(resolve, ms)); }
function extractText(data) {
  const content = data?.choices?.[0]?.message?.content;
  if (Array.isArray(content)) return content.filter(part => part.type === 'text').map(part => part.text).join('\n');
  return typeof content === 'string' ? content : '';
}
function parseJsonText(text) {
  const candidate = String(text || '').trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
  try { return JSON.parse(candidate); } catch {}
  const start = candidate.indexOf('{'); const end = candidate.lastIndexOf('}');
  if (start >= 0 && end > start) return JSON.parse(candidate.slice(start, end + 1));
  throw new Error('The mentor returned no valid JSON object.');
}
function modelCatalogUrl(baseUrl) { return `${trimBase(baseUrl)}/models`; }
async function getCatalog(baseUrl, apiKey, options = {}) {
  const key = modelCatalogCacheKey({ ...options, baseUrl, apiKey });
  const cached = catalogCache.get(key);
  if (cached && cached.expiresAt > Date.now()) return cached.models;
  const response = await fetch(modelCatalogUrl(baseUrl), { headers:{ Authorization:`Bearer ${apiKey}` } });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || data.error) {
    const error = new Error(data.error?.message || 'AI model catalog is unavailable.');
    error.status = response.status;
    error.code = 'AI_MODEL_CATALOG_FAILED';
    throw error;
  }
  const models = Array.isArray(data.data) ? data.data : [];
  catalogCache.set(key, { expiresAt:Date.now() + 10 * 60 * 1000, models });
  return models;
}

class LlmProvider {
  constructor({ kind, baseUrl, apiKey, model, discoveryEnabled }) {
    this.kind = kind;
    this.baseUrl = normalizedBaseUrl(baseUrl);
    this.apiKey = apiKey;
    this.model = model || null;
    this.discoveryEnabled = Boolean(discoveryEnabled);
  }
  configured() { return Boolean(this.baseUrl && this.apiKey && (this.model || this.discoveryEnabled)); }
  configurationError() {
    if (this.baseUrl && this.apiKey && !this.model && !this.discoveryEnabled) return 'AI_MODEL_NOT_CONFIGURED';
    return 'AI_PROVIDER_NOT_CONFIGURED';
  }
  async resolveModel() {
    if (this.model) return { model:this.model, source:'explicit' };
    if (!this.discoveryEnabled) {
      const error = new Error('An explicit AI model is required when model discovery is disabled.');
      error.code = 'AI_MODEL_NOT_CONFIGURED';
      throw error;
    }
    const models = await getCatalog(this.baseUrl, this.apiKey, { kind:this.kind, discoveryEnabled:this.discoveryEnabled });
    const available = models.filter(item => item.status !== 'temporarily_unavailable' && item.status !== 'deprecated');
    const preferred = ['gpt-5-mini','gpt-5','gpt-5-nano','gemini-3.8-flash','gemini-3-flash-preview'];
    const selected = preferred.map(id => available.find(item => item.id === id)).find(Boolean) || available[0];
    if (!selected) {
      const error = new Error('No usable AI model is available in the current catalog.');
      error.code = 'AI_MODEL_UNAVAILABLE';
      throw error;
    }
    return { model:selected.id, source:'discovered' };
  }
  async completeJson(messages, { temperature = 0.2 } = {}) {
    const resolved = await this.resolveModel();
    const model = resolved.model;
    let useJsonMode = true;
    let lastError;
    for (let attempt=0; attempt<2; attempt++) {
      const controller = new AbortController(); const timer = setTimeout(() => controller.abort(), 90000);
      try {
        const body = { model, messages, temperature, ...(useJsonMode ? { response_format:{ type:'json_object' } } : {}) };
        const response = await fetch(`${this.baseUrl}/chat/completions`, { method:'POST', headers:{'Content-Type':'application/json',Authorization:`Bearer ${this.apiKey}`}, body:JSON.stringify(body), signal:controller.signal });
        const data = await response.json().catch(() => ({}));
        if (!response.ok || data.error) {
          const error = new Error(data.error?.message || `AI provider returned HTTP ${response.status}.`);
          error.status=response.status; error.retryAfter=response.headers.get('retry-after'); error.code='AI_PROVIDER_REQUEST_FAILED';
          if (attempt === 0 && useJsonMode && (response.status === 400 || response.status === 404) && /response.?format|json|structured|unsupported/i.test(error.message)) { useJsonMode=false; lastError=error; continue; }
          if (!isRetryable(response.status) || attempt === 1) throw error;
          lastError=error; await wait(Math.min(5000, Number(error.retryAfter || 0) * 1000 || 500 * (attempt + 1))); continue;
        }
        const content = extractText(data);
        if (!content) { if (attempt === 0 && useJsonMode) { useJsonMode=false; continue; } throw Object.assign(new Error('AI provider returned empty content.'), { code:'AI_EMPTY_RESPONSE' }); }
        const parsed = normalizeMentorOutput(parseJsonText(content)); const validationErrors = validateMentorOutput(parsed);
        if (validationErrors.length) throw Object.assign(new Error(`Mentor response failed validation: ${validationErrors.join('; ')}`), { code:'AI_RESPONSE_INVALID' });
        return { data:parsed, model, modelSource:resolved.source, usage:data.usage || null };
      } catch (error) {
        if (error.name === 'AbortError') error = Object.assign(new Error('AI provider request timed out.'), { code:'AI_PROVIDER_TIMEOUT' });
        lastError=error;
        if (attempt === 0 && (error.status === 429 || error.status >= 500 || error.code === 'ECONNRESET')) { await wait(600); continue; }
        throw error;
      } finally { clearTimeout(timer); }
    }
    throw lastError || Object.assign(new Error('AI provider request failed.'), { code:'AI_PROVIDER_REQUEST_FAILED' });
  }
}

function discoveryEnabledFromEnv() {
  const setting = process.env.AI_MODEL_DISCOVERY ?? process.env.AI_DISCOVERY_ENABLED;
  return setting == null || !['false','0','off','disabled'].includes(String(setting).toLowerCase());
}
function getProvider() {
  const explicitProvider = process.env.AI_PROVIDER || '';
  const rawBaseUrl = process.env.AI_BASE_URL || process.env.MANUS_API_URL || process.env.BUILT_IN_FORGE_API_URL || '';
  const apiKey = process.env.AI_API_KEY || process.env.MANUS_API_KEY || process.env.BUILT_IN_FORGE_API_KEY || '';
  const model = process.env.AI_MODEL || process.env.MANUS_LLM_MODEL || '';
  const catalogBacked = !process.env.AI_BASE_URL && Boolean(process.env.MANUS_API_URL || process.env.BUILT_IN_FORGE_API_URL);
  const discoveryEnabled = discoveryEnabledFromEnv();
  const baseUrl = rawBaseUrl ? (rawBaseUrl.endsWith('/v1') ? rawBaseUrl : `${rawBaseUrl}/v1`) : '';
  const kind = catalogBacked ? 'manus-built-in' : (explicitProvider || 'openai-compatible');
  const signature = [kind, normalizedBaseUrl(baseUrl), apiKeyFingerprint(apiKey), model, discoveryEnabled ? '1' : '0'].join('|');
  if (providerSignature === signature) return providerInstance;
  providerSignature = signature;
  if (explicitProvider === 'none' || !baseUrl || !apiKey) return providerInstance = null;
  return providerInstance = new LlmProvider({ kind, baseUrl, apiKey, model, discoveryEnabled });
}
function providerStatus() {
  const provider = getProvider();
  if (!provider) return { configured:false, provider:null, model:null, model_source:null, discovery_enabled:discoveryEnabledFromEnv(), error_code:'AI_PROVIDER_NOT_CONFIGURED', message:'No AI provider is configured yet. Add server-side credentials to enable live mentor workflows.' };
  return { configured:provider.configured(), provider:provider.kind, model:provider.model || (provider.discoveryEnabled ? 'catalog-selected' : null), model_source:provider.model ? 'explicit' : (provider.discoveryEnabled ? 'discovered' : null), discovery_enabled:provider.discoveryEnabled, error_code:provider.configured() ? null : provider.configurationError(), message:provider.configured() ? 'Live mentor workflows are configured on the server.' : 'An explicit AI model is required because model discovery is disabled.' };
}
async function runMentor(messages) {
  const provider=getProvider();
  if (!provider || !provider.configured()) { const error=Object.assign(new Error('The AI provider configuration is incomplete.'), { code:provider?.configurationError?.() || 'AI_PROVIDER_NOT_CONFIGURED' }); throw error; }
  return provider.completeJson(messages);
}
function clearProviderCaches() { catalogCache.clear(); providerInstance = undefined; providerSignature = ''; }

module.exports = { mentorSchema, getProvider, providerStatus, runMentor, getCatalog, modelCatalogCacheKey, clearProviderCaches };
