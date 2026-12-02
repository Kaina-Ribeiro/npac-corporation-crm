import { BadRequestException, ConflictException } from '@nestjs/common';
import { comercialMetas, type Tx } from '@npac/db';
import { LEAD_SOURCES, spDayRange, TIERS } from '@npac/shared';
import { somarMes } from '@npac/shared/dashboard-mes';
import type { Contagem, MetaDoMes, PainelDTO, SdrMes } from '@npac/shared/painel';
import { brasiliaDay } from '@npac/shared/screen-prefs';
import { and, eq, sql } from 'drizzle-orm';
import { sdrSaleBonus, valorReunioesPorSdr } from './reports.service.js';

/**
 * Painel comercial (NPAC-97): as contas da planilha "CONTROLE COMERCIAL" sobre as reuniões do CRM.
 * Consulta própria, fora da busca de Relatórios (`reports.service.ts`, travada byte a byte): aqui a
 * reunião conta pela **data dela** (`scheduled_at`), no mês inteiro de Brasília, contra o mês
 * anterior inteiro. Só contagens e nomes da equipe: nenhum dado de lead sai daqui.
 */

/** O mês pedido ou, sem ele, o atual de Brasília. Mês futuro: 400, como a busca de Relatórios. */
export function mesDoPainel(month: string | undefined, agora: Date): string {
  const atual = brasiliaDay(agora).slice(0, 7);
  if (month && month > atual) throw new BadRequestException('Escolha um mês que já passou');
  return month ?? atual;
}

/** 00:00 de Brasília do dia 1º do mês 'AAAA-MM'. */
const inicio = (mes: string) => spDayRange(new Date(`${mes}-01T12:00:00Z`)).start.toISOString();

const CAMPOS = [
  'marcadas',
  'feitas',
  'ganhos',
  'perdas',
  'agendou',
  'reagendou',
  'noShow',
] as const satisfies readonly (keyof Contagem)[];

type Linha = Record<
  (typeof CAMPOS)[number] | 'semResultado' | 'repetidas' | 'p0' | 'p1' | 'p2',
  unknown
> & {
  /**
   * Qual recorte: 7 = o mês ou por SDR, 3 = por closer, 5 = por origem, 6 = por perfil (`grouping`);
   * `gs` = 0 só na linha por SDR.
   */
  g: number;
  gs: number;
  atual: boolean;
  closerId: string | null;
  closerName: string | null;
  origem: string | null;
  perfil: string | null;
  sdrId: string | null;
  sdrName: string | null;
};

function inteiro(v: unknown): number {
  const n = Number(v ?? 0);
  if (!Number.isSafeInteger(n)) throw new BadRequestException('Total fora do limite suportado');
  return n;
}
const contagem = (l?: Linha): Contagem =>
  Object.fromEntries(CAMPOS.map((k) => [k, inteiro(l?.[k])])) as Contagem;
/** A mais marcada primeiro; no empate, a ordem pedida (nome ou lista de origens). */
const porMarcadas =
  <T extends Contagem>(desempate: (a: T, b: T) => number) =>
  (a: T, b: T) =>
    b.marcadas - a.marcadas || desempate(a, b);

/**
 * Uma consulta: `r` classifica cada reunião não cancelada do mês e do mês anterior num grupo e os
 * blocos saem de `count(*) filter(...)` por recorte (`grouping sets`). Sem função por linha.
 *
 * Feita = realizada e a primeira realizada do lead (por horário e id, em qualquer mês, NPAC-83);
 * as outras realizadas são "repetidas": contam em Marcadas e na Conferência. A feita se divide pela
 * etapa **atual** do lead: Ganho = Venda, Agendou = Agendou Pagamento, Perda = qualquer outra.
 */
