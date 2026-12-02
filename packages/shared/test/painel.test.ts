import { describe, expect, it } from 'vitest';
import {
  brl,
  conversao,
  custoPorVenda,
  conversaoFechada,
  feitasPorMarcadas,
  ganhosPorMarcadas,
  noShow,
  participacao,
  ritmoDoMes,
  somarSdrs,
  taxa,
  umaCasa,
  variacao,
  type Contagem,
  type SdrMes,
} from '../src/painel.js';

// NPAC-97 (01/12/2026, "1B, 2A, 3B, 4A…"): as contas do painel comercial são as da planilha
// "CONTROLE COMERCIAL". Os números abaixo são os de novembro de lá: 183 marcadas, 130 feitas
// (41 ganhos + 49 perdas + 40 agendou), 23 reagendou e 30 no show.
const NOVEMBRO: Contagem = {
  marcadas: 183,
  feitas: 130,
  ganhos: 41,
  perdas: 49,
  agendou: 40,
  reagendou: 23,
  noShow: 30,
};
const VAZIO: Contagem = {
  marcadas: 0,
  feitas: 0,
  ganhos: 0,
  perdas: 0,
  agendou: 0,
  reagendou: 0,
  noShow: 0,
};

describe('taxa', () => {
  it('devolve pontos-base arredondados', () => {
    expect(taxa(30, 183)).toBe(1639);
    expect(taxa(41, 130)).toBe(3154);
    expect(taxa(0, 5)).toBe(0);
    expect(taxa(5, 5)).toBe(10000);
  });

  it('divisor zero não é 0%: é nulo (a tela mostra "-")', () => {
    expect(taxa(0, 0)).toBeNull();
    expect(taxa(3, 0)).toBeNull();
  });
});

describe('indicadores da planilha', () => {
  it('% No Show = no show ÷ marcadas (4A)', () => {
    expect(noShow(NOVEMBRO)).toBe(1639);
  });

  it('% Conversão = ganhos ÷ feitas', () => {
    expect(conversao(NOVEMBRO)).toBe(3154);
  });

  it('funil do Resumo Geral: feitas ÷ marcadas, ganhos ÷ marcadas e conversão fechada', () => {
    expect(feitasPorMarcadas(NOVEMBRO)).toBe(7104);
    expect(ganhosPorMarcadas(NOVEMBRO)).toBe(2240);
    expect(conversaoFechada(NOVEMBRO)).toBe(4556);
  });

  it('mês sem reunião: tudo nulo', () => {
    expect(noShow(VAZIO)).toBeNull();
    expect(conversao(VAZIO)).toBeNull();
    expect(feitasPorMarcadas(VAZIO)).toBeNull();
    expect(ganhosPorMarcadas(VAZIO)).toBeNull();
    expect(conversaoFechada(VAZIO)).toBeNull();
  });

  it('só agendou (nenhum ganho nem perda): conversão fechada nula, conversão 0', () => {
    const c = { ...VAZIO, marcadas: 2, feitas: 2, agendou: 2 };
    expect(conversaoFechada(c)).toBeNull();
    expect(conversao(c)).toBe(0);
  });
});

describe('variacao', () => {
  it('contagem: diferença simples com o sinal', () => {
    expect(variacao(183, 198)).toBe('-15');
    expect(variacao(40, 28)).toBe('+12');
    expect(variacao(7, 7)).toBe('0');
  });

  it('taxa: diferença em pontos percentuais, uma casa, com vírgula', () => {
    expect(variacao(1639, 960, true)).toBe('+6,8 pp');
    expect(variacao(960, 1639, true)).toBe('-6,8 pp');
    expect(variacao(3154, 3154, true)).toBe('0,0 pp');
    // Diferença que arredonda para zero não ganha sinal.
    expect(variacao(1004, 1000, true)).toBe('0,0 pp');
    expect(variacao(1000, 1004, true)).toBe('0,0 pp');
    expect(variacao(10000, 0, true)).toBe('+100,0 pp');
  });

  it('sem um dos lados (divisor zero), "-"', () => {
    expect(variacao(null, 5)).toBe('-');
    expect(variacao(5, null)).toBe('-');
    expect(variacao(null, null, true)).toBe('-');
  });
});

