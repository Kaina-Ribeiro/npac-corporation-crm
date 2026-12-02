/**
 * Painel comercial (NPAC-97, 01/12/2026): as contas da planilha "CONTROLE COMERCIAL" do gestor,
 * calculadas das reuniões do CRM. Uma linha por reunião não cancelada, pela **data da reunião**.
 * Feita = a primeira realizada do lead (NPAC-83), dividida pela etapa atual dele em Ganho (Venda),
 * Agendou (Agendou Pagamento) e Perda (o resto): sempre `feitas = ganhos + perdas + agendou`.
 * Sem zod e sem importar nada: vai ao cliente por `@npac/shared/painel`, fora do barril (o JS de
 * `/leads` está no teto).
 */

/** Contagens de um recorte (o mês, um closer, uma origem). */
export type Contagem = {
  /** Todas as reuniões não canceladas do mês, também as que ainda vão acontecer. */
  marcadas: number;
  feitas: number;
  ganhos: number;
  perdas: number;
  agendou: number;
  reagendou: number;
  noShow: number;
};

/**
 * Um SDR num mês (Parte 3): as contagens das reuniões dos leads de que ele é o dono (`leads.sdr_id`), as
 * feitas pelo perfil atual do lead e o que ele recebe.
 */
export type SdrMes = Contagem & {
  p0: number;
  p1: number;
  p2: number;
  /** Valor das reuniões feitas: a mesma conta do Dashboard e do Excel do SDR (`meetingValue`). */
  aPagarCents: number;
  /** Renda extra das vendas marcadas no mês, sem o boleto (NPAC-96): a do balão do Dashboard. */
  rendaExtraCents: number;
};

export type PainelDTO = {
  /** 'AAAA-MM'. */
  mes: string;
  mesAnterior: string;
  resumo: { atual: Contagem; anterior: Contagem };
  porCloser: (Contagem & { id: string; name: string })[];
  /** Quem teve reunião ou renda extra no mês ou no anterior; o maior número de ganhos primeiro. */
  porSdr: { id: string; name: string; atual: SdrMes; anterior: SdrMes }[];
  /** `origem` = chave de `LEAD_SOURCE_LABELS`. */
  porOrigem: (Contagem & { origem: string })[];
  /** P0, P1, P2 e DESCOBRINDO, nesta ordem, sempre as quatro linhas. */
  porPerfil: { perfil: string; feitas: number; ganhos: number }[];
  /** Conferência: reuniões passadas sem resultado e realizadas repetidas do mesmo lead. */
  conferencia: { semResultado: number; repetidas: number };
  /** Meta de ganhos do mês (Parte 4); sem meta, `ganhos` nulo e `version` 0. */
  meta: MetaDoMes;
  /** O dia de hoje em Brasília ('AAAA-MM-DD'), para os dias restantes e o ritmo. */
  hoje: string;
};

/** A meta gravada (`comercial_metas`): uma por mês, da equipe (6A). `version` vai no próximo PUT. */
export type MetaDoMes = { ganhos: number | null; version: number };

/** Pontos-base (1640 = 16,4%); `null` quando o divisor é zero (a tela mostra "-"). */
export function taxa(parte: number, todo: number): number | null {
  return todo > 0 ? Math.round((10000 * parte) / todo) : null;
}

/** Pontos-base → "31,5%"; divisor zero (`null`) → "-", nunca "0%". */
export const pct = (bps: number | null) =>
  bps === null ? '-' : `${(bps / 100).toFixed(1).replace('.', ',')}%`;

/** % No Show (no show ÷ marcadas), resposta 4A. */
export const noShow = (c: Contagem) => taxa(c.noShow, c.marcadas);
/** % Conversão (ganhos ÷ feitas). */
export const conversao = (c: Contagem) => taxa(c.ganhos, c.feitas);
export const feitasPorMarcadas = (c: Contagem) => taxa(c.feitas, c.marcadas);
export const ganhosPorMarcadas = (c: Contagem) => taxa(c.ganhos, c.marcadas);
/** Conversão fechada: ganhos ÷ (ganhos + perdas), sem quem ainda vai pagar. */
export const conversaoFechada = (c: Contagem) => taxa(c.ganhos, c.ganhos + c.perdas);

/**
 * Mês analisado × mês anterior: "+12", "-15", "0". Com `pp` os dois lados são taxas em pontos-base
 * e a diferença sai em pontos percentuais ("+6,8 pp"). `null` de um dos lados devolve "-".
 */
