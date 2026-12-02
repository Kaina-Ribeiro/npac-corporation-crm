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
  somarSdrs,
  taxa,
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
