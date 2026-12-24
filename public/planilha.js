/* Planilha final em Excel */
const Planilha = (() => {
  const carregar = url => new Promise((ok, no) => { const s = document.createElement('script'); s.src = url; s.onload = ok; s.onerror = () => no(new Error('Não foi possível carregar ' + url)); document.head.append(s); });
  const VERDE = 'FF1F3D38', FUNDO = { Liberado: 'FFDDEDE6', Alerta: 'FFFFF5CB', Conferir: 'FFFCE8D2', Bloqueado: 'FFF9E3DD', 'Sem preço': 'FFE9E9E5' };
  function aba(wb, nome, colunas, linhas) {
    const ws = wb.addWorksheet(nome, { views: [{ state: 'frozen', ySplit: 1, showGridLines: false }] });
    ws.columns = colunas.map(([header, key, width, fmt]) => ({ header, key, width, style: { font: { name: 'Arial', size: 10 }, ...(fmt ? { numFmt: fmt } : {}) } }));
    linhas.forEach(l => ws.addRow(l));
    ws.getRow(1).height = 24;
    ws.getRow(1).eachCell(c => { c.font = { name: 'Arial', size: 10, bold: true, color: { argb: 'FFFFFFFF' } }; c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: VERDE } }; c.alignment = { vertical: 'middle' }; });
    ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: colunas.length } };
    ws.pageSetup = { orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0 };
    return ws;
  }
  async function gerar({ linhas, condicoes }) {
    if (!window.ExcelJS) await carregar('lib/exceljs.min.js');
    const wb = new ExcelJS.Workbook();
    const pr = aba(wb, 'Preços', [['Fornecedor', 'fornecedor', 26], ['Código', 'codigo', 11], ['Produto', 'produto', 26], ['Variação', 'variacao', 36], ['Preço (R$)', 'preco', 14, '#,##0.00'], ['Válido de', 'de', 12, 'dd/mm/yyyy'], ['Válido até', 'ate', 12, 'dd/mm/yyyy'],
      ['Medidas (cm)', 'medidas', 18], ['Situação', 'situacao', 12], ['Decisão', 'decisao', 14], ['Conferido por', 'quem', 20], ['Observação', 'obs', 70], ['Arquivo', 'arquivo', 30], ['Página', 'pagina', 8]], linhas);
    pr.eachRow((r, i) => { if (i > 1) { const c = r.getCell('situacao'); c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: FUNDO[c.value] || 'FFFFFFFF' } }; r.getCell('preco').alignment = { horizontal: 'right' }; } });
    if (condicoes.length) aba(wb, 'Condições', [['Fornecedor', 'fornecedor', 26], ['Tema', 'tema', 24], ['O que o PDF diz', 'texto', 110], ['Página', 'pagina', 8]], condicoes);
    return new Blob([await wb.xlsx.writeBuffer()], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  }
  return { gerar, carregar };
})();
