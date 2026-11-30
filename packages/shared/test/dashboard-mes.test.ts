import { describe, expect, it } from 'vitest';
import {
  dashboardMesRules,
  mesesAnteriores,
  mesLembrado,
  mesPassado,
  rotuloMes,
  somarMes,
} from '../src/dashboard-mes.js';
import { oneOf, readPrefs, writePrefs } from '../src/screen-prefs.js';

// NPAC-88 (Igor, 30/11/2026, "1A, 2A"): o Dashboard escolhe um mês do passado. A lista vai até o
// primeiro mês com dado no CRM (1A) e o mês escolhido só vale no mesmo dia de Brasília (2A).
const HOJE = '2026-11-30';

describe('somarMes', () => {
  it('anda e volta meses, atravessando o ano', () => {
    expect(somarMes('2026-11', -1)).toBe('2026-10');
    expect(somarMes('2026-01', -1)).toBe('2025-12');
    expect(somarMes('2025-12', 1)).toBe('2026-01');
    expect(somarMes('2026-03', -14)).toBe('2025-01');
  });
});

describe('mesPassado', () => {
  it('só mês válido e anterior ao mês de hoje', () => {
    expect(mesPassado('2026-10', HOJE)).toBe(true);
    expect(mesPassado('2025-12', HOJE)).toBe(true);
    expect(mesPassado('2026-11', HOJE)).toBe(false);
    expect(mesPassado('2026-12', HOJE)).toBe(false);
    expect(mesPassado('2026-13', HOJE)).toBe(false);
    expect(mesPassado('2026-1', HOJE)).toBe(false);
    expect(mesPassado('outubro', HOJE)).toBe(false);
  });
});

describe('rotuloMes', () => {
  it('nome do mês no ano de hoje; com o ano nos outros', () => {
    expect(rotuloMes('2026-10', HOJE)).toBe('Outubro');
    expect(rotuloMes('2026-01', HOJE)).toBe('Janeiro');
    expect(rotuloMes('2025-12', HOJE)).toBe('Dezembro de 2025');
  });
});

describe('mesesAnteriores (1A)', () => {
  it('do mês passado até o primeiro com dado, o mais recente primeiro', () => {
    expect(mesesAnteriores('2026-08', HOJE)).toEqual([
      { mes: '2026-10', rotulo: 'Outubro' },
      { mes: '2026-09', rotulo: 'Setembro' },
      { mes: '2026-08', rotulo: 'Agosto' },
    ]);
  });

  it('atravessa o ano com o ano no rótulo', () => {
    expect(mesesAnteriores('2025-11', '2026-02-10').map((m) => m.rotulo)).toEqual([
      'Janeiro',
      'Dezembro de 2025',
      'Novembro de 2025',
    ]);
  });

  it('sem dado antes do mês atual, a lista fica vazia', () => {
    expect(mesesAnteriores('2026-11', HOJE)).toEqual([]);
    expect(mesesAnteriores(null, HOJE)).toEqual([]);
    expect(mesesAnteriores('lixo', HOJE)).toEqual([]);
  });
});

describe('cookie do Dashboard (2A)', () => {
  const rules = dashboardMesRules({ preset: oneOf(['TODAY', 'WEEK']) });

  it('guarda o mês e o dia em que foi escolhido; recusa valor inválido', () => {
    const raw = writePrefs({ mes: '2026-10', dia: HOJE }, rules);
    expect(readPrefs(raw, rules)).toEqual({ mes: '2026-10', dia: HOJE });
    expect(readPrefs('mes=2026-13&dia=ontem&preset=YEAR', rules)).toEqual({});
    expect(readPrefs('preset=WEEK', rules)).toEqual({ preset: 'WEEK' });
  });

  it('o mês antigo só vale no mesmo dia de Brasília', () => {
    expect(mesLembrado({ mes: '2026-10', dia: HOJE }, HOJE)).toBe('2026-10');
    expect(mesLembrado({ mes: '2026-10', dia: '2026-11-29' }, HOJE)).toBeUndefined();
    expect(mesLembrado({ mes: '2026-10' }, HOJE)).toBeUndefined();
  });

  it('mês atual ou futuro no cookie não vale (o padrão já é o mês atual)', () => {
    expect(mesLembrado({ mes: '2026-11', dia: HOJE }, HOJE)).toBeUndefined();
    expect(mesLembrado({ mes: '2026-12', dia: HOJE }, HOJE)).toBeUndefined();
  });
});
