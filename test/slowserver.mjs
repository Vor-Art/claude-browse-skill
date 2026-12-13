// tiny local server for the selftest: "/?ms=N" answers "ok" after N ms; other paths serve this folder's files; prints its port
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
const dir = path.dirname(new URL(import.meta.url).pathname);
const s = http.createServer((q, r) => {
  const u = new URL(q.url, 'http://x');
  if (u.pathname === '/') {
    const ms = +u.searchParams.get('ms') || 0;
    setTimeout(() => { r.writeHead(200, { 'access-control-allow-origin': '*', 'content-type': 'text/plain' }); r.end('ok'); }, ms);
    return;
  }
  const f = path.join(dir, path.basename(u.pathname));
  if (!fs.existsSync(f)) { r.writeHead(404); r.end('not found'); return; }
  r.writeHead(200, { 'content-type': f.endsWith('.html') ? 'text/html; charset=utf-8' : 'text/plain' }); r.end(fs.readFileSync(f));
}).listen(0, '127.0.0.1', () => console.log(s.address().port));
setTimeout(() => process.exit(0), 120000).unref();
