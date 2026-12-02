const path = require('path');

function loadDotEnv() {
  const envPath = path.join(__dirname, '..', '.env');
  const fs = require('fs');
  if (!fs.existsSync(envPath)) return;
  for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (match && !process.env[match[1]]) process.env[match[1]] = match[2].replace(/^['"]|['"]$/g, '');
  }
}
loadDotEnv();

function required(name) { const value = process.env[name]; if (!value) throw new Error(`${name} is not configured.`); return value; }
function configured(name) { return Boolean(process.env[name]); }
function publicOriginFromRequest(req) {
  if (String(process.env.EXTERNAL_DEPLOYMENT || '').toLowerCase() === 'true' && !process.env.APP_ORIGIN) {
    const error = new Error('APP_ORIGIN is required for external deployments.');
    error.statusCode = 503;
    error.code = 'APP_ORIGIN_REQUIRED';
    throw error;
  }
  if (process.env.APP_ORIGIN) return normalizeOrigin(process.env.APP_ORIGIN);
  const forwardedProto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim();
  const forwardedHost = String(req.headers['x-forwarded-host'] || '').split(',')[0].trim();
  if (forwardedProto && forwardedHost) return `${forwardedProto}://${forwardedHost}`;
  const host = req.headers.host || `localhost:${process.env.PORT || 3000}`;
  return `${forwardedProto || 'http'}://${host}`;
}
function normalizeOrigin(value) {
  const url = new URL(value);
  if (!['http:', 'https:'].includes(url.protocol) || url.pathname !== '/' || url.search || url.hash || url.username || url.password) throw new Error('Invalid application origin.');
  return url.origin;
}
function isSecureRequest(req, origin) { return new URL(origin).protocol === 'https:'; }
function cookieName() { return 'webdev_app_session'; }

module.exports = { loadDotEnv, required, configured, publicOriginFromRequest, normalizeOrigin, isSecureRequest, cookieName };
