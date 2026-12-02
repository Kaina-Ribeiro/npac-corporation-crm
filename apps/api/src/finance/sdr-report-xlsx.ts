import { TIER_LABELS, type Tier } from '@npac/shared';
import { MEETING_VALUE_CENTS } from '@npac/shared/money';
import ExcelJS from 'exceljs';
import type { ConfReuniao, ConfVenda, SdrData } from './sdr-report.js';

/**
 * Excel do relatório do SDR (NPAC-95): "aparência de um relatório comercial profissional" (Igor), que abre no Excel e
 * no Google Sheets e imprime em A4. Valores em R$ e % são números com formato (a planilha soma e filtra), nunca texto.
 */

export type MetaRelatorio = { inicio: Date; fim: Date; geradoEm: Date; geradoPor: string };

type Fmt = 'int' | 'pct' | 'brl' | 'txt';
type Valor = string | number | null;

const COR = {
  texto: 'FF1A1A1A',
  apagado: 'FF5F5F5F',
  secao: 'FF1F1F1F',
  cabecalho: 'FFEFEFEF',
  borda: 'FFBDBDBD',
  total: 'FFFBF1D6',
  dourado: 'FFB8901F',
};
const FMT: Record<Exclude<Fmt, 'txt'>, string> = {
  int: '#,##0',
  pct: '0.0%',
  brl: '"R$" #,##0.00',
};
const SEM_DADOS = 'Sem dados no período';
const reais = (cents: number) => cents / 100;
const fracao = (parte: number, todo: number) => (todo > 0 ? parte / todo : null);

const partes = (d: Date) => {
  const p = new Intl.DateTimeFormat('pt-BR', {
    timeZone: 'America/Sao_Paulo',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(d);
  const v = (t: string) => p.find((x) => x.type === t)?.value ?? '';
  return { dia: `${v('day')}/${v('month')}`, ano: v('year'), hora: `${v('hour')}:${v('minute')}` };
};
/** "01/12/2026" ou, com a hora, "01/12/2026 às 21:50" (Brasília). */
const dataBr = (d: Date, hora = false) => {
  const p = partes(d);
  return `${p.dia}/${p.ano}${hora ? ` às ${p.hora}` : ''}`;
};
/** "01/12 21:50" (Brasília), para as linhas da conferência. */
const diaHora = (d: Date) => {
  const p = partes(d);
  return `${p.dia} ${p.hora}`;
};
const periodoTexto = (m: MetaRelatorio) =>
  `Período: ${dataBr(m.inicio)} a ${dataBr(new Date(m.fim.getTime() - 1))}`;

/** Escreve uma aba de cima para baixo: título, seções, tabelas e totais. */
class Folha {
  private r = 1;
  constructor(
    readonly ws: ExcelJS.Worksheet,
    private readonly colunas: number,
  ) {}

  titulo(texto: string, linhas: string[]) {
    const t = this.ws.getRow(this.r++);
    t.getCell(1).value = texto;
    t.getCell(1).font = { bold: true, size: 16, color: { argb: COR.texto } };
    t.height = 24;
    for (const l of linhas) {
      const row = this.ws.getRow(this.r++);
      row.getCell(1).value = l;
      row.getCell(1).font = { size: 10, color: { argb: COR.apagado } };
    }
    // Filete dourado (a cor da marca) embaixo do cabeçalho.
    const filete = this.ws.getRow(this.r++);
    for (let c = 1; c <= this.colunas; c += 1)
      filete.getCell(c).border = { top: { style: 'medium', color: { argb: COR.dourado } } };
  }

  secao(texto: string) {
    this.r += 1;
    const row = this.ws.getRow(this.r++);
    row.height = 20;
    for (let c = 1; c <= this.colunas; c += 1) {
      const cell = row.getCell(c);
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: COR.secao } };
    }
    row.getCell(1).value = texto;
    row.getCell(1).font = { bold: true, size: 11, color: { argb: 'FFFFFFFF' } };
    row.getCell(1).alignment = { vertical: 'middle' };
  }

  nota(texto: string) {
    const row = this.ws.getRow(this.r++);
    row.getCell(1).value = texto;
    row.getCell(1).font = { italic: true, size: 9, color: { argb: COR.apagado } };
  }

  /** `fmts` alinha cada título com a coluna: texto à esquerda, número à direita. */
  cabecalho(nomes: string[], fmts: Fmt[] = []) {
    const row = this.ws.getRow(this.r++);
    nomes.forEach((nome, i) => {
      const cell = row.getCell(i + 1);
      cell.value = nome;
      cell.font = { bold: true, size: 10, color: { argb: COR.texto } };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: COR.cabecalho } };
      cell.border = { bottom: { style: 'thin', color: { argb: COR.borda } } };
      cell.alignment = {
        vertical: 'middle',
        horizontal: i === 0 || fmts[i] === 'txt' ? 'left' : 'right',
        wrapText: true,
      };
    });
  }

  linha(valores: Valor[], fmts: Fmt[], opts: { total?: boolean; esquerda?: number[] } = {}) {
    const row = this.ws.getRow(this.r++);
    valores.forEach((v, i) => {
      const cell = row.getCell(i + 1);
      const fmt = fmts[i] ?? 'txt';
      // Sem dado numérico: um traço, nunca um zero inventado.
      cell.value = v === null && fmt !== 'txt' ? '—' : v;
      if (typeof v === 'number' && fmt !== 'txt') cell.numFmt = FMT[fmt];
      const esquerda = i === 0 || fmt === 'txt' || opts.esquerda?.includes(i);
      cell.alignment = {
        vertical: 'top',
        horizontal: esquerda ? 'left' : 'right',
        // O rótulo do total não quebra: passa por cima das células vazias ao lado.
        wrapText: fmt === 'txt' && !opts.total,
      };
      cell.font = { size: 10, bold: opts.total === true, color: { argb: COR.texto } };
      cell.border = { bottom: { style: 'hair', color: { argb: COR.borda } } };
      if (opts.total) {
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: COR.total } };
        cell.border = { top: { style: 'thin', color: { argb: COR.dourado } } };
      }
    });
  }

  vazio() {
    const row = this.ws.getRow(this.r++);
    row.getCell(1).value = SEM_DADOS;
    row.getCell(1).font = { italic: true, size: 10, color: { argb: COR.apagado } };
  }
}