export function variacao(atual: number | null, anterior: number | null, pp = false): string {
  if (atual === null || anterior === null) return '-';
  const dif = atual - anterior;
  if (!pp) return dif > 0 ? `+${dif}` : String(dif);
  // Décimos de ponto percentual, arredondados longe do zero dos dois lados.
  const decimos = Math.round(Math.abs(dif) / 10);
  const sinal = decimos === 0 ? '' : dif > 0 ? '+' : '-';
  return `${sinal}${Math.floor(decimos / 10)},${decimos % 10} pp`;
}

const CAMPOS_SDR = [
  'marcadas',
  'feitas',
  'ganhos',
  'perdas',
  'agendou',
  'reagendou',
  'noShow',
  'p0',
  'p1',
  'p2',
  'aPagarCents',
  'rendaExtraCents',
] as const satisfies readonly (keyof SdrMes)[];

/** A linha Total do Por SDR. */
export function somarSdrs(linhas: readonly SdrMes[]): SdrMes {
  const t = Object.fromEntries(CAMPOS_SDR.map((k) => [k, 0])) as SdrMes;
  for (const l of linhas) for (const k of CAMPOS_SDR) t[k] += l[k];
  return t;
}

/** Custo do SDR por venda (7B): (a pagar + renda extra) ÷ ganhos, em centavos; `null` sem ganho. */
export function custoPorVenda(s: SdrMes): number | null {
  return s.ganhos > 0 ? Math.round((s.aPagarCents + s.rendaExtraCents) / s.ganhos) : null;
}

/** Participação nas vendas: ganhos do SDR ÷ ganhos de todos os SDRs (`total` = `somarSdrs`). */
export const participacao = (s: SdrMes, total: SdrMes) => taxa(s.ganhos, total.ganhos);

/** Centavos → "R$ 43,00"; `null` (divisor zero) → "-". */
export function brl(cents: number | null): string {
  if (cents === null) return '-';
  return new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(cents / 100);
}

export type Situacao = 'Defina a meta' | 'No caminho' | 'Atrasado';
export type RitmoDoMes = {
  meta: number | null;
  ganhos: number;
  faltam: number;
  /** Pontos-base; `null` sem meta (a tela mostra "-"). */
  pctMeta: number | null;
  /** Hoje conta como restante; mês fechado = 0 (a tela mostra "-"). */
  diasRestantes: number;
  /** Ganhos por dia, sem arredondar: a tela mostra com `umaCasa`. */
  ritmoNecessario: number;
  ritmoAtual: number;
  projecao: number;
  situacao: Situacao;
};

const diasDoMes = (mes: string) =>
  new Date(Date.UTC(Number(mes.slice(0, 4)), Number(mes.slice(5, 7)), 0)).getUTCDate();

/**
 * Meta e ritmo do mês (Parte 4): as fórmulas da planilha, lidas em 02/12/2026. `hoje` ('AAAA-MM-DD',
 * Brasília) conta como dia restante, então no dia 1º o ritmo atual e a projeção são 0. A projeção usa o
 * ritmo atual sem arredondar. Sem meta, as contas seguem com 0, como a célula vazia de lá.
 */
export function ritmoDoMes({
  meta,
  ganhos,
  mes,
  hoje,
}: {
  meta: number | null;
  ganhos: number;
  mes: string;
  hoje: string;
}): RitmoDoMes {
  const dias = diasDoMes(mes);
  const mesDeHoje = hoje.slice(0, 7);
  const diasRestantes =
    mesDeHoje > mes ? 0 : mesDeHoje < mes ? dias : dias - Number(hoje.slice(8, 10)) + 1;
  const passados = dias - diasRestantes;
  const faltam = Math.max(0, (meta ?? 0) - ganhos);
  const projecao = passados > 0 ? Math.round((ganhos * dias) / passados) : 0;
  return {
    meta,
    ganhos,
    faltam,
    pctMeta: taxa(ganhos, meta ?? 0),
    diasRestantes,
    ritmoNecessario: diasRestantes > 0 ? faltam / diasRestantes : 0,
    ritmoAtual: passados > 0 ? ganhos / passados : 0,
    projecao,
    situacao: meta === null ? 'Defina a meta' : projecao >= meta ? 'No caminho' : 'Atrasado',
  };
}

/** Ritmo com uma casa e vírgula: 1,3666… → "1,4". */
export const umaCasa = (n: number) => (Math.round(n * 10) / 10).toFixed(1).replace('.', ',');