export async function painelDados(tx: Tx, mes: string, agora: Date): Promise<PainelDTO> {
  const mesAnterior = somarMes(mes, -1);
  const de = inicio(mesAnterior);
  const meio = inicio(mes);
  const ate = inicio(somarMes(mes, 1));
  const linhas = await tx.execute<Linha>(sql`
    with janela as(
      select m.id,m.lead_id,m.closer_id,m.sdr_id,m.scheduled_at,m.outcome,l.source::text as origem,l.tier::text as perfil,s.key as etapa
      from meetings m join leads l on l.id=m.lead_id join pipeline_stages s on s.id=l.stage_id
      where m.canceled_at is null and l.deleted_at is null
        and m.scheduled_at>=${de}::timestamptz and m.scheduled_at<${ate}::timestamptz),
    first_done as(
      select distinct on (m.lead_id) m.id from meetings m
      where m.lead_id in(select lead_id from janela where outcome='DONE') and m.canceled_at is null and m.outcome='DONE'
      order by m.lead_id,m.scheduled_at,m.id),
    r as(
      select j.closer_id,j.sdr_id,j.origem,j.perfil,j.etapa,j.scheduled_at>=${meio}::timestamptz as atual,
        case when j.outcome='DONE' and f.id is not null then 'FEITA'
          when j.outcome='DONE' then 'REPETIDA'
          when j.outcome='NO_SHOW' then 'NO_SHOW'
          when j.outcome='RESCHEDULED' then 'REAGENDOU'
          when j.scheduled_at<${agora.toISOString()}::timestamptz then 'SEM_RESULTADO'
          else 'FUTURA' end as grupo
      from janela j left join first_done f on f.id=j.id),
    x as(
      select grouping(closer_id,origem,perfil)::int as g,grouping(sdr_id)::int as gs,atual,closer_id,sdr_id,origem,perfil,
        count(*) as marcadas,
        count(*) filter(where grupo='FEITA') as feitas,
        count(*) filter(where grupo='FEITA' and etapa='VENDA') as ganhos,
        count(*) filter(where grupo='FEITA' and etapa='AGENDOU_PAGAMENTO') as agendou,
        count(*) filter(where grupo='FEITA' and etapa not in('VENDA','AGENDOU_PAGAMENTO')) as perdas,
        count(*) filter(where grupo='REAGENDOU') as reagendou,
        count(*) filter(where grupo='NO_SHOW') as no_show,
        count(*) filter(where grupo='SEM_RESULTADO') as sem_resultado,
        count(*) filter(where grupo='REPETIDA') as repetidas,
        count(*) filter(where grupo='FEITA' and perfil='P0') as p0,
        count(*) filter(where grupo='FEITA' and perfil='P1') as p1,
        count(*) filter(where grupo='FEITA' and perfil='P2') as p2
      from r group by grouping sets((atual),(atual,closer_id),(atual,origem),(atual,perfil),(atual,sdr_id))
      having atual or grouping(closer_id,origem,perfil)=7)
    select x.g,x.gs,x.atual,x.closer_id as "closerId",u.name as "closerName",x.sdr_id as "sdrId",us.name as "sdrName",x.origem,x.perfil,x.p0,x.p1,x.p2,
      x.marcadas,x.feitas,x.ganhos,x.agendou,x.perdas,x.reagendou,x.no_show as "noShow",
      x.sem_resultado as "semResultado",x.repetidas
    from x left join "user" u on u.id=x.closer_id left join "user" us on us.id=x.sdr_id`);

  const total = (atual: boolean) =>
    linhas.find((l) => l.g === 7 && l.gs === 1 && l.atual === atual);
  const doMes = total(true);
  const ordemOrigem = (origem: string) => {
    const i = (LEAD_SOURCES as readonly string[]).indexOf(origem);
    return i < 0 ? LEAD_SOURCES.length : i;
  };
  return {
    mes,
    mesAnterior,
    resumo: { atual: contagem(doMes), anterior: contagem(total(false)) },
    porCloser: linhas
      .filter((l) => l.g === 3)
      .map((l) => ({ id: l.closerId!, name: l.closerName ?? '', ...contagem(l) }))
      .sort(porMarcadas((a, b) => a.name.localeCompare(b.name, 'pt-BR'))),
    porSdr: await porSdr(tx, linhas, { de, meio, ate }),
    porOrigem: linhas
      .filter((l) => l.g === 5)
      .map((l) => ({ origem: l.origem!, ...contagem(l) }))
      .sort(porMarcadas((a, b) => ordemOrigem(a.origem) - ordemOrigem(b.origem))),
    porPerfil: TIERS.map((perfil) => {
      const l = linhas.find((x) => x.g === 6 && x.perfil === perfil);
      return { perfil, feitas: inteiro(l?.feitas), ganhos: inteiro(l?.ganhos) };
    }),
    conferencia: {
      semResultado: inteiro(doMes?.semResultado),
      repetidas: inteiro(doMes?.repetidas),
    },
    meta: await lerMeta(tx, mes),
    hoje: brasiliaDay(agora),
  };
}