function prepararAba(ws: ExcelJS.Worksheet, larguras: number[], paisagem = false) {
  ws.columns = larguras.map((width) => ({ width }));
  ws.views = [{ showGridLines: false }];
  ws.pageSetup = {
    paperSize: 9,
    orientation: paisagem ? 'landscape' : 'portrait',
    fitToPage: true,
    fitToWidth: 1,
    fitToHeight: 0,
    margins: { left: 0.5, right: 0.5, top: 0.6, bottom: 0.6, header: 0.3, footer: 0.3 },
  };
  ws.headerFooter = { oddFooter: '&LNPAC Corporation&RPágina &P de &N' };
}

const nomeDaAba = (nome: string, usados: Set<string>) => {
  const base =
    nome
      .replace(/[\\/?*[\]:]/g, ' ')
      .trim()
      .slice(0, 28) || 'SDR';
  let nomeFinal = base;
  for (let i = 2; usados.has(nomeFinal.toLowerCase()); i += 1) nomeFinal = `${base} (${i})`;
  usados.add(nomeFinal.toLowerCase());
  return nomeFinal;
};

/** Aba do relatório de um SDR, com os blocos do pedido e os ganhos. */
function abaDoSdr(wb: ExcelJS.Workbook, nome: string, d: SdrData, meta: MetaRelatorio) {
  const ws = wb.addWorksheet(nome);
  prepararAba(ws, [36, 14, 14, 16, 16, 14, 16, 16]);
  const f = new Folha(ws, 8);
  f.titulo(`Relatório do SDR — ${d.sdr.name}`, [
    periodoTexto(meta),
    `Gerado em ${dataBr(meta.geradoEm, true)} por ${meta.geradoPor}`,
  ]);

  f.secao('1. Resumo geral');
  f.cabecalho(['Indicador', 'Valor']);
  f.linha(['Leads recebidos', d.resumo.leads], ['txt', 'int']);
  f.linha(['Agendamentos', d.resumo.meetings], ['txt', 'int']);
  f.linha(['Reuniões realizadas', d.resumo.done], ['txt', 'int']);
  f.linha(['Vendas', d.resumo.sales], ['txt', 'int']);
  f.linha(['No-shows', d.resumo.noShow], ['txt', 'int']);
  f.linha(
    ['Comparecimento', d.resumo.attendance ?? SEM_DADOS],
    ['txt', d.resumo.attendance === null ? 'txt' : 'pct'],
  );

  f.secao('2. Ganhos do período (o que o SDR recebe)');
  f.cabecalho(['Item', 'Quantidade', 'Valor unitário', 'Total']);
  for (const p of d.ganhos.porPerfil)
    f.linha(
      [
        `Reuniões realizadas ${TIER_LABELS[p.tier]}`,
        p.done,
        reais(MEETING_VALUE_CENTS[p.tier]),
        reais(p.cents),
      ],
      ['txt', 'int', 'brl', 'brl'],
    );
  f.linha(
    ['Renda extra das vendas', d.ganhos.vendas, null, reais(d.ganhos.rendaExtraCents)],
    ['txt', 'int', 'txt', 'brl'],
  );
  f.linha(
    ['Total a receber', null, null, reais(d.ganhos.totalCents)],
    ['txt', 'txt', 'txt', 'brl'],
    {
      total: true,
    },
  );

  f.secao('3. Leads por perfil');
  const totalLeads = d.resumo.leads;
  f.cabecalho(['Perfil', 'Leads', '% do total']);
  for (const t of Object.keys(TIER_LABELS) as Tier[])
    f.linha([TIER_LABELS[t], d.perfis[t], fracao(d.perfis[t], totalLeads)], ['txt', 'int', 'pct']);
  f.linha(['Total', totalLeads, fracao(totalLeads, totalLeads)], ['txt', 'int', 'pct'], {
    total: true,
  });

  f.secao('4. Origem dos agendamentos');
  const ag = d.origem.direct + d.origem.follow;
  f.cabecalho(['Origem', 'Agendamentos', '% do total']);
  f.linha(['Direto', d.origem.direct, fracao(d.origem.direct, ag)], ['txt', 'int', 'pct']);
  f.linha(['Follow-up', d.origem.follow, fracao(d.origem.follow, ag)], ['txt', 'int', 'pct']);
  f.linha(['Total', ag, fracao(ag, ag)], ['txt', 'int', 'pct'], { total: true });

  f.secao('5. Reuniões e comparecimento');
  const r = d.reunioes;
  f.cabecalho(['Indicador', 'Valor']);
  f.linha(['Agendamentos', r.meetings], ['txt', 'int']);
  f.linha(['Reuniões realizadas', r.done], ['txt', 'int']);
  f.linha(['No-shows', r.noShow], ['txt', 'int']);
  f.linha(['Remarcações', r.rescheduled], ['txt', 'int']);
  f.linha(['Cancelamentos', r.canceled], ['txt', 'int']);
  f.linha(['Pendentes', r.pending], ['txt', 'int']);
  f.linha(
    ['Comparecimento', r.attendance ?? SEM_DADOS],
    ['txt', r.attendance === null ? 'txt' : 'pct'],
  );
  f.linha(
    ['Taxa de no-show', r.noShowRate ?? SEM_DADOS],
    ['txt', r.noShowRate === null ? 'txt' : 'pct'],
  );

  f.secao('6. Vendas por produto');
  const vendas = d.produtos.reduce((a, p) => a + p.sales, 0);
  const registradas = d.produtos.reduce((a, p) => a + p.registered, 0);
  f.cabecalho(['Produto', 'Vendas', '% das vendas', 'Já registradas pelo closer']);
  if (d.produtos.length === 0) f.vazio();
  for (const p of d.produtos)
    f.linha([p.name, p.sales, fracao(p.sales, vendas), p.registered], ['txt', 'int', 'pct', 'int']);
  f.linha(['Total', vendas, fracao(vendas, vendas), registradas], ['txt', 'int', 'pct', 'int'], {
    total: true,
  });

  let n = 7;
  if (d.financeiro) {
    const fi = d.financeiro;
    f.secao(`${n++}. Resumo financeiro`);
    f.cabecalho(['Indicador', 'Valor']);
    f.linha(['Faturamento contratado', reais(fi.contractedCents)], ['txt', 'brl']);
    f.linha(['Recebido no período', reais(fi.receivedCents)], ['txt', 'brl']);
    f.linha(
      ['Ticket médio', fi.ticketCents === null ? SEM_DADOS : reais(fi.ticketCents)],
      ['txt', fi.ticketCents === null ? 'txt' : 'brl'],
    );
    f.linha(['Descontos concedidos', reais(fi.discountCents)], ['txt', 'brl']);
    f.linha(['Vendas com desconto', fi.discounted], ['txt', 'int']);
    f.linha(['Vendas registradas pelo closer', fi.registered], ['txt', 'int']);
    f.linha(['Vendas estornadas', fi.reversed], ['txt', 'int']);
    f.nota('Desconto = preço de tabela do produto no dia da venda menos o valor fechado.');
  }

  f.secao(`${n++}. Desempenho por closer`);
  const comFaturamento = d.financeiro !== undefined;
  f.cabecalho([
    'Closer',
    'Agendamentos',
    'Realizadas',
    'No-shows',
    'Vendas',
    'Conversão',
    ...(comFaturamento ? ['Faturamento'] : []),
  ]);
  const fmtCloser: Fmt[] = ['txt', 'int', 'int', 'int', 'int', 'pct', 'brl'];
  if (d.closers.length === 0) f.vazio();
  for (const c of d.closers)
    f.linha(
      [
        c.name,
        c.meetings,
        c.done,
        c.noShow,
        c.sales,
        fracao(c.sales, c.done),
        ...(comFaturamento ? [reais(c.soldCents ?? 0)] : []),
      ],
      fmtCloser,
    );
  const soma = (k: 'meetings' | 'done' | 'noShow' | 'sales') =>
    d.closers.reduce((a, c) => a + c[k], 0);
  f.linha(
    [
      'Total',
      soma('meetings'),
      soma('done'),
      soma('noShow'),
      soma('sales'),
      fracao(soma('sales'), soma('done')),
      ...(comFaturamento ? [reais(d.closers.reduce((a, c) => a + (c.soldCents ?? 0), 0))] : []),
    ],
    fmtCloser,
    { total: true },
  );
  f.nota('Conversão = vendas ÷ reuniões realizadas.');

  f.secao(`${n++}. Conversão por perfil`);
  f.nota(
    'Dos leads recebidos no período, quantos agendaram, fizeram a reunião e compraram até hoje.',
  );
  f.cabecalho(['Perfil', 'Leads', 'Agendaram', '%', 'Fizeram a reunião', '%', 'Compraram', '%']);
  const fmtConv: Fmt[] = ['txt', 'int', 'int', 'pct', 'int', 'pct', 'int', 'pct'];
  const conv = (
    rotulo: string,
    c: { leads: number; scheduled: number; done: number; bought: number },
    total = false,
  ) =>
    f.linha(
      [
        rotulo,
        c.leads,
        c.scheduled,
        fracao(c.scheduled, c.leads),
        c.done,
        fracao(c.done, c.leads),
        c.bought,
        fracao(c.bought, c.leads),
      ],
      fmtConv,
      { total },
    );
  for (const c of d.conversao) conv(TIER_LABELS[c.tier], c);
  const somaConv = (k: 'leads' | 'scheduled' | 'done' | 'bought') =>
    d.conversao.reduce((a, c) => a + c[k], 0);
  conv(
    'Total',
    {
      leads: somaConv('leads'),
      scheduled: somaConv('scheduled'),
      done: somaConv('done'),
      bought: somaConv('bought'),
    },
    true,
  );

  f.secao('Como o valor é calculado');
  const unit = (t: Tier) =>
    `${TIER_LABELS[t]} R$ ${(MEETING_VALUE_CENTS[t] / 100).toFixed(2).replace('.', ',')}`;
  f.nota(
    `Reunião realizada: ${(Object.keys(TIER_LABELS) as Tier[]).map(unit).join(' · ')}, pelo perfil atual do lead.`,
  );
  f.nota('Conta só a primeira reunião realizada de cada lead, no dia da reunião.');
  f.nota(
    'Reunião e venda em que o SDR foi o closer do próprio lead contam nos números, mas não entram no valor.',
  );
  f.nota('Renda extra: o valor do produto no dia em que o SDR marcou a venda (Admin → Produtos).');
  f.nota(
    'Venda no boleto, estornada ou que saiu da Venda Fechada não conta. A aba "Conferência dos ganhos" mostra linha a linha.',
  );
}

