/* node pruebas/servidor.js → http://localhost:8123 · la web entera con una base de datos local, sin tocar la de verdad */
'use strict';
const http = require('http'), fs = require('fs'), path = require('path'); const { base } = require('./base.js');
const R = path.join(__dirname, '..'), T = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.svg': 'image/svg+xml' };
base().then(async ({ llama }) => {
  const f = path.join(__dirname, 'lista80.json');
  if (fs.existsSync(f)) await llama('familia', 'bingo_lista_guardar', { p_id: null, ...JSON.parse(fs.readFileSync(f, 'utf8')) });
  http.createServer((q, s) => {
    const u = new URL(q.url, 'http://x').pathname;
    if (u.startsWith('/rpc/')) { let b = ''; q.on('data', d => b += d).on('end', async () => { let r; try { if (!/^bingo_[a-z_]+$/.test(u.slice(5))) throw new Error('no'); r = { data: await llama(q.headers['x-quien'], u.slice(5), JSON.parse(b || '{}')) }; } catch (e) { r = { error: { message: e.message } }; } s.setHeader('content-type', 'application/json'); s.end(JSON.stringify(r)); }); return; }
    const p = path.join(R, u === '/' ? 'index.html' : path.normalize(u)); if (!p.startsWith(R) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) { s.statusCode = 404; return s.end(); }
    s.setHeader('content-type', (T[path.extname(p)] || 'text/plain') + '; charset=utf-8'); s.setHeader('cache-control', 'no-store'); s.end(fs.readFileSync(p));
  }).listen(8123, () => console.log('http://localhost:8123'));
});
