/**
 * Mês escolhido no Dashboard (NPAC-88, Igor 30/11/2026, "1A, 2A"): além de Hoje, 7 dias e o mês
 * atual, um mês já fechado. A lista vai até o primeiro mês com dado no CRM (1A) e o mês escolhido
 * só vale no mesmo dia de Brasília; no dia seguinte o Dashboard abre no mês atual (2A, como o mês
 * do Controle no Acompanhamento). Fora do `screen-prefs.ts` pelo peso do JS de `/leads` (o
 * empacotador não separa as exportações de um mesmo arquivo). Sem zod: vai ao cliente.
 */
import { isoDate, type PrefRules } from './screen-prefs.js';

/** 'AAAA-MM'. */
export const MES_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

/** 'AAAA-MM' do dia 'AAAA-MM-DD'. */
export const mesDoDia = (dia: string) => dia.slice(0, 7);

/** 'AAAA-MM' andado `n` meses (negativo volta). */
export function somarMes(mes: string, n: number): string {
  const [ano, m] = mes.split('-').map(Number);
  const total = ano! * 12 + (m! - 1) + n;
  return `${String(Math.floor(total / 12)).padStart(4, '0')}-${String((total % 12) + 1).padStart(2, '0')}`;
}

/** Mês válido e já fechado (antes do mês de `hoje`, dia de Brasília). */
export const mesPassado = (mes: string, hoje: string) => MES_RE.test(mes) && mes < mesDoDia(hoje);

const NOMES = [
  'Janeiro',
  'Fevereiro',
  'Março',
  'Abril',
  'Maio',
  'Junho',
  'Julho',
  'Agosto',
  'Setembro',
  'Outubro',
  'Novembro',
  'Dezembro',
];

/** "Outubro" no ano de hoje; "Dezembro de 2025" nos outros. */
export function rotuloMes(mes: string, hoje: string): string {
  const [ano, m] = mes.split('-');
  const nome = NOMES[Number(m) - 1] ?? mes;
  return ano === hoje.slice(0, 4) ? nome : `${nome} de ${ano}`;
}

/** Meses fechados, do mais recente ao `primeiro` com dado (1A); sem nenhum, lista vazia. */
export function mesesAnteriores(
  primeiro: string | null | undefined,
  hoje: string,
  max = 120,
): { mes: string; rotulo: string }[] {
  if (!primeiro || !MES_RE.test(primeiro)) return [];
  const out: { mes: string; rotulo: string }[] = [];
  for (
    let mes = somarMes(mesDoDia(hoje), -1);
    mes >= primeiro && out.length < max;
    mes = somarMes(mes, -1)
  )
    out.push({ mes, rotulo: rotuloMes(mes, hoje) });
  return out;
}

/** Cookie do Dashboard: as regras de antes + o mês escolhido e o dia em que foi escolhido. */
export function dashboardMesRules(base: PrefRules): PrefRules {
  return { ...base, mes: (v) => MES_RE.test(v), dia: isoDate };
}

/** O mês antigo lembrado vale só no mesmo dia de Brasília (2A); fora disso, nenhum. */
export function mesLembrado(saved: Record<string, string>, hoje: string): string | undefined {
  const { mes, dia } = saved;
  return mes && dia === hoje && mesPassado(mes, hoje) ? mes : undefined;
}
