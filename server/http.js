function send(res, code, type, body, headers = {}) { res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-cache', ...headers }); res.end(body); }
function json(res, code, payload, headers = {}) { send(res, code, 'application/json; charset=utf-8', JSON.stringify(payload), headers); }
function redirect(res, location, headers = {}) { res.writeHead(302, { Location: location, ...headers }); res.end(); }
function readBody(req, maxBytes = 1024 * 1024) { return new Promise((resolve, reject) => { let body=''; req.on('data', chunk => { body += chunk; if (Buffer.byteLength(body) > maxBytes) { reject(Object.assign(new Error('Request body too large.'), { statusCode: 413 })); req.destroy(); } }); req.on('end', () => resolve(body)); req.on('error', reject); }); }
async function readJson(req, maxBytes) { const raw = await readBody(req, maxBytes); if (!raw) return {}; try { return JSON.parse(raw); } catch { throw Object.assign(new Error('Request body must be valid JSON.'), { statusCode: 400 }); } }
function safePath(requestUrl) { const value = decodeURIComponent((requestUrl || '/').split('?')[0]); return value.includes('\0') ? null : value; }
module.exports = { send, json, redirect, readBody, readJson, safePath };
