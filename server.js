const http = require('http');
const fs = require('fs');
const path = require('path');

function loadDotEnv() {
  const envPath = path.join(__dirname, '.env');
  if (!fs.existsSync(envPath)) return;
  for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (match && !process.env[match[1]]) process.env[match[1]] = match[2].replace(/^['"]|['"]$/g, '');
  }
}
loadDotEnv();

const PORT = Number(process.env.PORT || 3000);
const ROOT = __dirname;
const MIME = { '.html':'text/html; charset=utf-8', '.css':'text/css; charset=utf-8', '.js':'text/javascript; charset=utf-8', '.json':'application/json; charset=utf-8', '.png':'image/png', '.jpg':'image/jpeg', '.svg':'image/svg+xml' };
function send(res, code, type, body) { res.writeHead(code, {'Content-Type': type, 'Cache-Control':'no-cache'}); res.end(body); }
function providerStatus() {
  const configured = Boolean(process.env.AI_PROVIDER && process.env.AI_PROVIDER !== 'none' && process.env.AI_API_KEY && process.env.AI_BASE_URL && process.env.AI_MODEL);
  return { configured, provider: configured ? process.env.AI_PROVIDER : null, message: configured ? 'Provider configured on the server.' : 'No AI provider is configured yet. Add server-side credentials to enable live mentor responses.' };
}
function readBody(req) { return new Promise((resolve, reject) => { let body=''; req.on('data', chunk => { body += chunk; if (body.length > 1024 * 1024) req.destroy(); }); req.on('end', () => resolve(body)); req.on('error', reject); }); }
async function handleMentor(req, res) {
  const status = providerStatus();
  if (!status.configured) return send(res, 503, 'application/json; charset=utf-8', JSON.stringify(status));
  try {
    const input = JSON.parse(await readBody(req));
    const prompt = `You are CodeCompass, a patient adaptive programming mentor. Guide rather than immediately solving. Learner level: ${input.level || 'Intermediate'}. Language: ${input.language || 'JavaScript'}. Code:\n${input.code || '(no code submitted)'}\nQuestion:\n${input.question || '(no question submitted)'}`;
    const upstream = await fetch(`${process.env.AI_BASE_URL.replace(/\/$/, '')}/chat/completions`, { method:'POST', headers:{'Content-Type':'application/json','Authorization':`Bearer ${process.env.AI_API_KEY}`}, body:JSON.stringify({ model:process.env.AI_MODEL, temperature:0.3, messages:[{role:'system',content:'You are a precise, encouraging programming tutor. Give one useful next step before a full solution.'},{role:'user',content:prompt}] }) });
    const data = await upstream.json();
    if (!upstream.ok) return send(res, 502, 'application/json; charset=utf-8', JSON.stringify({ configured:true, error:'The configured AI provider returned an error.', detail:data.error?.message || 'Upstream request failed.' }));
    const answer = data.choices?.[0]?.message?.content || 'The provider returned no mentor response.';
    return send(res, 200, 'application/json; charset=utf-8', JSON.stringify({ configured:true, provider:status.provider, answer }));
  } catch (error) { return send(res, 400, 'application/json; charset=utf-8', JSON.stringify({ configured:true, error:'Could not process the mentor request.', detail:error.message })); }
}

const server = http.createServer(async (req, res) => {
  if (req.url === '/api/ai/status') return send(res, 200, 'application/json; charset=utf-8', JSON.stringify(providerStatus()));
  if (req.url === '/api/ai/mentor' && req.method === 'POST') return handleMentor(req, res);
  if (req.url === '/manus-routes.json') return send(res, 200, 'application/json; charset=utf-8', fs.readFileSync(path.join(ROOT, 'public', 'manus-routes.json')));
  let requestPath = decodeURIComponent((req.url || '/').split('?')[0]);
  if (requestPath === '/') requestPath = '/index.html';
  const filePath = path.join(ROOT, requestPath);
  if (!filePath.startsWith(ROOT) || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) return send(res, 404, 'text/plain; charset=utf-8', 'Not found');
  const ext = path.extname(filePath).toLowerCase();
  send(res, 200, MIME[ext] || 'application/octet-stream', fs.readFileSync(filePath));
});
server.listen(PORT, '0.0.0.0', () => console.log(`CodeCompass AI listening on ${PORT}`));
