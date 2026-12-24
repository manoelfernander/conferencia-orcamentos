/* Testa /api/ler com um Gemini e um Redis de mentira. Não usa a chave nem gasta cota: npm test */
import http from 'node:http';
import assert from 'node:assert/strict';

let modo = 'ok', pedidos = [], banco = new Map(), redisFora = false;
const leitura = { documento: {}, itens: [], promocoes: [], correcoes: [], condicoes: [] };
const certo = t => ({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text: 'pensando', thought: true }, { text: t ?? JSON.stringify(leitura) }] } }] });
const falso = http.createServer(async (q, r) => {
  let b = ''; for await (const p of q) b += p; b = JSON.parse(b);
  const sai = (s, j) => { r.writeHead(s, { 'content-type': 'application/json' }); r.end(JSON.stringify(j)); };
  if (q.url === '/pipeline') { if (redisFora) return sai(500, {}); return sai(200, b.map(([c, k, n]) => { const s = { INCRBY: 1, DECRBY: -1 }[c]; if (s) banco.set(k, (banco.get(k) || 0) + s * n); return { result: s ? banco.get(k) : 1 }; })); }
  pedidos.push({ url: q.url, chave: q.headers['x-goog-api-key'], b });
  const erro = (code, status, message, details = []) => sai(code, { error: { code, status, message, details } });
  if (modo === 'esquema' && b.generationConfig.responseFormat) return erro(400, 'INVALID_ARGUMENT', 'Unknown name "responseFormat"');
  if (modo === 'raciocinio' && b.generationConfig.thinkingConfig) return erro(400, 'INVALID_ARGUMENT', 'Thinking level is not supported');
  if (modo === 'chave') return erro(400, 'INVALID_ARGUMENT', 'API key not valid.', [{ reason: 'API_KEY_INVALID' }]);
  if (modo === 'minuto') return erro(429, 'RESOURCE_EXHAUSTED', 'quota', [{ violations: [{ quotaId: 'GenerateRequestsPerMinutePerProject' }] }, { retryDelay: '7.2s' }]);
  if (modo === 'dia') return erro(429, 'RESOURCE_EXHAUSTED', 'quota', [{ violations: [{ quotaId: 'GenerateRequestsPerDayPerProject' }] }]);
  if (modo === 'cinco') return erro(503, 'UNAVAILABLE', 'overloaded');
  if (modo === 'modelo') return erro(404, 'NOT_FOUND', 'model');
  if (modo === 'cortado') return sai(200, { candidates: [{ finishReason: 'MAX_TOKENS', content: { parts: [{ text: '{"itens":[' }] } }] });
  sai(200, certo(modo === 'lixo' ? 'olá' : undefined));
}).listen(0, '127.0.0.1');
await new Promise(r => falso.on('listening', r));
const base = `http://127.0.0.1:${falso.address().port}`;
Object.assign(process.env, { GEMINI_API_KEY: 'chave-de-teste', GEMINI_URL: base, LIMITE_PAGINAS_DIA: '1000', LIMITE_PAGINAS_VISITANTE: '1000' });
for (const k of ['KV_REST_API_URL', 'KV_REST_API_TOKEN', 'UPSTASH_REDIS_REST_URL', 'UPSTASH_REDIS_REST_TOKEN', 'GEMINI_MODELO']) delete process.env[k];
console.error = () => {};
const { POST, GET } = await import('../api/ler.mjs');
const bom = { de: 1, ate: 1, total: 6, imagens: ['/9j/AAAA'] };
const manda = async (corpo = bom, h = {}) => { const r = await POST(new Request('https://site.test/api/ler', { method: 'POST', headers: { host: 'site.test', origin: 'https://site.test', 'x-real-ip': '1.1.1.1', ...h }, body: typeof corpo === 'string' ? corpo : JSON.stringify(corpo) })); const t = await r.text(); assert(!t.includes('chave-de-teste'), 'a chave vazou'); return [r.status, JSON.parse(t)]; };
const teste = async (nome, f) => { await f(); console.log('ok  ' + nome); };
const espera = async (m, status, code) => { modo = m; const [s, j] = await manda(); modo = 'ok'; assert.equal(s, status); assert.equal(j.code, code); return j; };

