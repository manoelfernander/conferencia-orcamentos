/* Roda o site no computador, com as mesmas regras de segurança da Vercel: npm run local */
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { GET, POST } from './api/ler.mjs';

const RAIZ = path.join(path.dirname(fileURLToPath(import.meta.url)), 'public'), PORTA = Number(process.env.PORT) || 3000;
const TIPO = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };
const extras = Object.fromEntries(JSON.parse(await readFile(new URL('./vercel.json', import.meta.url))).headers[0].headers.map(h => [h.key, h.value]));

http.createServer(async (q, r) => {
  const url = new URL(q.url, `http://${q.headers.host}`);
  if (url.pathname === '/api/ler') {
    const partes = []; for await (const p of q) partes.push(p);
    const res = q.method === 'POST' ? await POST(new Request(url, { method: 'POST', headers: q.headers, body: Buffer.concat(partes) })) : GET();
    r.writeHead(res.status, { ...extras, ...Object.fromEntries(res.headers) }); return r.end(await res.text());
  }
  const arq = path.join(RAIZ, decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname));
  try { if (!arq.startsWith(RAIZ + path.sep)) throw 0; const b = await readFile(arq); r.writeHead(200, { ...extras, 'content-type': TIPO[path.extname(arq)] || 'application/octet-stream' }); r.end(b); }
  catch { r.writeHead(404); r.end('Não encontrado'); }
}).listen(PORTA, '127.0.0.1', () => console.log(`Abra http://localhost:${PORTA}`));