const RESULTADO: Record<ConfReuniao['outcome'], string> = {
  DONE: 'Realizada',
  NO_SHOW: 'No-show',
  RESCHEDULED: 'Remarcada',
};

/** Conferência dos ganhos: uma linha por reunião e por venda; com `comSdr`, a primeira coluna é o SDR (equipe). */
function abaConferencia(
  wb: ExcelJS.Workbook,
  titulo: string,
  dados: SdrData[],
  meta: MetaRelatorio,
  comSdr: boolean,
) {
  const ws = wb.addWorksheet('Conferência dos ganhos');
  const larguras = [14, 26, 18, 16, 14, 14, 40, 14];
  prepararAba(ws, comSdr ? [16, ...larguras] : larguras, true);
  const cols = comSdr ? 9 : 8;
  const f = new Folha(ws, cols);
  f.titulo(titulo, [
    periodoTexto(meta),
    'Cada reunião e cada venda do período, e se entrou no valor a receber.',
  ]);
  const sdrCol = (d: SdrData) => (comSdr ? [d.sdr.name] : []);
  const fmtLinha: Fmt[] = [
    ...(comSdr ? (['txt'] as Fmt[]) : []),
    'txt',
    'txt',
    'txt',
    'txt',
    'txt',
    'txt',
    'txt',
    'brl',
  ];
  // Total: o rótulo na primeira coluna e o valor na última; o meio vazio deixa o rótulo passar por cima.
  const total = (rotulo: string, cents: number) =>
    f.linha([rotulo, ...Array<null>(cols - 2).fill(null), reais(cents)], fmtLinha, { total: true });

  f.secao('Reuniões');
  f.cabecalho(
    [
      ...(comSdr ? ['SDR'] : []),
      'Dia',
      'Lead',
      'Perfil',
      'Closer',
      'Resultado',
      'Entra no valor',
      'Motivo',
      'Valor',
    ],
    fmtLinha,
  );
  const reunioes = dados.flatMap((d) => d.conferencia.reunioes.map((x) => ({ d, x })));
  if (reunioes.length === 0) f.vazio();
  for (const { d, x } of reunioes)
    f.linha(
      [
        ...sdrCol(d),
        diaHora(x.at),
        x.lead,
        TIER_LABELS[x.tier],
        x.closer ?? '—',
        RESULTADO[x.outcome],
        x.conta ? 'Sim' : 'Não',
        x.motivo ?? '',
        reais(x.cents),
      ],
      fmtLinha,
    );
  const totalReunioes = dados.reduce((a, d) => a + d.ganhos.reunioesCents, 0);
  total('Total das reuniões', totalReunioes);

  f.secao('Vendas (renda extra)');
  f.cabecalho(
    [
      ...(comSdr ? ['SDR'] : []),
      'Dia',
      'Lead',
      'Produto',
      'Closer',
      'Registrada pelo closer',
      'Entra no valor',
      'Situação',
      'Renda extra',
    ],
    fmtLinha,
  );
  const vendas: { d: SdrData; x: ConfVenda }[] = dados.flatMap((d) =>
    d.conferencia.vendas.map((x) => ({ d, x })),
  );
  if (vendas.length === 0) f.vazio();
  for (const { d, x } of vendas)
    f.linha(
      [
        ...sdrCol(d),
        diaHora(x.at),
        x.lead,
        x.product,
        x.closer ?? '—',
        x.registrada ? 'Sim' : 'Não',
        x.conta ? 'Sim' : 'Não',
        x.situacao,
        reais(x.cents),
      ],
      fmtLinha,
    );
  const totalExtra = dados.reduce((a, d) => a + d.ganhos.rendaExtraCents, 0);
  total('Total da renda extra', totalExtra);
  total('Total a receber', totalReunioes + totalExtra);
}

