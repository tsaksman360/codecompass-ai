const crypto = require('crypto');
const { query, execute } = require('./db');
const { required, publicOriginFromRequest, normalizeOrigin, isSecureRequest, cookieName } = require('./config');

class AuthError extends Error { constructor(message = 'Authentication required') { super(message); this.name = 'AuthError'; this.statusCode = 401; } }
function base64url(value) { return Buffer.from(value).toString('base64').replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_'); }
function decodeBase64url(value) { return Buffer.from(value.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8'); }
function sessionSecret() { return process.env.MANUS_JWT_SECRET || process.env.APP_SESSION_SECRET || ''; }
function signJwt(payload) {
  const secret = sessionSecret();
  if (!secret) throw new Error('MANUS_JWT_SECRET or APP_SESSION_SECRET is required for sessions.');
  const header = base64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const body = base64url(JSON.stringify(payload));
  const signature = base64url(crypto.createHmac('sha256', secret).update(`${header}.${body}`).digest());
  return `${header}.${body}.${signature}`;
}
function verifyJwt(token) {
  const [header, body, signature] = String(token || '').split('.');
  if (!header || !body || !signature || header.length > 2048 || body.length > 16384) throw new AuthError('Invalid session.');
  if (!sessionSecret()) throw new AuthError('Invalid session.');
  const expected = base64url(crypto.createHmac('sha256', sessionSecret()).update(`${header}.${body}`).digest());
  const left = Buffer.from(signature); const right = Buffer.from(expected);
  if (left.length !== right.length || !crypto.timingSafeEqual(left, right)) throw new AuthError('Invalid session.');
  let headerPayload; let payload;
  try { headerPayload = JSON.parse(decodeBase64url(header)); payload = JSON.parse(decodeBase64url(body)); } catch { throw new AuthError('Invalid session.'); }
  if (headerPayload?.alg !== 'HS256' || headerPayload?.typ !== 'JWT' || !payload || typeof payload !== 'object' || Array.isArray(payload)) throw new AuthError('Invalid session.');
  if (!payload.exp || Number(payload.exp) <= Math.floor(Date.now() / 1000)) throw new AuthError('Session expired.');
  if (process.env.MANUS_PROJECT_ID && payload.appId && payload.appId !== process.env.MANUS_PROJECT_ID) throw new AuthError('Session belongs to another application.');
  return payload;
}
function parseCookies(req) {
  const header = req.headers.cookie || '';
  const cookies = {};
  for (const part of String(header).split(';')) {
    const separator = part.indexOf('=');
    if (separator <= 0) continue;
    const rawKey = part.slice(0, separator).trim();
    const rawValue = part.slice(separator + 1).trim();
    try {
      const key = decodeURIComponent(rawKey); const value = decodeURIComponent(rawValue);
      if (key) cookies[key] = value;
    } catch { /* Ignore malformed cookies and allow anonymous auth to continue safely. */ }
  }
  return cookies;
}
function cookieHeader(name, value, options = {}) {
  const parts = [`${name}=${encodeURIComponent(value)}`];
  if (options.maxAge !== undefined) parts.push(`Max-Age=${options.maxAge}`);
  parts.push(`Path=${options.path || '/'}`);
  if (options.httpOnly !== false) parts.push('HttpOnly');
  if (options.secure) parts.push('Secure');
  if (options.sameSite) parts.push(`SameSite=${options.sameSite}`);
  if (options.partitioned) parts.push('Partitioned');
  return parts.join('; ');
}
function appendCookie(res, cookie) { const existing = res.getHeader('Set-Cookie'); res.setHeader('Set-Cookie', existing ? [].concat(existing, cookie) : [cookie]); }
function clearCookie(req, res, name) { const secure = isSecureRequest(req, publicOriginFromRequest(req)); appendCookie(res, cookieHeader(name, '', { maxAge: 0, secure, sameSite: name === cookieName() && secure ? 'None' : 'Lax' })); }
function randomNonce() { return crypto.randomBytes(32).toString('base64url'); }
function safeEqual(a, b) { const left = Buffer.from(String(a)); const right = Buffer.from(String(b)); return left.length === right.length && crypto.timingSafeEqual(left, right); }

async function upsertUser(identity) {
  const subject = String(identity.openId || identity.sub || identity.providerSubject || '');
  if (!subject) throw new Error('OAuth identity did not include a subject.');
  const provider = identity.provider || 'manus-oauth';
  const displayName = String(identity.name || identity.email || 'CodeCompass learner').slice(0, 160);
  await execute(`INSERT INTO users (auth_provider, provider_subject, email, display_name, avatar_url, last_seen_at) VALUES (?, ?, ?, ?, ?, CURRENT_TIMESTAMP(3)) ON DUPLICATE KEY UPDATE email=VALUES(email), display_name=VALUES(display_name), avatar_url=VALUES(avatar_url), last_seen_at=CURRENT_TIMESTAMP(3)`, [provider, subject, identity.email || null, displayName, identity.avatarUrl || null]);
  const [rows] = await query('SELECT id, auth_provider, provider_subject, email, display_name, avatar_url, created_at, updated_at, last_seen_at FROM users WHERE auth_provider = ? AND provider_subject = ? LIMIT 1', [provider, subject]);
  if (!rows[0]) throw new Error('Could not load the authenticated user.');
  const user = rows[0];
  await execute('INSERT INTO learner_profiles (user_id) VALUES (?) ON DUPLICATE KEY UPDATE user_id=user_id', [user.id]);
  return user;
}

async function getAuthenticatedUser(req) {
  const token = parseCookies(req)[cookieName()];
  if (!token) return null;
  let payload;
  try { payload = verifyJwt(token); } catch { return null; }
  if (payload.jti) {
    const [rows] = await query(`SELECT u.id, u.auth_provider, u.provider_subject, u.email, u.display_name, u.avatar_url, u.created_at, u.updated_at, u.last_seen_at FROM app_sessions s JOIN users u ON u.id=s.user_id WHERE s.session_jti=? AND s.revoked_at IS NULL AND s.expires_at > CURRENT_TIMESTAMP(3) LIMIT 1`, [payload.jti]);
    return rows[0] || null;
  }
  const subject = payload.openId || payload.sub || payload.userId;
  if (!subject) return null;
  const [rows] = await query('SELECT id, auth_provider, provider_subject, email, display_name, avatar_url, created_at, updated_at, last_seen_at FROM users WHERE provider_subject=? LIMIT 1', [String(subject)]);
  return rows[0] || null;
}
async function requireUser(req) { const user = await getAuthenticatedUser(req); if (!user) throw new AuthError(); return user; }

async function beginOAuth(req, res, originInput) {
  const requestOrigin = normalizeOrigin(publicOriginFromRequest(req));
  const origin = normalizeOrigin(originInput || requestOrigin);
  const configuredOrigin = process.env.APP_ORIGIN ? normalizeOrigin(process.env.APP_ORIGIN) : requestOrigin;
  if (origin !== requestOrigin && origin !== configuredOrigin) throw new AuthError('OAuth origin is not allowed.');
  const redirectUri = `${origin}/api/auth/callback`;
  const nonce = randomNonce();
  const state = base64url(JSON.stringify({ redirectUri, nonce }));
  appendCookie(res, cookieHeader('cc_oauth_state', state, { maxAge: 600, secure: isSecureRequest(req, origin), sameSite: 'Lax' }));
  const portal = required('MANUS_OAUTH_PORTAL_URL').replace(/\/$/, '');
  const params = new URLSearchParams({ appId: required('MANUS_PROJECT_ID'), redirectUri, state, responseType: 'code' });
  return `${portal}/app-auth?${params}`;
}
async function exchangeCode(code, redirectUri) {
  const api = required('MANUS_OAUTH_API_URL').replace(/\/$/, '');
  const response = await fetch(`${api}/webdev.v1.WebDevAuthPublicService/ExchangeToken`, { method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({ clientId:required('MANUS_PROJECT_ID'), grantType:'authorization_code', code, redirectUri }) });
  const data = await response.json();
  if (!response.ok || !data.accessToken) throw new Error(data.error?.message || 'OAuth code exchange failed.');
  const identityResponse = await fetch(`${api}/webdev.v1.WebDevAuthPublicService/GetUserInfo`, { method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({ accessToken:data.accessToken }) });
  const identity = await identityResponse.json();
  if (!identityResponse.ok || !identity.openId) throw new Error(identity.error?.message || 'OAuth identity lookup failed.');
  return { openId: identity.openId, name: identity.name, email: identity.email, platforms: identity.platforms };
}
async function finishOAuth(req, res, code, stateValue) {
  const stateCookie = parseCookies(req).cc_oauth_state;
  if (!stateCookie || !stateValue || !code || !safeEqual(stateCookie, stateValue)) throw new AuthError('OAuth state validation failed.');
  let state; let redirect;
  try { state = JSON.parse(decodeBase64url(stateValue)); redirect = new URL(state.redirectUri); } catch { throw new AuthError('Invalid OAuth state.'); }
  const origin = normalizeOrigin(redirect.origin);
  const requestOrigin = normalizeOrigin(publicOriginFromRequest(req));
  const configuredOrigin = process.env.APP_ORIGIN ? normalizeOrigin(process.env.APP_ORIGIN) : requestOrigin;
  if (!state.nonce || !state.redirectUri || redirect.pathname !== '/api/auth/callback' || redirect.search || redirect.hash || (origin !== requestOrigin && origin !== configuredOrigin)) throw new AuthError('Invalid OAuth state.');
  const identity = await exchangeCode(code, state.redirectUri);
  const user = await upsertUser({ ...identity, provider: 'manus-oauth' });
  const jti = crypto.randomUUID();
  const expiresIn = 60 * 60 * 24 * 7;
  await execute('INSERT INTO app_sessions (user_id, session_jti, expires_at, user_agent, ip_hash) VALUES (?, ?, DATE_ADD(CURRENT_TIMESTAMP(3), INTERVAL 7 DAY), ?, ?)', [user.id, jti, String(req.headers['user-agent'] || '').slice(0, 500) || null, crypto.createHash('sha256').update(String(req.socket.remoteAddress || '')).digest('hex')]);
  const token = signJwt({ iss:'codecompass', appId:process.env.MANUS_PROJECT_ID, sub:String(user.id), userId:user.id, openId:identity.openId, jti, iat:Math.floor(Date.now()/1000), exp:Math.floor(Date.now()/1000)+expiresIn });
  const secure = isSecureRequest(req, origin);
  appendCookie(res, cookieHeader(cookieName(), token, { maxAge: expiresIn, secure, sameSite: secure ? 'None' : 'Lax', partitioned: secure }));
  clearCookie(req, res, 'cc_oauth_state');
  return origin;
}
async function logout(req, res) {
  const token = parseCookies(req)[cookieName()];
  if (token) { try { const payload = verifyJwt(token); if (payload.jti) await execute('UPDATE app_sessions SET revoked_at=CURRENT_TIMESTAMP(3) WHERE session_jti=? AND revoked_at IS NULL', [payload.jti]); } catch {} }
  clearCookie(req, res, cookieName());
}

module.exports = { AuthError, cookieHeader, appendCookie, clearCookie, parseCookies, signJwt, verifyJwt, getAuthenticatedUser, requireUser, beginOAuth, finishOAuth, logout, upsertUser };