await teste('lê uma página e ignora o raciocínio da IA', async () => { const [s, j] = await manda(); assert.equal(s, 200); assert.deepEqual(j.leitura, leitura); assert.equal(pedidos[0].chave, 'chave-de-teste'); assert.match(pedidos[0].url, /^\/models\/gemini-3\.8-flash:generateContent$/); });
await teste('manda as páginas numeradas e as orientações', async () => { await manda({ de: 2, ate: 3, total: 6, imagens: ['/9j/AAAA', '/9j/BBBB', '/9j/CCCC'], orientacoes: [{ fornecedor: 'X', desc: 'sem\ncentavos' }] }); const p = pedidos.at(-1).b.contents[0].parts; assert.equal(p.length, 7); assert.equal(p[0].text, 'Página 1:'); assert.match(p[6].text, /páginas 2 a 3[^]*- X: sem centavos/); });
await teste('sem formato estruturado, tenta o modo simples', async () => { modo = 'esquema'; const [s] = await manda(); modo = 'ok'; assert.equal(s, 200); assert.equal(pedidos.at(-1).b.generationConfig.responseMimeType, 'application/json'); });
await teste('usa raciocínio baixo e aceita o modelo reserva', async () => { await manda(); assert.equal(pedidos.at(-1).b.generationConfig.thinkingConfig.thinkingLevel, 'low'); const [, j] = await manda({ ...bom, reserva: true }); assert.equal(j.modelo, 'gemini-3.5-flash-lite'); assert.match(pedidos.at(-1).url, /flash-lite/); });
await teste('raciocínio recusado: tira só ele', async () => { modo = 'raciocinio'; const [s] = await manda(); modo = 'ok'; assert.equal(s, 200); const g = pedidos.at(-1).b.generationConfig; assert(g.responseFormat && !g.thinkingConfig); });
await teste('chave recusada', () => espera('chave', 500, 'configuracao'));
await teste('modelo inexistente', () => espera('modelo', 500, 'modelo'));
await teste('limite por minuto diz quanto esperar', async () => assert.equal((await espera('minuto', 503, 'ocupado')).espera, 9));
await teste('cota diária do Google', () => espera('dia', 429, 'limite_google'));
await teste('Google instável', () => espera('cinco', 503, 'ocupado'));
await teste('resposta cortada', () => espera('cortado', 502, 'resposta_invalida'));
await teste('resposta fora do formato', () => espera('lixo', 502, 'resposta_invalida'));
await teste('recusa pedido de outro site, sem gastar', async () => { const n = pedidos.length; for (const o of ['https://outro.test', 'null', '']) assert.equal((await manda(bom, { origin: o }))[0], 403); assert.equal(pedidos.length, n); });
await teste('recusa pedido inválido, sem gastar', async () => { const n = pedidos.length; for (const c of ['{', {}, { ...bom, imagens: ['texto'] }, { ...bom, de: 7, ate: 7 }, { ...bom, ate: 2 }, { ...bom, total: 11 }, { ...bom, imagens: ['/9j/AAAA', '/9j/AAAA'] }]) assert.equal((await manda(c))[0], 400); assert.equal((await manda('x'.repeat(4_400_000)))[0], 413); assert.equal(pedidos.length, n); });
await teste('limite por visitante e limite do dia (memória)', async () => {
  process.env.LIMITE_PAGINAS_VISITANTE = '2'; const v = async ip => (await manda(bom, { 'x-real-ip': ip }))[0];
  assert.deepEqual([await v('a'), await v('a'), await v('a'), await v('b')], [200, 200, 429, 200]); });
await teste('limite com Redis', async () => {
  Object.assign(process.env, { KV_REST_API_URL: base, KV_REST_API_TOKEN: 't', LIMITE_PAGINAS_DIA: '3' }); const v = async ip => (await manda(bom, { 'x-real-ip': ip }))[0];
  assert.deepEqual([await v('a'), await v('a'), await v('a'), await v('a'), await v('b'), await v('c')], [200, 200, 429, 429, 200, 429]); assert(![...banco.keys()].some(k => /:a$|:b$/.test(k))); });
await teste('tentativa recusada pelo Google devolve a página', async () => { banco.clear(); for (let i = 0; i < 5; i++) await espera('cinco', 503, 'ocupado'); assert(banco.size === 2 && [...banco.values()].every(v => v === 0)); });
await teste('Redis fora do ar não libera uso', async () => { redisFora = true; const n = pedidos.length; assert.equal((await manda())[1].code, 'contador'); assert.equal(pedidos.length, n); });
await teste('página de verificação não mostra a chave', async () => { const t = await GET().text(); assert(!t.includes('chave-de-teste')); assert.match(t, /"chave_configurada":true/); });
await teste('sem chave configurada', async () => { delete process.env.GEMINI_API_KEY; assert.equal((await manda())[1].code, 'configuracao'); });
falso.close();