/** Planilha de um SDR: "Relatório" + "Conferência dos ganhos". */
export async function planilhaDoSdr(d: SdrData, meta: MetaRelatorio): Promise<Buffer> {
  const wb = novoLivro(meta);
  abaDoSdr(wb, 'Relatório', d, meta);
  abaConferencia(wb, `Conferência dos ganhos — ${d.sdr.name}`, [d], meta, false);
  return Buffer.from(await wb.xlsx.writeBuffer());
}

/** Planilha da equipe (5B): "Equipe" + uma aba por SDR + "Conferência dos ganhos" com a coluna SDR. */
export async function planilhaDaEquipe(dados: SdrData[], meta: MetaRelatorio): Promise<Buffer> {
  const wb = novoLivro(meta);
  const ws = wb.addWorksheet('Equipe');
  prepararAba(ws, [26, 10, 14, 12, 11, 15, 10, 16, 14, 16], true);
  const f = new Folha(ws, 10);
  f.titulo('Relatório da equipe de SDRs', [
    periodoTexto(meta),
    `Gerado em ${dataBr(meta.geradoEm, true)} por ${meta.geradoPor}`,
  ]);
  f.secao('Resumo por SDR');
  f.cabecalho([
    'SDR',
    'Leads',
    'Agendamentos',
    'Realizadas',
    'No-shows',
    'Comparecimento',
    'Vendas',
    'Valor das reuniões',
    'Renda extra',
    'Total a receber',
  ]);
  const fmts: Fmt[] = ['txt', 'int', 'int', 'int', 'int', 'pct', 'int', 'brl', 'brl', 'brl'];
  if (dados.length === 0) f.vazio();
  for (const d of dados)
    f.linha(
      [
        d.sdr.name,
        d.resumo.leads,
        d.resumo.meetings,
        d.resumo.done,
        d.resumo.noShow,
        d.resumo.attendance,
        d.resumo.sales,
        reais(d.ganhos.reunioesCents),
        reais(d.ganhos.rendaExtraCents),
        reais(d.ganhos.totalCents),
      ],
      fmts,
    );
  const soma = (fn: (d: SdrData) => number) => dados.reduce((a, d) => a + fn(d), 0);
  const done = soma((d) => d.resumo.done);
  const noShow = soma((d) => d.resumo.noShow);
  f.linha(
    [
      'Total',
      soma((d) => d.resumo.leads),
      soma((d) => d.resumo.meetings),
      done,
      noShow,
      fracao(done, done + noShow),
      soma((d) => d.resumo.sales),
      reais(soma((d) => d.ganhos.reunioesCents)),
      reais(soma((d) => d.ganhos.rendaExtraCents)),
      reais(soma((d) => d.ganhos.totalCents)),
    ],
    fmts,
    { total: true },
  );
  f.nota(
    'Cada SDR tem a própria aba com o relatório completo; a conferência linha a linha está na última aba.',
  );

  const usados = new Set(['equipe', 'conferência dos ganhos']);
  for (const d of dados) abaDoSdr(wb, nomeDaAba(d.sdr.name, usados), d, meta);
  abaConferencia(wb, 'Conferência dos ganhos — equipe', dados, meta, true);
  return Buffer.from(await wb.xlsx.writeBuffer());
}

function novoLivro(meta: MetaRelatorio) {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'NPAC Corporation';
  wb.created = meta.geradoEm;
  return wb;
}
