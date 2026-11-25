const SENSITIVE_KEY = /(authorization|api[_-]?key|access[_-]?token|refresh[_-]?token|password|secret|cookie|set-cookie|prompt|question|source[_-]?code|content|body|response)/i;

function redactString(value) {
  return String(value || '')
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer [REDACTED]')
    .replace(/(api[_-]?key|access[_-]?token|refresh[_-]?token|password|secret|authorization|cookie)\s*[:=]\s*[^\s,;]+/gi, '$1=[REDACTED]')
    .replace(/https?:\/\/[^\s]+/gi, match => {
      try {
        const url = new URL(match);
        return `${url.origin}${url.pathname}`;
      } catch {
        return '[URL_REDACTED]';
      }
    })
    .slice(0, 1000);
}

function redact(value, key = '') {
  if (value == null) return value;
  if (SENSITIVE_KEY.test(key)) return '[REDACTED]';
  if (value instanceof Error) return safeError(value);
  if (Array.isArray(value)) return value.slice(0, 20).map(item => redact(item, key));
  if (typeof value === 'object') {
    const output = {};
    for (const [childKey, childValue] of Object.entries(value).slice(0, 40)) output[childKey] = redact(childValue, childKey);
    return output;
  }
  return typeof value === 'string' ? redactString(value) : value;
}

function safeError(error) {
  return {
    name: String(error?.name || 'Error').slice(0, 80),
    code: String(error?.code || '').slice(0, 120) || undefined,
    status: Number.isFinite(Number(error?.status)) ? Number(error.status) : undefined,
    message: redactString(error?.message || 'Unknown error')
  };
}

function sanitizeEndpoint(value) {
  try {
    const url = new URL(String(value || ''));
    return `${url.origin}${url.pathname}`.slice(0, 500);
  } catch {
    return '';
  }
}

function logEvent(event, fields = {}) {
  const payload = { event, at: new Date().toISOString(), ...redact(fields) };
  const line = JSON.stringify(payload);
  if (event.endsWith('_failed') || event.endsWith('_error')) console.error(line);
  else console.log(line);
}

module.exports = { logEvent, redact, safeError, sanitizeEndpoint };
