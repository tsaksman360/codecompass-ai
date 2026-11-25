const crypto = require('crypto');

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
  'Content-Security-Policy': "default-src 'self'; base-uri 'self'; object-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self'"
};

function requestId(req) {
  if (!req.requestId) req.requestId = crypto.randomUUID();
  return req.requestId;
}

function responseHeaders(res, headers = {}) {
  const merged = { ...SECURITY_HEADERS, 'X-Request-Id': res.requestId || undefined, 'Cache-Control': 'no-cache', ...headers };
  return Object.fromEntries(Object.entries(merged).filter(([, value]) => value !== undefined));
}

function send(res, code, type, body, headers = {}) {
  res.writeHead(code, { 'Content-Type': type, ...responseHeaders(res, headers) });
  res.end(body);
}
function json(res, code, payload, headers = {}) { send(res, code, 'application/json; charset=utf-8', JSON.stringify(payload), headers); }
function redirect(res, location, headers = {}) { res.writeHead(302, responseHeaders(res, { Location: location, ...headers })); res.end(); }
function readBody(req, maxBytes = 1024 * 1024) { return new Promise((resolve, reject) => { let body=''; req.on('data', chunk => { body += chunk; if (Buffer.byteLength(body) > maxBytes) { reject(Object.assign(new Error('Request body too large.'), { statusCode: 413, code:'REQUEST_BODY_TOO_LARGE' })); req.destroy(); } }); req.on('end', () => resolve(body)); req.on('error', reject); }); }
async function readJson(req, maxBytes) { const raw = await readBody(req, maxBytes); if (!raw) return {}; try { return JSON.parse(raw); } catch { throw Object.assign(new Error('Request body must be valid JSON.'), { statusCode: 400, code:'INVALID_JSON' }); } }
function safePath(requestUrl) { const value = decodeURIComponent((requestUrl || '/').split('?')[0]); return value.includes('\0') ? null : value; }

module.exports = { SECURITY_HEADERS, requestId, send, json, redirect, readBody, readJson, safePath };