// Parte 3 (Igor 02/12/2026, "1B, 2A"; 7B): Por SDR. Custo do SDR por venda = (a pagar + renda extra) ÷ ganhos;
// Participação nas vendas = ganhos do SDR ÷ ganhos de todos os SDRs.
const sdr = (c: Partial<SdrMes>): SdrMes => ({
  ...VAZIO,
  p0: 0,
  p1: 0,
  p2: 0,
  aPagarCents: 0,
  rendaExtraCents: 0,
  ...c,
});

describe('Por SDR', () => {
  const ana = sdr({
    marcadas: 5,
    feitas: 3,
    ganhos: 1,
    perdas: 2,
    p0: 1,
    p1: 2,
    aPagarCents: 2300,
    rendaExtraCents: 2000,
  });
  const bia = sdr({
    marcadas: 4,
    feitas: 3,
    ganhos: 3,
    p1: 3,
    aPagarCents: 2100,
    rendaExtraCents: 900,
  });
  const caio = sdr({ marcadas: 2, feitas: 1, perdas: 1, noShow: 1, p2: 1, aPagarCents: 500 });

  it('custo por venda = (a pagar + renda extra) ÷ ganhos, em centavos', () => {
    expect(custoPorVenda(ana)).toBe(4300);
    expect(custoPorVenda(bia)).toBe(1000);
  });

  it('SDR com 0 ganhos: custo nulo e a tela mostra "-"', () => {
    expect(custoPorVenda(caio)).toBeNull();
    expect(brl(custoPorVenda(caio))).toBe('-');
    expect(brl(4300).replace(/\s/g, ' ')).toBe('R$ 43,00');
    expect(brl(0).replace(/\s/g, ' ')).toBe('R$ 0,00');
  });

  it('total: soma as contagens, as feitas por perfil e os valores', () => {
    const t = somarSdrs([ana, bia, caio]);
    expect(t).toEqual(
      sdr({
        marcadas: 11,
        feitas: 7,
        ganhos: 4,
        perdas: 3,
        noShow: 1,
        p0: 1,
        p1: 5,
        p2: 1,
        aPagarCents: 4900,
        rendaExtraCents: 2900,
      }),
    );
    expect(custoPorVenda(t)).toBe(1950);
    expect(somarSdrs([])).toEqual(sdr({}));
  });

  it('participação: ganhos do SDR ÷ ganhos de todos; a soma dá 100%', () => {
    const t = somarSdrs([ana, bia, caio]);
    const partes = [ana, bia, caio].map((s) => participacao(s, t));
    expect(partes).toEqual([2500, 7500, 0]);
    expect(partes.reduce<number>((a, b) => a + (b ?? 0), 0)).toBe(10000);
    expect(participacao(t, t)).toBe(10000);
  });

  it('sem nenhum ganho no mês: participação "-" para todos', () => {
    const t = somarSdrs([caio]);
    expect(participacao(caio, t)).toBeNull();
    expect(participacao(t, t)).toBeNull();
  });
});

