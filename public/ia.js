/* Leitura pela IA: manda as imagens das páginas para /api/ler, que fala com o Gemini.
   Aqui não há chave nem instruções: as duas ficam só no servidor. */
const IA = (() => {
  const jpeg = (tela, q) => new Promise(ok => tela.toBlob(ok, 'image/jpeg', q));
  async function emTexto(tela) { // baixa a qualidade só se a página for pesada demais para o envio
    let b; for (const q of [0.88, 0.75, 0.6, 0.45]) { b = await jpeg(tela, q); if (b.size <= 1.3e6) break; }
    return new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result.split(',')[1]); r.onerror = no; r.readAsDataURL(b); });
  }
  const lista = v => Array.isArray(v) ? v : [];
  const txt = v => v === null || v === undefined ? '' : String(v).trim();

  // junta os lotes e garante o formato esperado pelas regras
  function juntar(lotes) {
    const r = { documento: { fornecedor: '', tabela: '', vigencia_inicio: '' }, itens: [], promocoes: [], correcoes: [], condicoes: [] };
    for (const { leitura: p, de, ate } of lotes) {
      const pg = x => { const n = Number(x?.pagina); return n >= de && n <= ate ? Math.round(n) : de; }; // página errada não passa: a segunda leitura não acha o preço nela
      for (const c of Object.keys(r.documento)) r.documento[c] ||= txt(p?.documento?.[c]);
      for (const i of lista(p?.itens)) r.itens.push({ pagina: pg(i), codigo: txt(i.codigo), produto: txt(i.produto), configuracao: txt(i.configuracao), medidas: txt(i.medidas),
        precos: lista(i.precos).map(x => ({ acabamento: txt(x.acabamento), preco: txt(x.preco), preco_riscado: txt(x.preco_riscado) })) });
      for (const x of lista(p?.promocoes)) r.promocoes.push({ pagina: pg(x), codigo: txt(x.codigo), acabamento: txt(x.acabamento), valido_ate: txt(x.valido_ate), trecho: txt(x.trecho) });
      for (const x of lista(p?.correcoes)) r.correcoes.push({ pagina: pg(x), codigo: txt(x.codigo), acabamento: txt(x.acabamento), tipo: txt(x.tipo), preco: txt(x.preco), data: txt(x.data), trecho: txt(x.trecho) });
      for (const x of lista(p?.condicoes)) r.condicoes.push({ pagina: pg(x), tema: txt(x.tema), texto: txt(x.texto) });
    }
    for (const k of ['itens', 'promocoes', 'correcoes', 'condicoes']) r[k].sort((x, y) => x.pagina - y.pagina);
    return r;
  }

  const parou = () => Object.assign(new Error('Leitura parada.'), { code: 'parada' });
  const pausa = (s, sinal) => new Promise((ok, no) => {
    if (sinal.aborted) return no(parou());
    const fim = () => { clearTimeout(t); no(parou()); }, t = setTimeout(() => { sinal.removeEventListener('abort', fim); ok(); }, s * 1000);
    sinal.addEventListener('abort', fim, { once: true });
  });
  // Cada tentativa gasta a cota gratuita do Google: até 3 por modelo. Principal primeiro, depois a reserva.
  const TENTATIVAS = 3, TROCA = ['ocupado', 'limite_google', 'modelo', 'resposta_invalida'];
  async function pedir(corpo, sinal, avisar) {
    let ultima = null;
    for (const reserva of [false, true]) {
      if (reserva) avisar({ motivo: ultima.erro, troca: true });
      for (let vez = 1; vez <= TENTATIVAS; vez++) {
        let r, j;
        try { r = await fetch('/api/ler', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...corpo, reserva }), signal: sinal }); j = await r.json(); }
        catch { if (sinal.aborted) throw parou(); j = r?.status === 504 ? { code: 'ocupado', erro: 'O servidor passou do tempo' } : { code: 'rede', erro: 'Sem conexão com o servidor de leitura.' }; }
        if (r?.ok && j.leitura) return j;
        ultima = j;
        if (!['ocupado', 'resposta_invalida', 'rede'].includes(j.code)) break;
        if (vez < TENTATIVAS) { const s = j.espera ? Math.max(j.espera, 8 * vez) : 3; avisar({ motivo: j.erro, s, vez: vez + 1 }); await pausa(s, sinal); avisar(null); }
      }
      if (!TROCA.includes(ultima.code)) break;
    }
    throw Object.assign(new Error((ultima.erro || 'A IA não respondeu').replace(/\.?$/, '.')), { code: ultima.code });
  }
  // Uma chamada para o PDF inteiro. Só divide se as imagens não couberem em um envio.
  function dividir(imagens) {
    const lotes = []; let de = 1, soma = 0;
    imagens.forEach((im, i) => {
      if (soma && soma + im.length > 3.9e6) { lotes.push({ de, ate: i }); de = i + 1; soma = imagens[i - 1].length; }
      soma += im.length;
    });
    lotes.push({ de, ate: imagens.length });
    return lotes;
  }
  // "prontos" guarda os lotes já lidos: quem para e tenta de novo não começa do zero
  async function ler(paginas, problemas, prontos, sinal, aoAvancar) {
    const imagens = []; for (const pg of paginas.values()) imagens.push(await emTexto(pg.tela));
    const total = imagens.length, orientacoes = problemas.slice(0, 10).map(p => ({ fornecedor: p.fornecedor, desc: p.desc }));
    for (const [i, { de, ate }] of dividir(imagens).entries()) {
      if (prontos[i]) continue;
      const avisar = aviso => aoAvancar(de, ate, aviso); avisar(null);
      const j = await pedir({ de, ate, total, imagens: imagens.slice(Math.max(0, de - 2), ate), orientacoes }, sinal, avisar);
      prontos[i] = { leitura: j.leitura, modelo: j.modelo, de, ate };
    }
    const r = juntar(prontos);
    if (!r.itens.length) { prontos.length = 0; throw new Error('A IA não encontrou itens com preço neste PDF.'); }
    return { ...r, lido_por: [...new Set(prontos.map(p => p.modelo))].join(' e ') };
  }
  return { ler };
})();
