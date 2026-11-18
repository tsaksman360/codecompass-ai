const http = require('http');
const fs = require('fs');
const path = require('path');
const PORT = Number(process.env.PORT || 3000);
const ROOT = __dirname;
const MIME = { '.html':'text/html; charset=utf-8', '.css':'text/css; charset=utf-8', '.js':'text/javascript; charset=utf-8', '.json':'application/json; charset=utf-8', '.png':'image/png', '.jpg':'image/jpeg', '.svg':'image/svg+xml' };
function send(res, code, type, body) { res.writeHead(code, {'Content-Type': type, 'Cache-Control':'no-cache'}); res.end(body); }
const server = http.createServer((req, res) => {
  if (req.url === '/api/ai/status') {
    const configured = Boolean(process.env.AI_PROVIDER && process.env.AI_PROVIDER !== 'none' && process.env.AI_API_KEY);
    return send(res, 200, 'application/json; charset=utf-8', JSON.stringify({ configured, provider: configured ? process.env.AI_PROVIDER : null, message: configured ? 'Provider configured on the server.' : 'No AI provider is configured yet. Add server-side credentials to enable live mentor responses.' }));
  }
  if (req.url === '/manus-routes.json') {
    return send(res, 200, 'application/json; charset=utf-8', fs.readFileSync(path.join(ROOT, 'public', 'manus-routes.json')));
  }
  let requestPath = decodeURIComponent((req.url || '/').split('?')[0]);
  if (requestPath === '/') requestPath = '/index.html';
  const filePath = path.join(ROOT, requestPath);
  if (!filePath.startsWith(ROOT) || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) return send(res, 404, 'text/plain; charset=utf-8', 'Not found');
  const ext = path.extname(filePath).toLowerCase();
  send(res, 200, MIME[ext] || 'application/octet-stream', fs.readFileSync(filePath));
});
server.listen(PORT, '0.0.0.0', () => console.log(`CodeCompass AI listening on ${PORT}`));
