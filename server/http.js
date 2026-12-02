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
function readBody(req, maxBytes = 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let body = '';
    let tooLarge = false;
    let settled = false;
    const rejectOnce = error => { if (!settled) { settled = true; reject(error); } };
    req.on('data', chunk => {
      if (tooLarge) return;
      const nextSize = Buffer.byteLength(body) + Buffer.byteLength(chunk);
      if (nextSize > maxBytes) { tooLarge = true; return; }
      body += chunk;
    });
    req.on('end', () => {
      if (tooLarge) return rejectOnce(Object.assign(new Error('Request body too large.'), { statusCode: 413, code: 'REQUEST_BODY_TOO_LARGE' }));
      if (!settled) { settled = true; resolve(body); }
    });
    req.on('error', rejectOnce);
  });
}
async function readJson(req, maxBytes) {
  const raw = await readBody(req, maxBytes);
  if (!raw) return {};
  let parsed;
  try { parsed = JSON.parse(raw); } catch { throw Object.assign(new Error('Request body must be valid JSON.'), { statusCode: 400, code: 'INVALID_JSON' }); }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw Object.assign(new Error('Request body must be a JSON object.'), { statusCode: 400, code: 'INVALID_JSON_BODY' });
  return parsed;
}
function safePath(requestUrl) {
  let value;
  try { value = decodeURIComponent((requestUrl || '/').split('?')[0]); }
  catch { throw Object.assign(new Error('Malformed request URL.'), { statusCode: 400, code: 'MALFORMED_URL' }); }
  return value.includes('\0') ? null : value;
}

module.exports = { SECURITY_HEADERS, requestId, send, json, redirect, readBody, readJson, safePath };