/** A meta de ganhos do mês (Parte 4); sem nenhuma gravada, nula e versão 0. */
async function lerMeta(tx: Tx, mes: string): Promise<MetaDoMes> {
  const [m] = await tx
    .select({ ganhos: comercialMetas.ganhos, version: comercialMetas.version })
    .from(comercialMetas)
    .where(eq(comercialMetas.mes, mes));
  return m ?? { ganhos: null, version: 0 };
}

/**
 * Grava a meta por cima da `version` que a pessoa viu (0 = ainda não havia). Cada caminho é uma escrita só:
 * de duas pessoas ao mesmo tempo, uma entra e a outra não acha a linha e recebe 409.
 */
export async function gravarMeta(
  tx: Tx,
  por: string,
  { mes, ganhos, version }: { mes: string; ganhos: number; version: number },
): Promise<MetaDoMes> {
  const volta = { ganhos: comercialMetas.ganhos, version: comercialMetas.version };
  const [m] = version
    ? await tx
        .update(comercialMetas)
        .set({ ganhos, version: version + 1, updatedBy: por, updatedAt: new Date() })
        .where(and(eq(comercialMetas.mes, mes), eq(comercialMetas.version, version)))
        .returning(volta)
    : await tx
        .insert(comercialMetas)
        .values({ mes, ganhos, updatedBy: por })
        .onConflictDoNothing()
        .returning(volta);
  if (!m) throw new ConflictException({ code: 'VERSION_CONFLICT' });
  return m;
}

/**
 * Por SDR (Parte 3): as contagens pelo SDR da reunião, o da época (NPAC-99), e, do que ele recebe, as contas que o Dashboard e o
 * Excel do SDR já fazem (`valorReunioesPorSdr`, `sdrSaleBonus`), para o painel seguir sozinho quando elas
 * mudarem. Entra quem teve reunião ou renda extra no mês ou no anterior.
 */
async function porSdr(
  tx: Tx,
  linhas: Linha[],
  datas: { de: string; meio: string; ate: string },
): Promise<PainelDTO['porSdr']> {
  const [de, meio, ate] = [new Date(datas.de), new Date(datas.meio), new Date(datas.ate)];
  // Uma consulta por vez: todas na mesma transação.
  const valorAtual = await valorReunioesPorSdr(tx, meio, ate);
  const valorAnterior = await valorReunioesPorSdr(tx, de, meio);
  const rendaAtual = await sdrSaleBonus(tx, null, meio, ate, true);
  const rendaAnterior = await sdrSaleBonus(tx, null, de, meio, true);
  const nomes = new Map<string, string>();
  const ids = new Set<string>();
  for (const l of linhas)
    if (l.gs === 0 && l.sdrId) {
      ids.add(l.sdrId);
      nomes.set(l.sdrId, l.sdrName ?? '');
    }
  for (const b of [...(rendaAtual.bySdr ?? []), ...(rendaAnterior.bySdr ?? [])]) {
    ids.add(b.id);
    if (!nomes.has(b.id)) nomes.set(b.id, b.name);
  }
  const mes = (id: string, atual: boolean): SdrMes => {
    const l = linhas.find((x) => x.gs === 0 && x.sdrId === id && x.atual === atual);
    const renda = (atual ? rendaAtual : rendaAnterior).bySdr?.find((b) => b.id === id);
    return {
      ...contagem(l),
      p0: inteiro(l?.p0),
      p1: inteiro(l?.p1),
      p2: inteiro(l?.p2),
      aPagarCents: (atual ? valorAtual : valorAnterior).get(id) ?? 0,
      rendaExtraCents: renda?.cents ?? 0,
    };
  };
  return [...ids]
    .map((id) => ({
      id,
      name: nomes.get(id) ?? '',
      atual: mes(id, true),
      anterior: mes(id, false),
    }))
    .sort(
      (a, b) =>
        b.atual.ganhos - a.atual.ganhos ||
        b.atual.marcadas - a.atual.marcadas ||
        a.name.localeCompare(b.name, 'pt-BR'),
    );
}
