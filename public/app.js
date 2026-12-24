{
const $ = id => document.getElementById(id);
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const { reais, numero } = Motor;
const dia = d => d ? d.toLocaleDateString('pt-BR', { timeZone: 'UTC' }) : '';
const pl = (n, um, varios) => `${n} ${n === 1 ? um : varios}`;
const MAX = { arquivos: 3, bytes: 4 * 1024 * 1024, paginas: 10 };
const ORDEM = ['Bloqueado', 'Conferir', 'Alerta', 'Liberado', 'Sem preço'];
const NOME = { Bloqueado: 'Bloqueados', Conferir: 'Para conferir', Alerta: 'Com alerta', Liberado: 'Liberados', 'Sem preço': 'Sem preço' };
const PERTINENTE = /impost|\bIPI\b|ICMS|frete|entrega|prazo|pagamento|sinal|desconto|acréscim|somar|reajuste|altera|pedido mínimo|taxa|validade|tecido do cliente/i;
const COR = { Bloqueado: 'verm', Conferir: 'lar', Alerta: 'ama', Liberado: 'ver', 'Sem preço': 'cin' };
const DEC = { aprovar: 'Aprovado', corrigir: 'Corrigido', nao: 'Não usar' };
let docs = [], filtro = 'pendentes', atual = null, passo = 0, registro = null;

// ---------- memória só deste navegador ----------
const guarda = { ler(k) { try { return JSON.parse(localStorage.getItem('conf:' + k)); } catch { return null; } }, por(k, v) { try { localStorage.setItem('conf:' + k, JSON.stringify(v)); } catch { /* sem espaço ou bloqueado */ } } };
const salvar = d => guarda.por('dec:' + d.sha, Object.fromEntries(d.linhas.filter(l => l.dec).map(l => [l.id, l.dec])));

// ---------- navegação ----------
function ir(n) {
  passo = n;
  ['t-enviar', 't-conferir', 't-revisar', 't-exportar'].forEach((id, i) => { $(id).hidden = i !== n; });
  [...$('passos').children].forEach((li, i) => { li.classList.toggle('on', i === n); i === n ? li.setAttribute('aria-current', 'step') : li.removeAttribute('aria-current'); });
  if (n === 1) desenharConferir(); if (n === 2) desenharRevisar(); if (n === 3) desenharExportar();
  scrollTo(0, 0);
}
function perguntar({ titulo, corpo, sim, nao = 'Cancelar' }) {
  const j = $('janela'); $('jan-t').textContent = titulo; $('jan-c').innerHTML = corpo; $('jan-sim').textContent = sim; $('jan-nao').textContent = nao;
  j.returnValue = ''; j.showModal(); $('jan-nao').focus();
  return new Promise(ok => { $('jan-sim').onclick = () => j.close('sim'); $('jan-nao').onclick = () => j.close(''); j.onclose = () => ok(j.returnValue === 'sim'); });
}

// ---------- OCR ----------
let ocrPronto = null;
function ocr(tela) {
  ocrPronto ??= (async () => {
    await Planilha.carregar('lib/tesseract.min.js');
    const L = new URL('lib', location.href).href;
    const w = await Tesseract.createWorker('por', 1, { workerPath: L + '/tesseract.worker.min.js', workerBlobURL: false, corePath: L, langPath: L, gzip: false, cacheMethod: 'none' });
    await w.setParameters({ tessedit_pageseg_mode: '6' });
    return w;
  })();
  const limite = new Promise((_, no) => setTimeout(() => no(new Error('OCR demorou demais')), 90000));
  return Promise.race([ocrPronto.then(w => w.recognize(tela)).then(r => r.data.words), limite]).catch(e => { ocrPronto = null; throw e; });
}

// ---------- envio e leitura ----------
async function receber(lista) {
  $('erro-envio').textContent = '';
  const novos = [...lista], erros = [];
  for (const f of novos) {
    if (docs.length >= MAX.arquivos) { erros.push(`O limite é de ${MAX.arquivos} PDFs por vez. ${f.name} ficou de fora.`); continue; }
    if (!/\.pdf$/i.test(f.name) && f.type !== 'application/pdf') { erros.push(`${f.name} não é um PDF.`); continue; }
    if (f.size > MAX.bytes) { erros.push(`${f.name} passa de 4 MB.`); continue; }
    if (docs.some(d => d.nome === f.name && d.tamanho === f.size)) { erros.push(`${f.name} já está na lista.`); continue; }
    docs.push({ nome: f.name, tamanho: f.size, arquivo: f, estado: 'fila', texto: 'Na fila', pct: 0 });
  }
  $('erro-envio').textContent = erros.join(' ');
  desenharArquivos(); processar();
}
let ocupado = false;
async function processar() {
  if (ocupado) return; ocupado = true;
  for (let d; (d = docs.find(x => x.estado === 'fila'));) {
    try { await lerDoc(d); } catch (e) { console.error(e); d.estado = 'erro'; d.texto = mensagem(e); }
    desenharArquivos();
  }
  ocupado = false;
}
const mensagem = e => e?.code === 'limite_google' ? `${e.message} Ela volta na próxima madrugada.` : e?.code === 'limite_dia' ? `${e.message} Tente de novo amanhã.` : e?.name === 'PasswordException' ? 'O PDF está protegido por senha.' : e?.name === 'InvalidPDFException' ? 'O arquivo não abre como PDF.' : (e?.message || 'Não foi possível ler este PDF.');
async function lerDoc(d) {
  const passoA = (t, p) => { d.texto = t; d.pct = p; desenharArquivos(); };
  d.estado = 'lendo'; passoA('Abrindo o PDF', 4);
  const bytes = await d.arquivo.arrayBuffer();
  d.sha = [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map(b => b.toString(16).padStart(2, '0')).join('');
  if (docs.some(x => x !== d && x.sha === d.sha && x.estado !== 'erro')) throw new Error('Este PDF já foi enviado com outro nome.');
  await Planilha.carregar('lib/pdf.worker.min.js');
  const pdf = await pdfjsLib.getDocument({ data: bytes, isEvalSupported: false }).promise;
  if (pdf.numPages > MAX.paginas) throw new Error(`O PDF tem ${pdf.numPages} páginas. O limite é ${MAX.paginas}.`);
  d.paginas = await Motor.abrir(pdf, ocr, (n, t) => passoA(`Leitura pelo código: página ${n} de ${t}`, 5 + 30 * n / t));
  // a leitura guardada do case só entra quando a pessoa pede; nunca sozinha
  const guardada = await fetch('leitura-reserva.json').then(x => x.json()).catch(() => null);
  d.temReserva = guardada?.sha256 === d.sha;
  let leitura = d.usarReserva && d.temReserva ? guardada.leitura : d.refazer ? null : guarda.ler('lei:' + d.sha);
  d.origem = d.usarReserva && d.temReserva ? 'reserva' : leitura ? 'salva' : 'vivo'; d.refazer = d.usarReserva = false;
  if (!leitura) {
    d.parar = new AbortController(); d.prontas ||= []; d.gasto ||= 0; d.inicio = Date.now();
    const relogio = setInterval(() => { const e = $('tempo-' + docs.indexOf(d)); if (!e) return; e.textContent = duracao(tempoDe(d)); d.pct = 35 + 58 * (1 - Math.exp(-(Date.now() - d.inicio) / 45000)); e.closest('.arq').querySelector('.barra i').style.width = d.pct + '%'; }, 1000);
    try {
      leitura = await IA.ler(d.paginas, problemas.filter(p => p.usar), d.prontas, d.parar.signal, (de, ate, a) => passoA(!a ? `A IA está lendo ${de === ate ? `a página ${de}` : `as páginas ${de} a ${ate}`}` : a.troca ? `${a.motivo.replace(/\.$/, '')}. Tentando o modelo reserva` : `${a.motivo.replace(/\.$/, '')}. Tentativa ${a.vez} de 3 em ${a.s} s`, d.pct < 35 ? 35 : d.pct));
      leitura.segundos = tempoDe(d); d.prontas = null; d.gasto = 0; guarda.por('lei:' + d.sha, leitura);
    } catch (e) { d.gasto = tempoDe(d); throw e; }
    finally { clearInterval(relogio); d.inicio = 0; d.parar = null; }
  }
  passoA('Aplicando as regras', 97);
  const { linhas, avisos } = Motor.aplicar(leitura, d.paginas), dec = guarda.ler('dec:' + d.sha) || {};
  Object.assign(d, { leitura, linhas, avisos, estado: 'pronto', pct: 100, fornecedor: leitura.documento.fornecedor || d.nome.replace(/\.pdf$/i, '') });
  linhas.forEach((l, i) => { l.doc = d; l.id = [i, l.codigo, l.variacao, l.texto].join('|'); if (dec[l.id]) l.dec = dec[l.id]; });
  registro = null;
  d.texto = `${pl(linhas.length, 'linha', 'linhas')}, ${pl(linhas.filter(pendente).length, 'pendência', 'pendências')}${avisos.length ? `, ${pl(avisos.length, 'aviso', 'avisos')}` : ''}`;
}
const tempoDe = d => (d.gasto || 0) + (d.inicio ? Math.round((Date.now() - d.inicio) / 1000) : 0);
const duracao = s => s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${String(s % 60).padStart(2, '0')} s`;
const ORIGEM = { vivo: 'Lido pela IA agora', salva: 'Leitura salva neste navegador', reserva: 'Leitura guardada do case' };
const origemDe = d => ORIGEM[d.origem] + (d.origem !== 'reserva' && d.leitura.segundos ? ` em ${duracao(d.leitura.segundos)} · ${d.leitura.lido_por}` : '');
function desenharArquivos() {
  $('lista-arquivos').innerHTML = docs.map((d, i) => `<div class="arq"><div><b>${esc(d.nome)}</b><br><span class="peq ${d.estado === 'erro' ? 'erro' : 'suave'}">${esc(d.texto)}${d.estado === 'pronto' ? ' · ' + esc(origemDe(d)) : d.estado === 'erro' && d.gasto ? ` Tempo de IA: ${duracao(d.gasto)}.` : ''}</span></div>
<div>${d.parar ? `<b id="tempo-${i}" aria-live="off" style="font-variant-numeric:tabular-nums">${duracao(tempoDe(d))}</b> <button class="bt" data-parar="${i}">Parar</button>` : ''}${d.estado === 'erro' && d.temReserva ? `<button class="bt lk" data-reserva="${i}">Usar a leitura guardada</button> ` : ''}${d.estado === 'erro' || (d.estado === 'pronto' && d.origem !== 'vivo') ? `<button class="bt lk" data-refazer="${i}">${d.estado === 'erro' ? 'Tentar de novo' : 'Ler de novo com a IA'}</button> ` : ''}${d.estado === 'lendo' ? '' : `<button class="bt lk" data-tirar="${i}">Remover</button>`}</div>
${d.estado === 'lendo' ? `<div class="barra"><i style="width:${d.pct}%"></i></div>` : ''}</div>`).join('');
  $('ir-conferir').hidden = !docs.some(d => d.estado === 'pronto') || docs.some(d => d.estado === 'lendo' || d.estado === 'fila');
}

// ---------- conferência ----------
const todas = () => docs.filter(d => d.estado === 'pronto').flatMap(d => d.linhas);
const pendente = l => !l.dec && (l.situacao === 'Bloqueado' || l.situacao === 'Conferir');
const precoFinal = l => l.dec?.tipo === 'nao' ? null : l.dec?.tipo === 'corrigir' ? l.dec.preco : l.preco;
const classe = s => s.split(' ')[0];
const doFiltro = f => todas().filter(l => f === 'pendentes' ? pendente(l) : f === 'decididos' ? l.dec : l.situacao === f);
function desenharConferir() {
  const t = todas(), p = t.filter(pendente).length;
  $('tit-conferir').textContent = p ? `${pl(p, 'preço espera', 'preços esperam')} sua decisão` : 'Nenhuma pendência';
  $('sub-conferir').textContent = `${pl(t.length, 'linha lida', 'linhas lidas')} em ${pl(docs.filter(d => d.estado === 'pronto').length, 'arquivo', 'arquivos')}. Os liberados e os alertas também podem ser alterados.`;
  const av = docs.filter(d => d.estado === 'pronto').flatMap(d => d.avisos.map(a => [d, a]));
  $('avisos').innerHTML = docs.filter(d => d.origem === 'reserva').map(d => `<div class="aviso-res"><b>${esc(d.nome)}: leitura guardada.</b> Você escolheu usar a leitura feita antes para este PDF, sem chamar a IA agora. A conferência e as regras rodaram agora.</div>`).join('')
    + (av.length ? `<div class="avisos"><b>Confira no PDF: a IA pode ter pulado algo</b><ul>${av.map(([d, a]) => `<li>${docs.length > 1 ? esc(d.fornecedor) + ': ' : ''}${esc(a)}</li>`).join('')}</ul></div>` : '');
  const fs = [['pendentes', 'Pendentes'], ...ORDEM.map(s => [s, NOME[s]]), ['decididos', 'Decididos por você']];
  if (filtro === 'pendentes' && !p && !atual) filtro = 'Alerta';
  $('filtros').innerHTML = fs.map(([f, n]) => `<button data-f="${f}" aria-pressed="${f === filtro}">${COR[f] ? `<i style="background:var(--${COR[f]})"></i>` : ''}${n} <span class="num">${doFiltro(f).length}</span></button>`).join('');
  const itens = doFiltro(filtro).sort((a, b) => filtro === 'pendentes' ? ORDEM.indexOf(a.situacao) - ORDEM.indexOf(b.situacao) : 0);
  if (!atual || !t.includes(atual)) atual = itens[0] || null;
  $('itens').innerHTML = itens.map(l => `<button class="item" data-i="${t.indexOf(l)}" aria-current="${l === atual}"><b>${esc(l.produto)}</b><b class="num">${esc(mostra(l))}</b><span>${esc(l.variacao)}</span><span><span class="selo ${classe(l.situacao)}">${l.dec ? DEC[l.dec.tipo] : l.situacao}</span></span></button>`).join('') || `<p class="suave" style="padding:22px">${filtro === 'pendentes' ? 'Tudo decidido. Siga para a revisão.' : 'Nada nesta lista.'}</p>`;
  desenharFicha();
}
const mostra = l => l.dec?.tipo === 'nao' ? 'fora' : precoFinal(l) !== null ? reais(precoFinal(l)) : l.texto;
function desenharFicha() {
  const l = atual; if (!l) { $('ficha').innerHTML = '<p class="suave">Escolha um item na lista.</p>'; return; }
  l.imgs ??= l.recortes.map(([n, a]) => [n, l.doc.paginas.get(n).recorte(a).toDataURL('image/jpeg', 0.9)]);
  const val = l.dec?.tipo === 'corrigir' ? l.dec.preco : l.sugestao ?? l.preco, sem = l.situacao === 'Sem preço';
  $('ficha').innerHTML = `<span class="selo ${classe(l.situacao)}">${l.situacao}</span> ${l.dec ? `<span class="selo Liberado">${DEC[l.dec.tipo]}</span>` : ''}
<h2 style="margin-top:12px">${esc(l.produto)}</h2><p class="suave">${esc(l.codigo)} · ${esc(l.variacao)}${l.medidas && !l.variacao.includes(l.medidas) ? ' · ' + esc(l.medidas) + ' cm' : ''}</p>
<p class="preco num">${l.dec?.tipo === 'corrigir' && l.preco !== null ? `<s>${reais(l.preco)}</s>` : ''}${esc(mostra(l))}</p>
<p class="peq suave">${esc(l.doc.fornecedor)} · página ${l.pagina}${l.de ? ' · vale de ' + dia(l.de) : ''}${l.ate ? ' até ' + dia(l.ate) : ''}</p>
${l.imgs.map(([n, s]) => `<figure class="recorte" style="margin-inline:0"><img src="${s}" alt="Recorte da página ${n} do PDF com o preço marcado"><figcaption>Página ${n} do PDF</figcaption></figure>`).join('') || (sem ? '' : '<p class="peq erro" style="margin:16px 0">Sem recorte: o valor não foi localizado na página. Confira no PDF original.</p>')}
${l.motivos.length ? `<ul class="motivos">${l.motivos.map(m => `<li>${esc(m)}</li>`).join('')}</ul>` : '<p>A IA e a segunda leitura concordam, e nenhuma regra disparou.</p>'}
${l.sugestao ? `<p style="margin-top:8px"><b>Sugestão:</b> ${reais(l.sugestao)}, ${l.sugestaoAviso ? `o valor do aviso na página ${l.sugestaoAviso}. Leia o aviso antes de corrigir.` : 'com um dígito a mais ou a menos. Confirme com o fornecedor.'}</p>` : ''}
<div class="corr"><label for="novo-preco">${sem ? 'Informar preço' : 'Preço correto'}<input id="novo-preco" inputmode="decimal" autocomplete="off" value="${val !== null ? val.toLocaleString('pt-BR', { minimumFractionDigits: 2 }) : ''}"></label><button class="bt ${l.sugestao ? 'p' : ''}" data-dec="corrigir">${sem ? 'Usar este preço' : 'Corrigir'}</button></div><p class="erro peq" id="erro-preco" role="alert"></p>
<div class="linha-bt" style="margin-top:10px">${pendente(l) || l.dec ? `<button class="bt ${pendente(l) && !l.sugestao ? 'p' : ''}" data-dec="aprovar" ${sem ? 'hidden' : ''}>Aprovar como está</button>` : ''}${sem && !l.dec ? '' : '<button class="bt" data-dec="nao">Não usar</button>'}${l.dec ? '<button class="bt lk" data-dec="desfazer">Desfazer decisão</button>' : ''}</div>
<div style="border-top:1px solid var(--fio);margin-top:20px;padding-top:10px"><button class="bt lk" id="add-prob">Inserir novo problema</button></div>`;
}
async function decidir(tipo) {
  const l = atual; let dec = null;
  if (tipo === 'corrigir') {
    const v = numero($('novo-preco').value.replace(/\s/g, ''));
    if (!v || v <= 0) { $('erro-preco').textContent = 'Digite um preço como 13.890,00.'; $('novo-preco').focus(); return; }
    if (v === l.preco) { $('erro-preco').textContent = l.situacao === 'Bloqueado' || l.situacao === 'Conferir' ? 'O valor é igual ao lido no PDF. Para mantê-lo, use Aprovar como está.' : 'O valor é igual ao lido no PDF.'; return; }
    dec = { tipo, preco: v };
  } else if (tipo !== 'desfazer') dec = { tipo };
  if (dec && l.situacao === 'Bloqueado') {
    const depois = dec.tipo === 'nao' ? 'Fora da planilha' : reais(dec.tipo === 'corrigir' ? dec.preco : l.preco);
    if (!await perguntar({ titulo: 'Tem certeza?', sim: 'Sim, confirmar', nao: 'Voltar', corpo: `<p>${esc(l.produto)}, ${esc(l.variacao)}</p><div class="muda"><span>Lido no PDF<b class="num">${esc(l.preco !== null ? reais(l.preco) : l.texto)}</b></span><span>Vai para a planilha<b class="num">${esc(depois)}</b></span></div><p>${esc(l.motivos.at(-1))}</p>` })) return;
  }
  if (dec) { dec.quando = new Date().toISOString(); l.dec = dec; } else delete l.dec;
  registro = null; salvar(l.doc);
  if (filtro === 'pendentes' && dec) atual = doFiltro('pendentes').sort((a, b) => ORDEM.indexOf(a.situacao) - ORDEM.indexOf(b.situacao))[0] || l;
  desenharConferir();
}

// ---------- revisão ----------
function desenharRevisar() {
  const t = todas(), d = t.filter(l => l.dec), p = t.filter(pendente);
  $('sub-revisar').textContent = d.length ? `${pl(d.length, 'decisão registrada', 'decisões registradas')}. Veja o antes e o depois de cada uma.` : 'Você não alterou nenhum preço.';
  const av = docs.filter(d => d.estado === 'pronto').flatMap(d => d.avisos);
  $('pend').innerHTML = (av.length ? `<div class="avisos"><b>Confira no PDF antes de confirmar: a IA pode ter pulado algo</b><ul>${av.map(a => `<li>${esc(a)}</li>`).join('')}</ul></div>` : '') + (p.length ? `<div class="avisos"><b>${pl(p.length, 'linha ainda está pendente', 'linhas ainda estão pendentes')}</b> e não entra${p.length > 1 ? 'm' : ''} na planilha: ${p.slice(0, 5).map(l => esc(`${l.produto} (${l.variacao})`)).join(', ')}${p.length > 5 ? ' e outras' : ''}.</div>` : '');
  $('rol').hidden = !d.length;
  $('rol').innerHTML = `<table><thead><tr><th>Produto</th><th>Decisão</th><th class="d">Lido no PDF</th><th class="d">Na planilha</th></tr></thead><tbody>${d.map(l => `<tr><td><b>${esc(l.produto)}</b><br><span class="peq suave">${esc(l.variacao)}</span></td><td>${DEC[l.dec.tipo]}</td><td class="d num">${esc(l.preco !== null ? reais(l.preco) : l.texto)}</td><td class="d num"><b>${esc(l.dec.tipo === 'nao' ? 'fora' : reais(precoFinal(l)))}</b></td></tr>`).join('')}</tbody></table>`;
  $('nome').value ||= guarda.ler('nome') || '';
}
$('nome').oninput = () => { $('erro-nome').textContent = ''; };
$('confirmar').onclick = () => {
  const nome = $('nome').value.trim(); if (!nome) { $('erro-nome').textContent = 'Preencha seu nome para registrar quem conferiu.'; $('nome').focus(); return; }
  $('erro-nome').textContent = ''; guarda.por('nome', nome); registro = { nome, quando: new Date() }; ir(3);
};

// ---------- exportação ----------
const entra = l => !pendente(l) && l.dec?.tipo !== 'nao' && precoFinal(l) !== null;
const semPreco = l => l.situacao === 'Sem preço' && !l.dec;
function desenharExportar() {
  const t = todas(), n = t.filter(entra).length, p = t.filter(pendente).length, s = t.filter(semPreco).length, f = t.filter(l => l.dec?.tipo === 'nao').length;
  $('fim-n').textContent = n; $('fim-t').textContent = n === 1 ? 'preço pronto para a planilha' : 'preços prontos para a planilha';
  $('fim-s').textContent = [p && `${pl(p, 'pendente fica', 'pendentes ficam')} de fora`, f && `${pl(f, 'marcado', 'marcados')} como não usar`, ].filter(Boolean).join(', '); $('fim-s').textContent += ($('fim-s').textContent ? '. ' : '') + `Conferido por ${registro.nome}.`;
  $('op-sem').hidden = !s; $('op-sem-t').textContent = `Incluir também ${pl(s, 'produto sem preço', 'produtos sem preço')} (sob consulta ou não disponível)`;
  $('msg-baixar').textContent = '';
}
$('baixar').onclick = async () => {
  const t = todas(), p = t.filter(pendente), com = $('incluir-sem').checked;
  if (p.length && !await perguntar({ titulo: 'Deseja prosseguir mesmo assim?', sim: 'Baixar sem as pendentes', nao: 'Voltar e resolver', corpo: `<p>${pl(p.length, 'linha pendente vai', 'linhas pendentes vão')} ficar fora da planilha:</p><ul class="motivos" style="margin-top:10px">${p.slice(0, 6).map(l => `<li>${esc(l.produto)}, ${esc(l.variacao)}: ${esc(reais(l.preco))}</li>`).join('')}${p.length > 6 ? `<li>e mais ${p.length - 6}</li>` : ''}</ul>` })) { if (passo === 3) { filtro = 'pendentes'; atual = null; ir(1); } return; }
  const av = docs.filter(d => d.estado === 'pronto').flatMap(d => d.avisos);
  if (av.length && !await perguntar({ titulo: 'A IA pode ter pulado algo', sim: 'Já conferi, baixar', nao: 'Voltar e conferir', corpo: `<p>Confira no PDF antes de usar a planilha:</p><ul class="motivos" style="margin-top:10px">${av.slice(0, 6).map(a => `<li>${esc(a)}</li>`).join('')}${av.length > 6 ? `<li>e mais ${av.length - 6}</li>` : ''}</ul>` })) return;
  const bt = $('baixar'); bt.disabled = true; $('msg-baixar').textContent = 'Gerando a planilha…';
  try {
    const base = l => ({ fornecedor: l.doc.fornecedor, codigo: l.codigo, produto: l.produto, variacao: l.variacao }), usadas = t.filter(l => entra(l) || (com && semPreco(l)));
    const blob = await Planilha.gerar({
      linhas: usadas.map(l => ({ ...base(l), preco: precoFinal(l) ?? l.texto, de: l.de, ate: l.ate, medidas: l.medidas, situacao: l.situacao, decisao: l.dec ? DEC[l.dec.tipo] : '', quem: l.dec ? registro.nome : '', obs: l.motivos.join(' '), arquivo: l.doc.nome, pagina: l.pagina })),
      // só o que muda preço, custo ou prazo; descrições de produto ficam de fora
      condicoes: docs.filter(d => d.estado === 'pronto').flatMap(d => d.leitura.condicoes.filter(c => c.texto && PERTINENTE.test(c.tema + ' ' + c.texto)).map(c => ({ fornecedor: d.fornecedor, ...c })))
    });
    const nome = `precos-conferidos-${new Date().toLocaleDateString('sv')}.xlsx`;
    { const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: nome }); document.body.append(a); a.click(); a.remove(); }
    $('msg-baixar').textContent = `Planilha gerada com ${pl(usadas.length, 'linha', 'linhas')}: ${nome}`;
  } catch (e) { console.error(e); $('msg-baixar').textContent = 'A planilha não foi baixada. Tente de novo.'; }
  bt.disabled = false;
};

// ---------- problemas registrados: a base para o sistema aprender ----------
let problemas = guarda.ler('problemas') || [], alvoProb = null;
const guardarProb = () => { guarda.por('problemas', problemas); $('n-prob').textContent = problemas.length; };
function modoProb(form) {
  $('prob-form').hidden = !form; $('prob-ver').hidden = form; $('prob-t').textContent = form ? 'Inserir novo problema' : 'Problemas registrados';
  if (!$('prob').open) $('prob').showModal();
  if (form) $('prob-desc').focus();
}
function abrirProblema(l) {
  alvoProb = l; $('prob-item').textContent = l ? `${l.doc.fornecedor}: ${l.produto}, ${l.variacao}` : 'Vale para o PDF ou para o processo em geral.';
  $('prob-desc').value = ''; $('prob-tipo').selectedIndex = 0; $('prob-usar').checked = false; $('prob-erro').textContent = ''; modoProb(true);
}
function verProblemas() {
  const n = {}; for (const p of problemas) { const k = `${p.fornecedor || 'Geral'}: ${p.tipo}`; n[k] = (n[k] || 0) + 1; }
  const rep = Object.entries(n).filter(([, q]) => q > 1).sort((a, b) => b[1] - a[1]);
  $('prob-rep').innerHTML = rep.length ? `<div class="aviso-res" style="margin:14px 0 0"><b>Já se repetem e podem virar regra</b><ul class="motivos" style="margin-top:6px">${rep.map(([k, q]) => `<li>${esc(k)} (${q} vezes)</li>`).join('')}</ul></div>` : '';
  $('prob-lista').innerHTML = problemas.map((p, i) => `<li><b>${esc(p.tipo)}</b><br>${esc(p.desc)}<br><span class="peq suave">${esc([p.fornecedor, p.item, new Date(p.quando).toLocaleDateString('pt-BR')].filter(Boolean).join(' · '))}</span><label class="op" style="display:flex"><input type="checkbox" data-usar="${i}" ${p.usar ? 'checked' : ''}><span>Avisar a IA nas próximas leituras</span></label><button class="bt lk" data-apagar="${i}">Apagar</button></li>`).join('') || '<li class="suave">Nenhum problema registrado ainda.</li>';
  modoProb(false);
}
$('ver-prob').onclick = () => verProblemas();
$('prob-novo').onclick = () => abrirProblema(null);
$('prob-fecha').onclick = $('prob-cancela').onclick = () => $('prob').close();
$('prob-ok').onclick = () => {
  const desc = $('prob-desc').value.trim(); if (desc.length < 5) { $('prob-erro').textContent = 'Descreva o problema em uma frase.'; $('prob-desc').focus(); return; }
  const l = alvoProb;
  problemas.unshift({ tipo: $('prob-tipo').value, desc, usar: $('prob-usar').checked, fornecedor: l?.doc.fornecedor || '', item: l ? `${l.codigo} ${l.produto}, ${l.variacao}` : '', quando: new Date().toISOString() });
  guardarProb(); verProblemas();
};
$('prob-lista').onclick = e => { const i = e.target.dataset.apagar; if (i !== undefined) { problemas.splice(i, 1); guardarProb(); verProblemas(); } };
$('prob-lista').onchange = e => { const i = e.target.dataset.usar; if (i !== undefined) { problemas[i].usar = e.target.checked; guardarProb(); } };
guardarProb();

// ---------- eventos ----------
$('arquivos').onchange = e => { receber(e.target.files); e.target.value = ''; };
for (const ev of ['dragover', 'dragleave', 'drop']) $('solta').addEventListener(ev, e => { e.preventDefault(); $('solta').classList.toggle('sobre', ev === 'dragover'); if (ev === 'drop') receber(e.dataTransfer.files); });
$('lista-arquivos').onclick = e => {
  const r = e.target.dataset.refazer ?? e.target.dataset.reserva, x = e.target.dataset.tirar, p = e.target.dataset.parar;
  if (p !== undefined) docs[p].parar?.abort();
  if (r !== undefined) { Object.assign(docs[r], { estado: 'fila', texto: 'Na fila', refazer: true, usarReserva: e.target.dataset.reserva !== undefined }); atual = null; desenharArquivos(); processar(); }
  if (x !== undefined) { docs.splice(x, 1); atual = null; $('erro-envio').textContent = ''; desenharArquivos(); }
};
$('ir-conferir').onclick = () => { filtro = 'pendentes'; atual = null; ir(1); };
$('ir-revisar').onclick = () => ir(2); $('voltar-conferir').onclick = $('voltar-rev').onclick = () => ir(1);
$('filtros').onclick = e => { const b = e.target.closest('button'); if (b) { filtro = b.dataset.f; atual = null; desenharConferir(); } };
$('itens').onclick = e => { const b = e.target.closest('.item'); if (!b) return; const y = $('itens').scrollTop; atual = todas()[b.dataset.i]; desenharConferir(); $('itens').scrollTop = y; if (innerWidth <= 820) $('ficha').scrollIntoView({ block: 'start' }); };
$('ficha').onclick = e => { if (e.target.id === 'add-prob') return abrirProblema(atual); const b = e.target.closest('[data-dec]'); if (b) decidir(b.dataset.dec); };
$('ficha').onkeydown = e => { if (e.key === 'Enter' && e.target.id === 'novo-preco') decidir('corrigir'); };
$('novo').onclick = async () => { if (await perguntar({ titulo: 'Começar de novo?', corpo: '<p>Os PDFs e as decisões desta tela serão apagados.</p>', sim: 'Sim, apagar' })) { docs.forEach(d => d.sha && guarda.por('dec:' + d.sha, {})); docs = []; atual = null; registro = null; desenharArquivos(); ir(0); } };
ir(0);
self.__docs = () => docs;
}
