/* Leitura pela IA: manda a imagem de cada página para /api/ler, que fala com o Gemini.
   Aqui não há chave nem instruções: as duas ficam só no servidor. */
const IA = (() => {
  const LADO = 3; // páginas lidas ao mesmo tempo
  const jpeg = (tela, q) => new Promise(ok => tela.toBlob(ok, 'image/jpeg', q));
  async function emTexto(tela) { // baixa a qualidade só se a página for pesada demais para o envio
    let b; for (const q of [0.88, 0.75, 0.6, 0.45]) { b = await jpeg(tela, q); if (b.size <= 1.5e6) break; }
    return new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result.split(',')[1]); r.onerror = no; r.readAsDataURL(b); });
  }
  const pausa = s => new Promise(r => setTimeout(r, s * 1000));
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

  async function pedir(corpo, avisar) {
    let fora = 0, espera = 0;
    for (;;) {
      let r, j;
      try { r = await fetch('/api/ler', { method: 'POST', headers: { 'content-type': 'application/json' }, body: corpo }); j = await r.json(); }
      catch { j = { code: 'rede', erro: 'Sem conexão com o servidor de leitura.' }; }
      if (r?.ok && j.leitura) return j;
      if (j.code === 'ocupado' && espera++ < 3) { avisar(j.espera || 10); await pausa(j.espera || 10); continue; }
      if (['resposta_invalida', 'rede'].includes(j.code) && fora++ < 1) continue;
      throw Object.assign(new Error(j.erro || 'A IA não respondeu.'), { code: j.code });
    }
  }
  async function ler(paginas, problemas, aoAvancar) {
    const imagens = []; for (const pg of paginas.values()) imagens.push(await emTexto(pg.tela));
    const total = imagens.length, partes = new Array(total), orientacoes = problemas.slice(0, 10).map(p => ({ fornecedor: p.fornecedor, desc: p.desc }));
    let prox = 1, prontas = 0, falha = null, modelo = '';
    aoAvancar(0, total);
    await Promise.all(Array.from({ length: Math.min(LADO, total) }, async () => {
      while (prox <= total && !falha) {
        const n = prox++;
        try {
          const j = await pedir(JSON.stringify({ pagina: n, total, imagens: n > 1 ? [imagens[n - 2], imagens[n - 1]] : [imagens[0]], orientacoes }), s => aoAvancar(prontas, total, s));
          partes[n - 1] = j.leitura; modelo = j.modelo; aoAvancar(++prontas, total);
        } catch (e) { falha ??= e; }
      }
    }));
    if (falha) throw falha;
    const r = juntar(partes);
    if (!r.itens.length) throw new Error('A IA não encontrou itens com preço neste PDF.');
    return { ...r, lido_por: modelo };
  }
  return { ler };
})();
