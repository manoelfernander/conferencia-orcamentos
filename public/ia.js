/* Leitura pela IA: manda a imagem de cada página para /api/ler, que fala com o Gemini.
   Aqui não há chave nem instruções: as duas ficam só no servidor. */
const IA = (() => {
  const LADO = 3; // páginas lidas ao mesmo tempo
  const jpeg = (tela, q) => new Promise(ok => tela.toBlob(ok, 'image/jpeg', q));
  async function emTexto(tela) { // baixa a qualidade só se a página for pesada demais para o envio
    let b; for (const q of [0.88, 0.75, 0.6, 0.45]) { b = await jpeg(tela, q); if (b.size <= 1.5e6) break; }
    return new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result.split(',')[1]); r.onerror = no; r.readAsDataURL(b); });
  }
  const lista = v => Array.isArray(v) ? v : [];
  const txt = v => v === null || v === undefined ? '' : String(v).trim();

  // junta as páginas e garante o formato esperado pelas regras
  function juntar(partes) {
    const r = { documento: { fornecedor: '', tabela: '', vigencia_inicio: '' }, itens: [], promocoes: [], correcoes: [], condicoes: [] };
    partes.forEach((p, k) => {
      const pagina = k + 1;
      for (const c of Object.keys(r.documento)) r.documento[c] ||= txt(p?.documento?.[c]);
      for (const i of lista(p?.itens)) r.itens.push({ pagina, codigo: txt(i.codigo), produto: txt(i.produto), configuracao: txt(i.configuracao), medidas: txt(i.medidas),
        precos: lista(i.precos).map(x => ({ acabamento: txt(x.acabamento), preco: txt(x.preco), preco_riscado: txt(x.preco_riscado) })) });
      for (const x of lista(p?.promocoes)) r.promocoes.push({ pagina, codigo: txt(x.codigo), acabamento: txt(x.acabamento), valido_ate: txt(x.valido_ate), trecho: txt(x.trecho) });
      for (const x of lista(p?.correcoes)) r.correcoes.push({ pagina, codigo: txt(x.codigo), acabamento: txt(x.acabamento), tipo: txt(x.tipo), preco: txt(x.preco), data: txt(x.data), trecho: txt(x.trecho) });
      for (const x of lista(p?.condicoes)) r.condicoes.push({ pagina, tema: txt(x.tema), texto: txt(x.texto) });
    });
    return r;
  }

  const parou = () => Object.assign(new Error('Leitura parada.'), { code: 'parada' });
  const pausa = (s, sinal) => new Promise((ok, no) => {
    if (sinal.aborted) return no(parou());
    const fim = () => { clearTimeout(t); no(parou()); }, t = setTimeout(() => { sinal.removeEventListener('abort', fim); ok(); }, s * 1000);
    sinal.addEventListener('abort', fim, { once: true });
  });
  // IA ocupada: tenta de novo sem limite, até responder ou a pessoa parar. Outros erros: poucas tentativas.
  async function pedir(corpo, sinal, avisar) {
    let ruins = 0, rede = 0, ocupada = 0;
    for (;;) {
      let r, j;
      try { r = await fetch('/api/ler', { method: 'POST', headers: { 'content-type': 'application/json' }, body: corpo, signal: sinal }); j = await r.json(); }
      catch { if (sinal.aborted) throw parou(); j = r?.status === 504 ? { code: 'ocupado', erro: 'O servidor passou do tempo' } : { code: 'rede', erro: 'Sem conexão com o servidor de leitura.' }; }
      if (r?.ok && j.leitura) return j;
      if (j.code === 'ocupado') { const s = Math.max(j.espera || 8, Math.min(60, 8 * 2 ** Math.min(ocupada++, 3))); avisar({ motivo: j.erro, s, vez: ocupada }); await pausa(s, sinal); avisar(null); continue; }
      if (j.code === 'resposta_invalida' && ruins++ < 2) continue;
      if (j.code === 'rede' && rede++ < 3) { await pausa(5, sinal); continue; }
      throw Object.assign(new Error(j.erro || 'A IA não respondeu.'), { code: j.code });
    }
  }
  // "prontas" guarda as páginas já lidas: quem para e tenta de novo não começa do zero
  async function ler(paginas, problemas, prontas, sinal, aoAvancar) {
    const imagens = []; for (const pg of paginas.values()) imagens.push(await emTexto(pg.tela));
    const total = imagens.length, orientacoes = problemas.slice(0, 10).map(p => ({ fornecedor: p.fornecedor, desc: p.desc }));
    let prox = 1, falha = null;
    const conta = () => prontas.filter(Boolean).length;
    aoAvancar(conta(), total);
    await Promise.all(Array.from({ length: Math.min(LADO, total) }, async () => {
      while (prox <= total && !falha) {
        const n = prox++; if (prontas[n - 1]) continue;
        try {
          prontas[n - 1] = await pedir(JSON.stringify({ pagina: n, total, imagens: n > 1 ? [imagens[n - 2], imagens[n - 1]] : [imagens[0]], orientacoes }), sinal, aviso => aoAvancar(conta(), total, aviso));
          aoAvancar(conta(), total);
        } catch (e) { falha ??= e; }
      }
    }));
    if (falha) throw falha;
    const r = juntar(prontas.map(p => p.leitura));
    if (!r.itens.length) throw new Error('A IA não encontrou itens com preço neste PDF.');
    return { ...r, lido_por: prontas[0].modelo };
  }
  return { ler };
})();
