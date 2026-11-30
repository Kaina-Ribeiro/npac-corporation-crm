import { MES_RE } from '@npac/shared/dashboard-mes';

/** Atalhos de período do Dashboard (dias de Brasília); o servidor usa para já buscar filtrado. */
export type Preset = 'TODAY' | 'WEEK' | 'MONTH';

/** Período do Dashboard: um atalho ou um mês já fechado 'AAAA-MM' (NPAC-88). */
export type Periodo = Preset | (string & {});

const spDate = (d: Date) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(d);

/** Filtros do relatório para cada atalho de período do dashboard. */
export function presetFilters(p: Preset, now = new Date()): Record<string, string> {
  if (p !== 'WEEK') return { period: p };
  return {
    period: 'RANGE',
    from: spDate(new Date(now.getTime() - 6 * 86_400_000)),
    to: spDate(now),
  };
}

/** Mês já fechado escolhido em "Outro mês" (NPAC-88). */
export const mesFechado = (p: Periodo) => MES_RE.test(p);

/** Filtros da busca: o mês fechado vai como `month` do período do mês (o mês inteiro). */
export function periodFilters(p: Periodo, now = new Date()): Record<string, string> {
  return mesFechado(p) ? { period: 'MONTH', month: p } : presetFilters(p as Preset, now);
}

/**
 * O que o cookie do Dashboard guarda: Hoje ou 7 dias (o mês atual é o padrão e não grava) ou o
 * mês fechado com o dia de Brasília em que foi escolhido, que só vale nesse dia (2A).
 */
export function periodPrefs(p: Periodo, hoje: string): Record<string, string> {
  if (mesFechado(p)) return { mes: p, dia: hoje };
  return p === 'MONTH' ? {} : { preset: p };
}