// Parte 4: as fórmulas do bloco "7. Meta e ritmo do mês", lidas na planilha em 02/12/2026.
describe('meta e ritmo do mês', () => {
  const ritmo = (meta: number | null, ganhos: number, hoje: string, mes = '2026-11') =>
    ritmoDoMes({ meta, ganhos, mes, hoje });

  it('novembro fechado: os 9 valores da planilha', () => {
    const r = ritmo(70, 41, '2026-12-02');
    expect(r).toMatchObject({
      meta: 70,
      ganhos: 41,
      faltam: 29,
      pctMeta: 5857,
      diasRestantes: 0,
      ritmoNecessario: 0,
      projecao: 41,
      situacao: 'Atrasado',
    });
    expect(umaCasa(r.ritmoNecessario)).toBe('0,0');
    expect(umaCasa(r.ritmoAtual)).toBe('1,4');
  });

  it('dia 1: hoje conta como restante, então o ritmo atual e a projeção são 0', () => {
    const r = ritmo(70, 2, '2026-11-01');
    expect(r.diasRestantes).toBe(30);
    expect(r.ritmoAtual).toBe(0);
    expect(r.projecao).toBe(0);
    expect(umaCasa(r.ritmoNecessario)).toBe('2,3'); // 68 ÷ 30
    expect(r.situacao).toBe('Atrasado');
  });

  it('dia 10 de 30: 9 dias passados e 21 restantes', () => {
    const r = ritmo(70, 18, '2026-11-10');
    expect(r.diasRestantes).toBe(21);
    expect(r.ritmoAtual).toBe(2); // 18 ÷ 9
    expect(umaCasa(r.ritmoNecessario)).toBe('2,5'); // 52 ÷ 21
    expect(r.projecao).toBe(60);
    expect(r.situacao).toBe('Atrasado');
  });

  it('último dia de um mês de 30: falta 1 dia', () => {
    const r = ritmo(70, 41, '2026-11-30');
    expect(r.diasRestantes).toBe(1);
    expect(r.ritmoNecessario).toBe(29);
    expect(umaCasa(r.ritmoAtual)).toBe('1,4'); // 41 ÷ 29
    expect(r.projecao).toBe(42); // 1,4137… × 30 = 42,4: o ritmo entra sem arredondar
  });

  it('o primeiro dia do mês seguinte já fecha o mês', () => {
    expect(ritmo(70, 41, '2026-12-01').diasRestantes).toBe(0);
  });

  it('projeção igual à meta já é "No caminho"', () => {
    expect(ritmo(60, 18, '2026-11-10').situacao).toBe('No caminho');
    expect(ritmo(61, 18, '2026-11-10').situacao).toBe('Atrasado');
  });

  it('mês futuro: todos os dias restantes, sem ritmo e sem projeção', () => {
    const r = ritmo(62, 0, '2026-11-20', '2026-12');
    expect(r).toMatchObject({
      faltam: 62,
      pctMeta: 0,
      diasRestantes: 31,
      ritmoNecessario: 2,
      ritmoAtual: 0,
      projecao: 0,
      situacao: 'Atrasado',
    });
  });

  it('sem meta: "Defina a meta", % "-" e faltam 0; o ritmo e a projeção seguem', () => {
    const r = ritmo(null, 18, '2026-11-10');
    expect(r).toMatchObject({
      meta: null,
      faltam: 0,
      pctMeta: null,
      ritmoNecessario: 0,
      ritmoAtual: 2,
      projecao: 60,
      situacao: 'Defina a meta',
    });
  });

  it('meta batida: faltam 0, passa de 100% e "No caminho"', () => {
    const r = ritmo(40, 50, '2026-11-20');
    expect(r).toMatchObject({
      faltam: 0,
      pctMeta: 12500,
      ritmoNecessario: 0,
      situacao: 'No caminho',
    });
  });

  it('fevereiro bissexto e dezembro (virada do ano) têm os dias certos', () => {
    expect(ritmo(10, 0, '2028-02-01', '2028-02').diasRestantes).toBe(29);
    expect(ritmo(10, 0, '2026-12-31', '2026-12').diasRestantes).toBe(1);
    expect(ritmo(10, 0, '2027-01-01', '2026-12').diasRestantes).toBe(0);
  });

  it('uma casa, com vírgula, arredondada para cima no meio', () => {
    expect([0, 0.04, 0.05, 0.15, 2, 12.34].map(umaCasa)).toEqual([
      '0,0',
      '0,0',
      '0,1',
      '0,2',
      '2,0',
      '12,3',
    ]);
  });
});
