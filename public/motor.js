/* Motor: leitura do PDF sem IA (texto ou OCR) e regras de negócio.
   Não depende da tela nem de qual IA fez a leitura. */
const Motor = (() => {
  const PRECO = /^(\d{1,3}(\.\d{3})+(,\d{2})?|\d+,\d{2})$/;
  const LIMITE = { conferir: 0.10, bloquear: 0.50 };
  const PESO = { Liberado: 0, Alerta: 1, Conferir: 2, Bloqueado: 3 };
  const novaTela = (l, a) => Object.assign(document.createElement('canvas'), { width: Math.round(l), height: Math.round(a) });

  // ---------- imagem da página escaneada ----------
  function cinza(tela) {
    const d = tela.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, tela.width, tela.height).data;
    const g = new Uint8Array(tela.width * tela.height);
    for (let i = 0; i < g.length; i++) g[i] = (d[i * 4] * 77 + d[i * 4 + 1] * 150 + d[i * 4 + 2] * 29) >> 8;
    return g;
  }
  // mediana 3x3: tira o chuvisco do escaneamento sem borrar os números
  function semRuido(g, L, A) {
    const r = new Uint8Array(g), v = new Uint8Array(9);
    for (let y = 1; y < A - 1; y++) for (let x = 1; x < L - 1; x++) {
      let n = 0;
      for (let dy = -1; dy < 2; dy++) for (let dx = -1; dx < 2; dx++) {
        const q = g[(y + dy) * L + x + dx]; let k = n++;
        while (k > 0 && v[k - 1] > q) { v[k] = v[k - 1]; k--; }
        v[k] = q;
      }
      r[y * L + x] = v[4];
    }
    return r;
  }
  function girada(tela, graus, escala) {
    const t = novaTela(tela.width * escala, tela.height * escala), c = t.getContext('2d', { willReadFrequently: true });
    c.fillStyle = '#f0f0f0'; c.fillRect(0, 0, t.width, t.height);
    c.translate(t.width / 2, t.height / 2); c.rotate(graus * Math.PI / 180);
    c.drawImage(tela, -t.width / 2, -t.height / 2, t.width, t.height);
    return t;
  }
  function endireitar(tela) {
    const nitidez = g => {
      const t = girada(tela, g, 0.4), p = cinza(t), s = new Float64Array(t.height);
      for (let y = 0, i = 0; y < t.height; y++) for (let x = 0; x < t.width; x++) s[y] += 255 - p[i++];
      let v = 0; for (let y = 1; y < s.length; y++) v += (s[y] - s[y - 1]) ** 2;
      return v;
    };
    const melhor = (lista) => lista.map(g => [nitidez(g), g]).sort((a, b) => b[0] - a[0])[0][1];
    const grosso = melhor(Array.from({ length: 13 }, (_, i) => -3 + i * 0.5));
    const fino = melhor(Array.from({ length: 9 }, (_, i) => grosso - 0.4 + i * 0.1));
    return girada(tela, fino, 1);
  }
  // cabeçalho branco sobre fundo escuro atrapalha o OCR: inverte só essas faixas
  function clarearFaixas(tela) {
    const B = 8, L = tela.width, A = tela.height, g = semRuido(cinza(tela), L, A), l = Math.ceil(L / B), a = Math.ceil(A / B);
    const escuro = new Uint8Array(l * a);
    for (let by = 0; by < a; by++) for (let bx = 0; bx < l; bx++) {
      let s = 0, n = 0;
      for (let y = by * B; y < Math.min(A, by * B + B); y++) for (let x = bx * B; x < Math.min(L, bx * B + B); x++) { s += g[y * L + x]; n++; }
      escuro[by * l + bx] = s / n < 105 ? 1 : 0;
    }
    for (let y = 0; y < a; y++) for (let x = 0, ult = -99; x < l; x++) if (escuro[y * l + x]) {
      if (x - ult < 14) for (let k = ult + 1; k < x; k++) escuro[y * l + k] = 1;
      ult = x;
    }
    const visto = new Uint8Array(l * a);
    for (let i = 0; i < visto.length; i++) {
      if (!escuro[i] || visto[i]) continue;
      const pilha = [i]; visto[i] = 1; let x0 = l, x1 = 0, y0 = a, y1 = 0;
      while (pilha.length) {
        const k = pilha.pop(), x = k % l, y = (k - x) / l;
        x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const nx = x + dx, ny = y + dy, q = ny * l + nx;
          if (nx >= 0 && nx < l && ny >= 0 && ny < a && escuro[q] && !visto[q]) { visto[q] = 1; pilha.push(q); }
        }
      }
      if (x1 - x0 < 20 || y1 - y0 < 2) continue;
      for (let y = y0 * B; y < Math.min(A, y1 * B + B); y++) for (let x = x0 * B; x < Math.min(L, x1 * B + B); x++) g[y * L + x] = 255 - g[y * L + x];
    }
    const t = novaTela(L, A), im = new ImageData(L, A);
    for (let i = 0; i < g.length; i++) { im.data[i * 4] = im.data[i * 4 + 1] = im.data[i * 4 + 2] = g[i]; im.data[i * 4 + 3] = 255; }
    t.getContext('2d').putImageData(im, 0, 0);
    return t;
  }

  // ---------- segunda leitura ----------
  const limpar = t => { t = t.replace(/^[*|•]+|[*|•]+$/g, '').replace(/^[-“”"'‘’.,]+(?=\d)/, ''); return /,\d\d\.$/.test(t) ? t.slice(0, -1) : t; };
  const medidor = novaTela(1, 1).getContext('2d'); medidor.font = '100px Arial, Helvetica, sans-serif';

  function palavrasDoTexto(itens, vista) {
    const saida = [];
    for (const it of itens) {
      if (!it.str.trim()) continue;
      const [x, y] = vista.convertToViewportPoint(it.transform[4], it.transform[5]);
      const alt = Math.hypot(it.transform[2], it.transform[3]) || it.height, total = medidor.measureText(it.str).width || 1;
      for (const m of it.str.matchAll(/\S+/g)) {
        const a = medidor.measureText(it.str.slice(0, m.index)).width, b = medidor.measureText(it.str.slice(0, m.index + m[0].length)).width;
        saida.push({ text: m[0], x0: x + it.width * a / total, x1: x + it.width * b / total, top: y - alt * 0.75, bottom: y + alt * 0.2 });
      }
    }
    return saida;
  }

  class Pagina {
    constructor(numero, tela, escala, palavras, escaneada, semOcr) {
      Object.assign(this, { numero, tela, escala, escaneada, semOcr });
      this.palavras = palavras.map(p => ({ ...p, text: limpar(p.text), y: (p.top + p.bottom) / 2 }));
    }
    linha(y, tol = 5) { return this.palavras.filter(p => Math.abs(p.y - y) < tol).sort((a, b) => a.x0 - b.x0); }
    frase(palavras, texto) {
      const alvo = texto.trim().split(/\s+/), r = [];
      for (let i = 0; i + alvo.length <= palavras.length; i++) if (alvo.every((t, k) => palavras[i + k].text === limpar(t))) r.push(palavras[i + alvo.length - 1]);
      return r;
    }
    // devolve a palavra do preço só se linha e coluna batem com o código e o acabamento
    localizar(codigo, acabamento, preco, codigos) {
      for (const p of this.palavras.filter(w => w.text === preco)) {
        const linha = this.linha(p.y), cod = linha.find(w => w.text === codigo);
        if (cod) {
          const acima = [...new Set(this.palavras.filter(w => w.y < p.y - 5).map(w => Math.round(w.y)))].sort((a, b) => b - a);
          for (const y of acima) {
            const cab = this.frase(this.linha(y), acabamento);
            if (cab.length) { if (cab.some(f => Math.abs(f.x1 - p.x1) < 8)) return { ...p, cab: y, xCod: cod.x0 }; break; }
          }
        }
        const cods = this.palavras.filter(w => codigos.has(w.text) && w.y < p.y + 5 && w.x0 < p.x0);
        if (cods.length) {
          const x = Math.max(...cods.map(w => w.x0));
          const dono = cods.filter(w => x - w.x0 < 20).sort((a, b) => b.y - a.y)[0];
          const dentro = linha.filter(w => w.x0 >= dono.x0 - 2 && w.x0 < p.x0);
          if (dono.text === codigo && this.frase(dentro, acabamento).length) return { ...p, cab: dono.y, esq: dono.x0 };
        }
      }
      return null;
    }
    localizarAviso(codigo, preco) {
      for (const p of this.palavras.filter(w => w.text === preco)) {
        const linha = this.linha(p.y);
        if (linha.length > 5 && linha.some(w => w.text.includes(codigo))) return { ...p, cab: p.y, aviso: linha[0].x0 };
      }
      return null;
    }
    // linhas de texto corrido que citam um código conhecido; "solto" = o código vem entre parênteses ou com pontuação
    avisosDe(codigos) {
      const r = [], vistas = new Set();
      for (const w of this.palavras) for (const codigo of codigos) {
        if (!w.text.includes(codigo) || codigo.length < 3) continue;
        const linha = this.linha(w.y), solto = w.text !== codigo && !/^[A-Za-z0-9-]/.test(w.text.split(codigo)[1] || '');
        const k = codigo + Math.round(w.y); if (linha.length <= 5 || vistas.has(k)) continue; vistas.add(k);
        const precos = linha.map(p => p.text.replace(/\.$/, '')).filter(t => PRECO.test(t));
        if (solto || precos.length) r.push({ codigo, solto, precos, texto: linha.map(p => p.text).join(' ').replace(/^[^\p{L}\d]+/u, '') });
      }
      return r;
    }
    precos() { const c = new Map(); for (const p of this.palavras) if (PRECO.test(p.text)) c.set(p.text, (c.get(p.text) || 0) + 1); return c; }
    recorte(a) {
      const k = this.escala;
      const trechos = a.esq !== undefined ? [[a.esq - 6, a.x1 + 10]] : a.aviso !== undefined ? [[a.aviso - 4, a.x1 + 10]]
        : [[a.xCod - 5, a.xCod + 45], [a.x0 - 85, a.x1 + 10]];
      const ys = Math.abs(a.cab - a.y) > 8 ? [a.cab, a.y] : [a.y], alt = 19 * k, vao = 12;
      const t = novaTela(trechos.reduce((s, [e, d]) => s + (d - e) * k, 0) + vao * (trechos.length - 1), alt * ys.length), c = t.getContext('2d');
      c.fillStyle = '#fff'; c.fillRect(0, 0, t.width, t.height);
      ys.forEach((y, i) => { let x = 0; for (const [e, d] of trechos) {
        c.drawImage(this.tela, e * k, y * k - alt / 2, (d - e) * k, alt, x, i * alt, (d - e) * k, alt);
        if (y === a.y && a.x0 >= e && a.x1 <= d) { c.strokeStyle = '#C62828'; c.lineWidth = 3; c.strokeRect(x + (a.x0 - e - 3) * k, i * alt + 4, (a.x1 - a.x0 + 6) * k, alt - 8); }
        x += (d - e) * k + vao;
      } });
      return t;
    }
  }

  async function abrir(pdf, ocr, aoAvancar = () => {}) {
    const paginas = new Map();
    for (let n = 1; n <= pdf.numPages; n++) {
      aoAvancar(n, pdf.numPages);
      const pg = await pdf.getPage(n), base = pg.getViewport({ scale: 1 }), itens = (await pg.getTextContent()).items;
      let palavras = palavrasDoTexto(itens, base), escaneada = palavras.length < 5, semOcr = false;
      const escala = escaneada ? 200 / 72 : 2, vista = pg.getViewport({ scale: escala });
      let tela = novaTela(vista.width, vista.height);
      await pg.render({ canvasContext: tela.getContext('2d', { willReadFrequently: true }), viewport: vista }).promise;
      if (escaneada) {
        tela = endireitar(tela);
        try { palavras = (await ocr(clarearFaixas(tela))).map(w => ({ text: w.text, x0: w.bbox.x0 / escala, x1: w.bbox.x1 / escala, top: w.bbox.y0 / escala, bottom: w.bbox.y1 / escala })); }
        catch (e) { console.error('OCR', e); palavras = []; semOcr = true; }
      }
      paginas.set(n, new Pagina(n, tela, escala, palavras, escaneada, semOcr));
    }
    return paginas;
  }

  // ---------- regras ----------
  const numero = t => { t = String(t ?? '').replace('R$', '').trim(); return /^(\d{1,3}(\.\d{3})*(,\d{2})?|\d+(,\d{2})?)$/.test(t) ? parseFloat(t.replace(/\./g, '').replace(',', '.')) : null; };
  const reais = v => 'R$ ' + v.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const data = t => { const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(t || ''); return m ? new Date(Date.UTC(+m[3], +m[2] - 1, +m[1])) : null; };
  const mediana = v => { v = [...v].sort((a, b) => a - b); const m = v.length >> 1; return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2; };
  function marcar(l, situacao, motivo) {
    if (l.situacao !== 'Sem preço' && PESO[situacao] > PESO[l.situacao]) l.situacao = situacao;
    l.motivos.push(motivo);
  }

  const norma = t => String(t ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  // a IA às vezes repete o acabamento em "configuracao" ou põe a versão do produto em "medidas"
  function arrumar(i) {
    const r = { ...i, codigo: String(i.codigo).trim(), precos: i.precos.map(p => ({ ...p, acabamento: String(p.acabamento ?? '').replace(/[\s.*]+$/, '').trim() })) };
    if (/[×x]/i.test(r.configuracao || '') && !/[a-wyz]{3,}/i.test(r.configuracao)) { r.medidas ||= r.configuracao; r.configuracao = ''; } // só dimensões
    if (r.configuracao && i.precos.some(p => norma(p.acabamento) === norma(r.configuracao))) r.configuracao = '';
    if (!r.configuracao && /[a-z]{4,}/i.test(r.medidas || '')) { r.configuracao = r.medidas; r.medidas = ''; }
    return r;
  }
  function aplicar(leitura, paginas) {
    const inicio = data(leitura.documento?.vigencia_inicio), itens = leitura.itens.filter(i => paginas.has(i.pagina)).map(arrumar);
    const codigos = new Set(itens.map(i => i.codigo)), medidas = new Map(), usados = new Map([...paginas.keys()].map(n => [n, new Map()]));
    const usar = (n, p) => { const m = usados.get(n); if (m && p) m.set(p, (m.get(p) || 0) + 1); };
    for (const i of itens) medidas.set(i.produto, (medidas.get(i.produto) || new Set()).add(i.medidas));
    let linhas = []; const avisos = [];

    for (const i of itens) for (const p of i.precos) {
      const pg = paginas.get(i.pagina), conf = i.configuracao || (medidas.get(i.produto).size > 1 ? i.medidas : ''), texto = String(p.preco ?? '').replace('R$', '').trim();
      const l = { codigo: i.codigo, produto: i.produto, acabamento: p.acabamento, variacao: [conf, p.acabamento].filter(Boolean).join(' · '), medidas: i.medidas || '',
        pagina: i.pagina, texto, preco: numero(texto), de: inicio, ate: null, situacao: 'Liberado', motivos: [], sugestao: null, recortes: [], errata: false };
      linhas.push(l);
      if (l.preco === null) {
        const traco = /^[—–-]?$/.test(texto);
        l.situacao = 'Sem preço'; l.texto = traco ? 'não disponível' : texto;
        l.motivos.push(traco ? 'Traço no PDF: variação não oferecida.' : 'O fornecedor não publica este preço. É preciso pedir cotação.');
        continue;
      }
      l.riscado = numero(String(p.preco_riscado ?? '').replace('R$', '').trim());
      usar(i.pagina, texto); if (p.preco_riscado) usar(i.pagina, String(p.preco_riscado).replace('R$', '').trim());
      const achado = pg.localizar(i.codigo, p.acabamento, texto, codigos);
      if (achado) l.recortes.push([i.pagina, achado]);
      if (pg.semOcr) marcar(l, 'Conferir', 'Página escaneada sem segunda leitura: o OCR não carregou.');
      else if (!achado) marcar(l, 'Bloqueado', `A IA leu ${texto}, mas a segunda leitura não achou esse valor nessa linha e coluna.`);
      else if (pg.escaneada) marcar(l, 'Alerta', 'Página escaneada: IA e OCR leram o mesmo valor.');
      if (!texto.includes(',')) marcar(l, 'Alerta', `Impresso sem centavos (${texto}). Interpretado como ${reais(l.preco)}.`);
    }

    const acha = c => linhas.filter(l => l.codigo === norma(c.codigo).replace(/ /g, '-').toUpperCase() || l.codigo === String(c.codigo).trim()).filter(l => norma(l.acabamento) === norma(c.acabamento) && l.preco);
    const aplicados = new Set(); // avisos do PDF que viraram correção: código e preço
    for (const c of leitura.promocoes || []) for (const l of acha(c)) { l.ate = data(c.valido_ate); marcar(l, 'Alerta', `Preço promocional, só até ${c.valido_ate}.`); if (!l.ate || !paginas.get(c.pagina)?.palavras.some(w => w.text.includes(c.valido_ate))) marcar(l, 'Conferir', 'O prazo da promoção lido pela IA não está no texto desta página.'); }
    for (const c of leitura.correcoes || []) {
      const alvo = acha(c), preco = String(c.preco ?? '').replace('R$', '').trim(), valor = numero(preco), pg = paginas.get(c.pagina);
      if (!alvo.length) { avisos.push(`Correção sem item correspondente: ${c.trecho}`); continue; }
      const aviso = preco && pg ? pg.localizarAviso(alvo[0].codigo, preco) : null, prova = aviso ? [[c.pagina, aviso]] : [];
      // o tipo sai do texto do PDF, não da palavra da IA; o trecho copiado por ela só vale se o texto não for achado
      const escrito = pg?.avisosDe(new Set([alvo[0].codigo])).find(x => valor !== null ? x.precos.includes(preco) : !x.precos.length)?.texto || String(c.trecho || '');
      const quando = escrito.match(/\d{2}\/\d{2}\/\d{4}/)?.[0] || c.data, dq = data(quando);
      const tipo = valor === null ? (/\blinha\b|descontinua|encerra/i.test(escrito) ? 'sai_de_linha' : '') : dq && /depois de|ap[óo]s|a partir d|volta a valer|passa a/i.test(escrito) ? 'preco_futuro' : c.tipo === 'preco_futuro' && dq ? 'preco_futuro' : 'substitui_preco';
      if (!tipo || (tipo === 'sai_de_linha' && !dq)) continue; // não entendeu: a rede de segurança abaixo segura o item
      aplicados.add(alvo[0].codigo + '|' + (preco || '')); if (preco) usar(c.pagina, preco);
      for (const l of alvo) {
        if (tipo === 'substitui_preco') {
          marcar(l, 'Alerta', `Errata da página ${c.pagina}: vale ${preco}. O impresso na página ${l.pagina} era ${l.texto}.`);
          if (l.ate || l.riscado) marcar(l, 'Bloqueado', 'O item também está em promoção. Confira qual preço vale e até quando.');
          Object.assign(l, { preco: valor, texto: preco, errata: true }); l.recortes.push(...prova);
          if (!aviso) marcar(l, 'Bloqueado', 'A segunda leitura não achou o preço da errata.');
        } else if (tipo === 'sai_de_linha') { l.ate = dq; marcar(l, 'Alerta', `Sai de linha: pedidos só até ${quando}.`); }
        else {
          const inclui = /a partir d/i.test(escrito), de = new Date(+dq + (inclui ? 0 : 864e5));
          const novo = { ...l, preco: valor, texto: preco, riscado: null, de, ate: null, situacao: 'Liberado', motivos: [], sugestao: null, recortes: prova };
          const fim = new Date(+de - 864e5);
          if (l.ate && +l.ate !== +fim) marcar(l, 'Conferir', `O prazo da promoção não combina com o aviso da página ${c.pagina}, que cita ${quando}.`);
          l.ate ||= fim;
          marcar(novo, 'Alerta', inclui ? `Preço que passa a valer em ${quando}.` : `Preço normal, volta a valer depois de ${quando}.`);
          if (!aviso) marcar(novo, 'Bloqueado', 'A segunda leitura não achou o preço futuro.');
          linhas.splice(linhas.indexOf(l) + 1, 0, novo);
        }
      }
    }
    for (const l of linhas) if (l.riscado) {
      if (l.riscado <= l.preco) marcar(l, 'Conferir', 'O preço riscado não é maior que o preço atual. Confira qual dos dois vale.');
      else if (!l.ate && !l.errata) marcar(l, 'Conferir', 'Há um preço riscado, mas a IA não achou o prazo da promoção.');
    }
    // na mesma tabela, um item com menos colunas que os outros: a IA pode ter esquecido uma célula sem preço
    for (const i of itens) {
      const meus = new Set(itens.filter(x => x.codigo === i.codigo).flatMap(x => x.precos.map(p => p.acabamento)));
      const outras = new Set(itens.filter(x => x.pagina === i.pagina && x.codigo !== i.codigo && x.precos.filter(p => meus.has(p.acabamento)).length >= 3).flatMap(x => x.precos.map(p => p.acabamento)));
      const falta = [...outras].filter(a => !meus.has(a));
      if (falta.length && i === itens.find(x => x.codigo === i.codigo)) avisos.push(`Página ${i.pagina}: ${i.produto} (${i.codigo}) ficou sem ${falta.join(', ')}, que aparece nos outros itens da tabela.`);
    }
    if (!inicio) avisos.push('A IA não achou a data em que a tabela começa a valer.');

    // rede de segurança sem IA: aviso no texto do PDF que cita um item e não foi aplicado segura o preço
    for (const [num, pg] of paginas) for (const a of pg.avisosDe(codigos)) {
      const novos = a.precos.filter(p => !aplicados.has(a.codigo + '|' + p) && (usados.get(num).get(p) || 0) < pg.precos().get(p));
      if (a.precos.length ? !novos.length : aplicados.has(a.codigo + '|')) continue;
      const doItem = linhas.filter(l => l.codigo === a.codigo && l.preco), citados = doItem.filter(l => ` ${norma(a.texto)} `.includes(` ${norma(l.acabamento)} `));
      if (citados.length || (a.solto && doItem.length)) novos.forEach(p => usar(num, p)); // já virou bloqueio: não repete na lista de avisos
      for (const l of citados.length ? citados : a.solto ? doItem : []) {
        marcar(l, novos.length ? 'Bloqueado' : 'Conferir', `A página ${num} tem um aviso sobre este item que a IA não aplicou: “${a.texto}”`);
        if (novos.length === 1 && !/\d{2}\/\d{2}/.test(a.texto)) { l.sugestao = numero(novos[0]); l.sugestaoAviso = num; }
        if (novos.length) { const p = pg.localizarAviso(a.codigo, novos[0]); if (p) l.recortes.push([num, p]); }
      }
    }

    // cada tecido guarda uma proporção parecida com a Grade 1 no documento inteiro
    const base = new Map(linhas.filter(l => l.acabamento === 'Grade 1' && l.preco).map(l => [l.codigo, l.preco])), razoes = {};
    const comBase = linhas.filter(l => l.preco && base.has(l.codigo));
    for (const l of comBase) (razoes[l.acabamento] ??= []).push(l.preco / base.get(l.codigo));
    for (const l of comBase) {
      if (l.acabamento === 'Grade 1' || razoes[l.acabamento].length < 5) continue;
      const esperado = base.get(l.codigo) * mediana(razoes[l.acabamento]), d = l.preco / esperado - 1;
      if (Math.abs(d) <= LIMITE.conferir) continue;
      marcar(l, Math.abs(d) > LIMITE.bloquear ? 'Bloqueado' : l.errata ? 'Alerta' : 'Conferir',
        `Fora do padrão: ${Math.round(Math.abs(d) * 100)}% ${d < 0 ? 'abaixo' : 'acima'} do que a proporção dos outros produtos indica (cerca de ${reais(esperado)}).`);
      for (const f of [10, 0.1]) if (Math.abs(l.preco * f / esperado - 1) <= LIMITE.conferir) l.sugestao = Math.round(l.preco * f * 100) / 100;
    }
    for (const l of linhas) if (l.preco && !l.texto.includes(',')) {
      const irmaos = linhas.filter(x => x !== l && x.codigo === l.codigo && x.preco).map(x => x.preco), r = irmaos.length ? l.preco / mediana(irmaos) : 0;
      if (r < 0.5 || r > 2) marcar(l, 'Conferir', 'Sem centavos e fora da faixa das outras variações do produto.');
    }
    const chave = l => [l.codigo, l.variacao, +l.de].join('|'), n = {};
    for (const l of linhas) n[chave(l)] = (n[chave(l)] || 0) + 1;
    for (const l of linhas) if (n[chave(l)] > 1) marcar(l, 'Bloqueado', 'Mesmo código e variação aparecem mais de uma vez.');
    for (const [num, pg] of paginas) for (const [preco, q] of pg.precos()) {
      const falta = q - (usados.get(num).get(preco) || 0);
      if (falta > 0) avisos.push(`Página ${num}: o preço ${preco} está no PDF e não entrou na lista${falta > 1 ? ` (${falta} vezes)` : ''}.`);
    }
    return { linhas, avisos };
  }
  return { abrir, aplicar, numero, reais, data };
})();
