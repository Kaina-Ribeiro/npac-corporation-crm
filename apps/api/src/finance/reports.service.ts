import { BadRequestException, Inject, Injectable } from '@nestjs/common';
import { withUser, type Db, type Tx } from '@npac/db';
import {
  isLeader,
  soSdr,
  spDayRange,
  TIER_LABELS,
  TIERS,
  type AuthUser,
  type Tier,
} from '@npac/shared';
import { somarMes } from '@npac/shared/dashboard-mes';
import { MEETING_VALUE_CENTS } from '@npac/shared/money';
import { sql, type SQL } from 'drizzle-orm';
import { AuditService } from '../audit/audit.service.js';
import { toCsv } from '../common/csv.js';
import { FieldCrypto } from '../common/crypto/field-crypto.js';
import { DB } from '../common/db/db.module.js';
import { sdrDoFiltro } from '../common/sdr-filtro.js';

export type ReportQuery = {
  page?: number;
  pageSize?: number;
  period: 'TODAY' | 'MONTH' | 'RANGE' | 'ALL';
  from?: string;
  to?: string;
  /** Mês já fechado ('AAAA-MM'), só com `period: 'MONTH'` (Dashboard, NPAC-88). */
  month?: string;
  sdrId?: string;
  closerId?: string;
  source?: string;
  tier?: string;
  stage?: string;
  productId?: string;
};
export function window(q: ReportQuery) {
  if (q.month !== undefined && q.period !== 'MONTH')
    throw new BadRequestException('O mês só vale com o período do mês');
  const today = spDayRange(new Date());
  let start = today.start,
    end = today.end;
  if (q.period === 'RANGE') {
    if (!q.from || !q.to || q.from > q.to) throw new BadRequestException('Intervalo inválido');
    start = spDayRange(new Date(`${q.from}T12:00:00Z`)).start;
    end = spDayRange(new Date(`${q.to}T12:00:00Z`)).end;
    if (end.getTime() - start.getTime() > 367 * 86_400_000)
      throw new BadRequestException('Intervalo máximo de 1 ano');
  }
  if (q.period === 'MONTH') {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Sao_Paulo',
      year: 'numeric',
      month: '2-digit',
    }).formatToParts(new Date());
    const v = (key: string) => parts.find((p) => p.type === key)!.value;
    const atual = `${v('year')}-${v('month')}`;
    // Mês já fechado (NPAC-88, Dashboard): o mês inteiro contra o mês anterior inteiro.
    if (q.month && q.month !== atual) {
      if (q.month > atual) throw new BadRequestException('Escolha um mês que já passou');
      const first = (mes: string) => spDayRange(new Date(`${mes}-01T12:00:00Z`)).start;
      const monthStart = first(q.month);
      return {
        start: monthStart,
        end: first(somarMes(q.month, 1)),
        prevStart: first(somarMes(q.month, -1)),
        prevEnd: monthStart,
        wholeMonth: true,
      };
    }
    start = spDayRange(new Date(`${v('year')}-${v('month')}-01T12:00:00Z`)).start;
    // Comparação: os mesmos dias do mês anterior (1º até o dia de hoje).
    const prevMonth = new Date(`${v('year')}-${v('month')}-01T12:00:00Z`);
    prevMonth.setUTCMonth(prevMonth.getUTCMonth() - 1);
    const prevStart = spDayRange(prevMonth).start;
    return {
      start,
      end,
      prevStart,
      prevEnd: new Date(
        Math.min(start.getTime(), prevStart.getTime() + (end.getTime() - start.getTime())),
      ),
      wholeMonth: false,
    };
  }
  return {
    start,
    end,
    prevStart: new Date(start.getTime() - (end.getTime() - start.getTime())),
    prevEnd: start,
    wholeMonth: false,
  };
}
/** Filtros do lead, com o SDR = dono **atual** (leads novos, lista e CSV de leads). */
export function scope(q: ReportQuery) {
  const a = filtrosDoLead(q);
  if (q.sdrId) a.push(sql`l.sdr_id=${q.sdrId}`);
  return sql.join(a, sql` and `);
}
/**
 * Os mesmos filtros sem o SDR: a reunião e a venda são do SDR da época (`m.sdr_id`, `d.sdr_id`), também
 * quando o lead já mudou de dono (NPAC-99).
 */
const scopeSemSdr = (q: ReportQuery) => sql.join(filtrosDoLead(q), sql` and `);
function filtrosDoLead(q: ReportQuery) {
  const a: SQL[] = [sql`l.deleted_at is null`];
  // Lista única, e não `exists … or exists`: com o `or`, o Postgres estimava 48 milhões de custo e compilava (JIT)
  // cada consulta da busca, ~5 s com 20 mil leads, para uma execução de poucos ms (NPAC-104).
  if (q.closerId)
    a.push(
      sql`l.id in(select m.lead_id from meetings m where m.closer_id=${q.closerId} and m.canceled_at is null union all select d.lead_id from deals d where d.closer_id=${q.closerId})`,
    );
  if (q.source) a.push(sql`l.source=${q.source}`);
  if (q.tier) a.push(sql`l.tier=${q.tier}`);
  if (q.stage) a.push(sql`s.key=${q.stage}`);
  if (q.productId)
    a.push(
      sql`exists(select 1 from deals d where d.lead_id=l.id and d.product_id=${q.productId}::uuid)`,
    );
  return a;
}
/**
 * Reuniões e vendas do SDR que perdeu o lead (`sdr_reunioes_sem_lead`, `sdr_vendas_sem_lead`, 0107): entram só sem
 * filtro de perfil, origem ou etapa, porque esses são dados de um lead que saiu do acesso dele.
 */
const semFiltroDoLead = (q: ReportQuery) => sql`${!(q.tier || q.source || q.stage)}::boolean`;
/**
 * O lead é de quem pede, mas a reunião ou a venda (`x`) é do tempo de outro SDR: não conta para quem o recebeu, a não
 * ser que tenha sido o closer dela (NPAC-99). Só muda a tela de quem é SDR e Closer (o só SDR já filtra pelo id dele).
 */
const daPessoa = (x: SQL) =>
  sql`((select app_role())='HEAD' or l.sdr_id<>(select app_user_id()) or ${x}.sdr_id=l.sdr_id or ${x}.closer_id=l.sdr_id)`;
/** Taxas sem número quando o divisor é zero (a tela mostra "-"), como no Painel comercial. */
const SEM_DIVISOR = new Set(['noShowBps']);
export function numeric(row: Record<string, unknown>) {
  return Object.fromEntries(
    Object.entries(row).map(([k, v]) => {
      if (k === 'name' || k === 'id' || k === 'date') return [k, v];
      if (v === null && SEM_DIVISOR.has(k)) return [k, null];
      const n = Number(v ?? 0);
      if (!Number.isSafeInteger(n)) throw new BadRequestException('Total fora do limite suportado');
      return [k, n];
    }),
  );
}
/** O SDR da reunião (`m`), o da época (NPAC-99), foi também o closer dela: não ganha por ela (NPAC-98). */
export const proprioLead = sql`m.closer_id=m.sdr_id`;
/**
 * Valor da reunião realizada (`m` = `calls` ou `reunioes`), pelo perfil atual do lead. Quando o SDR da
 * reunião é o closer dela, R$ 0 (NPAC-98, Igor 02/12/2026, "1B", sem data de corte): ela conta como
 * realizada, só não paga. Dashboard, Relatórios, Excel do SDR e Painel somam esta expressão.
 */
export const meetingValue = sql`case when ${proprioLead} then 0 else case m.tier::text ${sql.join(
  TIERS.map((t) => sql`when ${t} then ${MEETING_VALUE_CENTS[t]}::int`),
  sql` `,
)} else 0 end end`;

/** Campos de venda que o SDR não recebe (pedido do cliente, 04/11/2026): o corte é no servidor. */
const SALE_FIELDS = new Set([
  'soldCents',
  'receivedCents',
  'outstandingCents',
  'conversionBps',
  'ticketCents',
]);
const dropSales = <T extends Record<string, unknown>>(o: T) =>
  Object.fromEntries(Object.entries(o).filter(([k]) => !SALE_FIELDS.has(k))) as T;

/**
 * CTEs comuns da busca. `scope` leva só as colunas que as métricas usam (antes era `l.*`, e cada
 * consulta relia a linha inteira de todos os leads); `calls` e `sales` idem.
 * SDR da época (NPAC-99, Igor 02/12/2026, "2B"): `scope` (leads novos) é do dono atual; `reunioes`, `sales` e `paid`
 * partem de `todos` (os mesmos filtros, sem o SDR) e usam o SDR gravado na reunião e na venda. `reunioes` soma as
 * que são de quem pede e a RLS já não mostra, porque o lead mudou de dono.
 * Realizada (NPAC-83, Igor 27 e 30/11/2026, "1B, 2B"): em `calls`, só a primeira realizada do lead
 * (`primeira`, pelo horário, qualquer closer) fica DONE, e o dia dela é o da reunião (`scheduled_at`);
 * as seguintes saem sem resultado. Valor e número de realizadas contam uma vez por lead, também no passado.
 * No-show (Igor, 02/12/2026, "3A"): também no dia da reunião, e não no dia em que foi anotado. Só a remarcada
 * fica no dia do resultado.
 */
export function baseCtes(q: ReportQuery, start: Date, end: Date) {
  const s = start.toISOString();
  const e = end.toISOString();
  const sdr = q.sdrId ?? null;
  const closer = q.closerId ?? null;
  const product = q.productId ?? null;
  return sql`with todos as(select l.id,l.sdr_id,l.tier,l.created_at from leads l join pipeline_stages s on s.id=l.stage_id where ${scopeSemSdr(q)}),
    scope as(select * from todos where ${sdr}::text is null or sdr_id=${sdr}),
    sales as(select d.id,d.sdr_id,d.closer_id,d.product_id,d.total_cents,d.closed_at from deals d join todos l on l.id=d.lead_id where ${daPessoa(sql`d`)} and d.reversed_at is null and d.closed_at>=${s} and d.closed_at<${e}
      and (${sdr}::text is null or d.sdr_id=${sdr}) and (${closer}::text is null or d.closer_id=${closer}) and (${product}::uuid is null or d.product_id=${product}::uuid)),
    ${reunioesCte(q)},
    calls as(select m.lead_id,m.sdr_id,m.closer_id,m.tier,m.origin,m.created_at,m.scheduled_at,
      case when m.outcome='DONE' and not m.primeira then null else m.outcome end as outcome,
      case when m.outcome='DONE' and not m.primeira then null when m.outcome in('DONE','NO_SHOW') then m.scheduled_at else m.outcome_at end as outcome_at
      from reunioes m where m.da_pessoa and m.canceled_at is null
        and (${sdr}::text is null or m.sdr_id=${sdr}) and (${closer}::text is null or m.closer_id=${closer})),
    paid as(select p.amount_cents, p.paid_at from payments p join deals d on d.id=p.deal_id join todos l on l.id=d.lead_id where ${daPessoa(sql`d`)} and d.reversed_at is null and (${sdr}::text is null or d.sdr_id=${sdr}) and (${closer}::text is null or d.closer_id=${closer}) and (${product}::uuid is null or d.product_id=${product}::uuid) and p.paid_at>=${s} and p.paid_at<${e})`;
}

/**
 * Todas as reuniões dos leads de `todos` (e as do SDR que perdeu o lead); `primeira` = a primeira realizada do lead.
 * Marcada na própria linha, numa passada só: como CTE à parte, a junção virava laço com o filtro de SDR (o Postgres
 * esperava 1 reunião e achava milhares) e a busca levava segundos (NPAC-99).
 */
const reunioesCte = (
  q: ReportQuery,
) => sql`reunioes as(select x.*,(${contaPrimeira} and row_number() over(partition by x.lead_id,${contaPrimeira} order by x.scheduled_at,x.id)=1) as primeira from(select m.id,m.lead_id,m.sdr_id,m.closer_id,m.origin,m.created_at,m.scheduled_at,m.outcome,m.outcome_at,m.canceled_at,l.tier,false as repetida,${daPessoa(sql`m`)} as da_pessoa
      from meetings m join todos l on l.id=m.lead_id
      union all select f.id,f.lead_id,f.sdr_id,f.closer_id,f.origin,f.created_at,f.scheduled_at,f.outcome,f.outcome_at,f.canceled_at,f.tier,f.repetida,true
      from sdr_reunioes_sem_lead() f where ${semFiltroDoLead(q)} and ${q.productId ?? null}::uuid is null) x)`;
/** Realizada que disputa a "primeira do lead" (`x` = a reunião). */
const contaPrimeira = sql`(x.outcome is not distinct from 'DONE' and x.canceled_at is null and not x.repetida)`;

/**
 * Valor a receber pelas reuniões realizadas no período (`m` = `calls`): o "A pagar" do
 * Dashboard, do Excel do SDR (NPAC-95) e do Painel comercial (NPAC-97, Parte 3). Mudou quem recebe ou
 * quanto, mude aqui (ou em `calls`): as três telas seguem juntas.
 */
export const valorReunioes = (s: string, e: string) =>
  sql`coalesce(sum(${meetingValue}) filter(where m.outcome='DONE' and m.outcome_at>=${s} and m.outcome_at<${e}),0)`;

/** `valorReunioes` de cada SDR (o da reunião) no período, numa consulta (Painel comercial, NPAC-97). */
export async function valorReunioesPorSdr(tx: Tx, start: Date, end: Date) {
  const s = start.toISOString();
  const e = end.toISOString();
  const linhas = await tx.execute<{ id: string; cents: unknown }>(
    sql`${baseCtes({ period: 'RANGE' }, start, end)}
    select m.sdr_id as id,${valorReunioes(s, e)} as cents from calls m group by m.sdr_id`,
  );
  return new Map(linhas.map((l) => [l.id, Number(numeric({ cents: l.cents }).cents)]));
}

/**
 * Métricas, conversão e taxas numa consulta só (cada CTE é lido uma vez, com `filter`).
 * % No Show (NPAC-97, 4A, Gabriel 02/12/2026): no show ÷ reuniões marcadas, as duas pela data da reunião
 * (`scheduled_at`) no período, igual ao Painel comercial; sem reunião marcada, `null` ("-"). O Comparecimento
 * é realizadas ÷ (realizadas + no show), também pelo dia da reunião; os dois têm divisores diferentes e não somam 100%.
 */
export function metricsSql(base: SQL, start: Date, end: Date) {
  const s = start.toISOString();
  const e = end.toISOString();
  return sql`${base},
    lm as(select count(*) as leads,count(*) filter(where tier='P0') as p0,count(*) filter(where tier='P1') as p1,count(*) filter(where tier='P2') as p2,count(*) filter(where tier::text='DESCOBRINDO') as descobrindo
      from scope where created_at>=${s} and created_at<${e}),
    cm as(select count(*) filter(where m.created_at>=${s} and m.created_at<${e}) as meetings,
      count(*) filter(where m.origin='DIRETO' and m.created_at>=${s} and m.created_at<${e}) as direct,
      count(*) filter(where m.origin='FOLLOW' and m.created_at>=${s} and m.created_at<${e}) as follow,
      count(*) filter(where m.outcome='DONE' and m.outcome_at>=${s} and m.outcome_at<${e}) as done,
      count(*) filter(where m.outcome='NO_SHOW' and m.outcome_at>=${s} and m.outcome_at<${e}) as no_show,
      count(*) filter(where m.outcome='RESCHEDULED' and m.outcome_at>=${s} and m.outcome_at<${e}) as rescheduled,
      ${valorReunioes(s, e)} as value,
      count(*) filter(where m.scheduled_at>=${s} and m.scheduled_at<${e}) as booked
      from calls m),
    sm as(select count(*) as sales,coalesce(sum(total_cents),0) as cents from sales),
    pm as(select coalesce(sum(amount_cents),0) as cents from paid),
    om as(select coalesce(sum(p.amount_cents),0) as cents from payments p join sales d on d.id=p.deal_id where p.paid_at is null)
    select lm.leads,lm.p0,lm.p1,lm.p2,lm.descobrindo,cm.meetings,cm.direct,cm.follow,cm.done,cm.no_show as "noShow",cm.rescheduled,
      cm.value as "meetingValueCents",sm.sales,sm.cents as "soldCents",pm.cents as "receivedCents",om.cents as "outstandingCents",
      coalesce(round(10000.0*sm.sales/nullif(cm.done,0)),0) as "conversionBps",
      round(10000.0*cm.no_show/nullif(cm.booked,0)) as "noShowBps",
      coalesce(round(10000.0*cm.done/nullif(cm.done+cm.no_show,0)),0) as "attendanceBps"
    from lm,cm,sm,pm,om`;
}

/** Linhas por SDR e por closer (busca e `GET /team`). */
export async function people(tx: Tx, base: SQL, start: Date, end: Date) {
  const s = start.toISOString();
  const e = end.toISOString();
  const bySdr = await tx.execute<Record<string, unknown>>(
    sql`${base}, a as(select sdr_id as id,count(*) as leads,count(*) filter(where tier='P0') as p0,count(*) filter(where tier='P1') as p1,count(*) filter(where tier='P2') as p2,count(*) filter(where tier::text='DESCOBRINDO') as descobrindo from scope where created_at>=${s} and created_at<${e} group by sdr_id),
    b as(select m.sdr_id as id,count(*) filter(where m.created_at>=${s} and m.created_at<${e}) as meetings,
      count(*) filter(where m.origin='DIRETO' and m.created_at>=${s} and m.created_at<${e}) as direct,count(*) filter(where m.origin='FOLLOW' and m.created_at>=${s} and m.created_at<${e}) as follow,
      count(*) filter(where m.outcome='DONE' and m.outcome_at>=${s} and m.outcome_at<${e}) as done,
      count(*) filter(where m.outcome='NO_SHOW' and m.outcome_at>=${s} and m.outcome_at<${e}) as no_show
      from calls m where (m.created_at>=${s} and m.created_at<${e}) or (m.outcome_at>=${s} and m.outcome_at<${e}) group by m.sdr_id),
    c as(select sdr_id as id,count(*) as sales,sum(total_cents) as cents from sales group by sdr_id), actors as(select id from a union select id from b union select id from c)
    select u.id,u.name,coalesce(a.leads,0) as leads,coalesce(a.p0,0) as p0,coalesce(a.p1,0) as p1,coalesce(a.p2,0) as p2,coalesce(a.descobrindo,0) as descobrindo,coalesce(b.direct,0) as direct,coalesce(b.follow,0) as follow,coalesce(b.meetings,0) as meetings,coalesce(b.done,0) as done,coalesce(b.no_show,0) as "noShow",coalesce(c.sales,0) as sales,coalesce(c.cents,0) as "soldCents"
    from actors x join "user" u on u.id=x.id left join a on a.id=x.id left join b on b.id=x.id left join c on c.id=x.id order by coalesce(c.cents,0) desc,u.name`,
  );
  const byCloser = await tx.execute<Record<string, unknown>>(
    sql`${base}, a as(select closer_id as id,count(*) filter(where created_at>=${s} and created_at<${e}) as meetings,
     count(*) filter(where outcome='DONE' and outcome_at>=${s} and outcome_at<${e}) as done,
     count(*) filter(where outcome='NO_SHOW' and outcome_at>=${s} and outcome_at<${e}) as no_show,
     count(*) filter(where scheduled_at>=${s} and scheduled_at<${e}) as booked from calls
     where (created_at>=${s} and created_at<${e}) or (outcome_at>=${s} and outcome_at<${e}) or (scheduled_at>=${s} and scheduled_at<${e}) group by closer_id),
    b as(select closer_id as id,count(*) as sales,sum(total_cents) as cents from sales group by closer_id),actors as(select id from a union select id from b)
    select u.id,u.name,coalesce(a.meetings,0) as meetings,coalesce(a.done,0) as done,coalesce(a.no_show,0) as "noShow",coalesce(b.sales,0) as sales,coalesce(b.cents,0) as "soldCents",coalesce(round(10000.0*b.sales/nullif(a.done,0)),0) as "conversionBps",round(10000.0*a.no_show/nullif(a.booked,0)) as "noShowBps"
    from actors x join "user" u on u.id=x.id left join a on a.id=x.id left join b on b.id=x.id order by coalesce(b.cents,0) desc,u.name`,
  );
  return { bySdr: bySdr.map(numeric), byCloser: byCloser.map(numeric) };
}

/** Vendas do período anterior (mesmo escopo e filtros), para a comparação do card de faturamento. */
function prevDeals(q: ReportQuery, w: ReturnType<typeof window>) {
  const sdr = q.sdrId ?? null;
  const closer = q.closerId ?? null;
  const product = q.productId ?? null;
  return sql`select d.total_cents,d.closed_at from deals d join todos l on l.id=d.lead_id where ${daPessoa(sql`d`)} and d.reversed_at is null and d.closed_at>=${w.prevStart.toISOString()} and d.closed_at<${w.prevEnd.toISOString()}
      and (${sdr}::text is null or d.sdr_id=${sdr}) and (${closer}::text is null or d.closer_id=${closer}) and (${product}::uuid is null or d.product_id=${product}::uuid)`;
}

/**
 * Mês fechado (NPAC-88): vendido por dia do mês anterior **inteiro**. Por posição (`dailySql`), um
 * mês anterior mais longo perderia os últimos dias (março contra fevereiro, outubro contra setembro).
 */
function prevMonthSql(base: SQL, q: ReportQuery, w: ReturnType<typeof window>) {
  const ps = w.prevStart.toISOString();
  const pe = w.prevEnd.toISOString();
  return sql`${base},
    prev as(${prevDeals(q, w)}),
    days as(select g.day::date as day from generate_series((${ps}::timestamptz at time zone 'America/Sao_Paulo')::date,
      ((${pe}::timestamptz - interval '1 millisecond') at time zone 'America/Sao_Paulo')::date, interval '1 day') as g(day)),
    dq as(select (closed_at at time zone 'America/Sao_Paulo')::date as day,sum(total_cents) as n from prev group by 1)
    select to_char(x.day, 'YYYY-MM-DD') as date,coalesce(dq.n,0) as "soldCents" from days x left join dq on dq.day=x.day order by x.day`;
}

/**
 * Um ponto por dia (Brasília) para os gráficos; dias sem movimento entram zerados. Agrega com
 * `group by` do dia e junta na série (antes: uma subconsulta por dia). Cada linha leva também o
 * dia de mesma posição do período anterior e o vendido nele (`prevDate`, `prevSoldCents`).
 */
function dailySql(base: SQL, q: ReportQuery, w: ReturnType<typeof window>) {
  const s = w.start.toISOString();
  const e = w.end.toISOString();
  const day = (col: SQL) => sql`(${col} at time zone 'America/Sao_Paulo')::date`;
  const prevFirst = sql`(${w.prevStart.toISOString()}::timestamptz at time zone 'America/Sao_Paulo')::date`;
  return sql`${base},
    prev as(${prevDeals(q, w)}),
    days as(select g.day::date as day, g.i from generate_series((${s}::timestamptz at time zone 'America/Sao_Paulo')::date,
      ((${e}::timestamptz - interval '1 millisecond') at time zone 'America/Sao_Paulo')::date, interval '1 day') with ordinality as g(day, i)),
    dl as(select ${day(sql`created_at`)} as day,count(*) as n from scope where created_at>=${s} and created_at<${e} group by 1),
    dm as(select ${day(sql`created_at`)} as day,count(*) as n from calls where created_at>=${s} and created_at<${e} group by 1),
    ds as(select ${day(sql`closed_at`)} as day,sum(total_cents) as n from sales group by 1),
    dp as(select ${day(sql`paid_at`)} as day,sum(amount_cents) as n from paid group by 1),
    dv as(select ${day(sql`m.outcome_at`)} as day,sum(${meetingValue}) as n from calls m where m.outcome='DONE' and m.outcome_at>=${s} and m.outcome_at<${e} group by 1),
    dq as(select ${day(sql`closed_at`)} as day,sum(total_cents) as n from prev group by 1)
    select to_char(x.day, 'YYYY-MM-DD') as date,coalesce(dl.n,0) as leads,coalesce(dm.n,0) as meetings,coalesce(ds.n,0) as "soldCents",
      coalesce(dp.n,0) as "receivedCents",coalesce(dv.n,0) as "meetingValueCents",
      to_char(${prevFirst} + (x.i - 1)::int, 'YYYY-MM-DD') as "prevDate",coalesce(dq.n,0) as "prevSoldCents"
    from days x left join dl on dl.day=x.day left join dm on dm.day=x.day left join ds on ds.day=x.day
      left join dp on dp.day=x.day left join dv on dv.day=x.day left join dq on dq.day=${prevFirst} + (x.i - 1)::int
    order by x.day`;
}

type BonusRow = { id: string; name: string; count: number; cents: number };

/**
 * Renda extra do SDR (NPAC-48): marcações ativas no período, pela data da marcação (1A) e pelo
 * valor do catálogo naquele dia. Por produto com o nome atual, como o relatório de vendas. O SDR
 * vê a dele; a liderança, a de todos (Gabriel, 17/11/2026), com o filtro de SDR e a linha por SDR.
 */
/**
 * Ganho como SDR de quem também é closer (NPAC-90): reuniões realizadas e o valor delas só nas reuniões
 * em que é o SDR (`q.sdrId` = ele), com as mesmas consultas do relatório.
 */
async function ganhosComoSdr(tx: Tx, q: ReportQuery, w: ReturnType<typeof window>) {
  const base = baseCtes(q, w.start, w.end);
  const [m] = await tx.execute<Record<string, unknown>>(metricsSql(base, w.start, w.end));
  const days = await tx.execute<Record<string, unknown>>(dailySql(base, q, w));
  return {
    done: Number(m!.done ?? 0),
    meetingValueCents: Number(m!.meetingValueCents ?? 0),
    daily: days.map((d) => ({
      date: d.date as string,
      meetingValueCents: Number(d.meetingValueCents ?? 0),
    })),
  };
}

export async function sdrSaleBonus(
  tx: Tx,
  sdrId: string | null,
  start: Date,
  end: Date,
  team: boolean,
) {
  // Venda no boleto não dá renda extra (NPAC-96): fica fora do balão (valor, contagem e produtos); a
  // venda continua contando em Vendas. O mesmo quando o SDR é o closer da venda (NPAC-98).
  const marcadas = sql`k.canceled_at is null and k.marked_at>=${start.toISOString()} and k.marked_at<${end.toISOString()}
      and (${sdrId}::text is null or k.sdr_id=${sdrId})`;
  const where = sql`${marcadas} and k.method is distinct from 'BANK_SLIP' and k.closer_id is distinct from k.sdr_id`;
  const byProduct = (
    await tx.execute<Record<string, unknown>>(
      sql`select p.id,p.name,count(*) as count,sum(k.bonus_cents) as cents from sdr_sale_marks k join products p on p.id=k.product_id
      where ${where} group by p.id,p.name order by sum(k.bonus_cents) desc,p.name`,
    )
  ).map(numeric) as BonusRow[];
  const bySdr = team
    ? ((
        await tx.execute<Record<string, unknown>>(
          sql`select u.id,u.name,count(*) as count,sum(k.bonus_cents) as cents from sdr_sale_marks k join "user" u on u.id=k.sdr_id
      where ${where} group by u.id,u.name order by sum(k.bonus_cents) desc,u.name`,
        )
      ).map(numeric) as BonusRow[])
    : undefined;
  // Por dia de Brasília (só dias com venda marcada), para o balão com a linha acumulada.
  const daily = (
    await tx.execute<Record<string, unknown>>(
      sql`select to_char((k.marked_at at time zone 'America/Sao_Paulo')::date,'YYYY-MM-DD') as date,sum(k.bonus_cents) as cents
      from sdr_sale_marks k where ${where} group by 1 order by 1`,
    )
  ).map(numeric) as { date: string; cents: number }[];
  // Nenhuma paga, mas há venda marcada: "Vendas" de quem não é só SDR ainda não a conta (só a registrada).
  const semValor =
    !byProduct.length &&
    (await tx.execute(sql`select 1 from sdr_sale_marks k where ${marcadas} limit 1`)).length > 0;
  return {
    cents: byProduct.reduce((a, r) => a + r.cents, 0),
    count: byProduct.reduce((a, r) => a + r.count, 0),
    byProduct,
    ...(bySdr ? { bySdr } : {}),
    daily,
    ...(semValor ? { semValor } : {}),
  };
}

/**
 * `sold` = as vendas do SDR no período (marcadas e, sem marcação, registradas), uma por lead, com o produto e se já
 * foi registrada. A venda é do SDR da época: entra também quando o lead mudou de dono, e para ele mesmo, que já não
 * vê o lead (`sdr_vendas_sem_lead`, NPAC-99). Usada por Relatórios (`sdrSales`) e pelo Excel do SDR.
 */
export function vendasDoSdr(q: ReportQuery, start: Date, end: Date) {
  const s = start.toISOString();
  const e = end.toISOString();
  const sdr = q.sdrId ?? null;
  const closer = q.closerId ?? null;
  const product = q.productId ?? null;
  const daMarca = sql`coalesce(m.closer_id,mf.closer_id,l.closer_id,k.closer_id)`;
  return sql`with todos as(select l.id from leads l join pipeline_stages s on s.id=l.stage_id where ${scopeSemSdr(q)}),
    vendas as(select d.id,d.lead_id,d.sdr_id,d.closer_id,d.product_id,d.closed_at from deals d where d.reversed_at is null and d.lead_id in(select id from todos)
      union all select f.id,f.lead_id,f.sdr_id,f.closer_id,f.product_id,f.closed_at from sdr_vendas_sem_lead() f where ${semFiltroDoLead(q)}),
    sold as(
      select k.sdr_id,${daMarca} as closer_id,k.product_id,exists(select 1 from vendas v where v.lead_id=k.lead_id) as registered
        from sdr_sale_marks k left join meetings m on m.id=k.meeting_id left join sdr_reunioes_sem_lead() mf on mf.id=k.meeting_id left join leads l on l.id=k.lead_id
        where k.canceled_at is null and k.marked_at>=${s} and k.marked_at<${e}
          and (k.lead_id in(select id from todos) or (l.id is null and ${semFiltroDoLead(q)}))
          and (${sdr}::text is null or k.sdr_id=${sdr}) and (${closer}::text is null or ${daMarca}=${closer}) and (${product}::uuid is null or k.product_id=${product}::uuid)
      union all
      select v.sdr_id,v.closer_id,v.product_id,true from vendas v
        where v.closed_at>=${s} and v.closed_at<${e}
          and (${sdr}::text is null or v.sdr_id=${sdr}) and (${closer}::text is null or v.closer_id=${closer}) and (${product}::uuid is null or v.product_id=${product}::uuid)
          and not exists(select 1 from sdr_sale_marks k where k.lead_id=v.lead_id and k.canceled_at is null))`;
}

type SoldRow = { kind: 'sdr' | 'closer'; id: string; name: string; sales: number };

/**
 * Vendas na visão do SDR (NPAC-51, Igor 18/11/2026, "1A"): a venda conta assim que ele marca, na
 * data da marcação, sem esperar o closer pôr o valor. Uma por lead: a marcação ativa vale pela
 * venda dela; venda registrada sem marcação conta no dia da venda, como antes. O closer é o da
 * reunião da marcação ou, na venda direta (NPAC-65, sem reunião), o do lead; na registrada, o da
 * venda. Mesmos filtros do relatório.
 */
export async function sdrSales(tx: Tx, q: ReportQuery, start: Date, end: Date) {
  const rows = await tx.execute<Record<string, unknown>>(
    sql`${vendasDoSdr(q, start, end)}
    select 'sdr' as kind,u.id,u.name,count(*) as sales from sold x join "user" u on u.id=x.sdr_id group by u.id,u.name
    union all
    select 'closer',u.id,u.name,count(*) from sold x join "user" u on u.id=x.closer_id group by u.id,u.name
    order by 1,3`,
  );
  return rows.map((r) => ({ ...r, sales: Number(r.sales) })) as SoldRow[];
}

/** Troca a contagem de vendas das linhas pela do SDR; quem só aparece pela venda ganha a linha. */
function withSdrSales<T extends Record<string, unknown>>(
  rows: T[],
  sold: SoldRow[],
  empty: Record<string, number | null>,
) {
  const count = new Map(sold.map((r) => [r.id, r.sales]));
  const known = new Set(rows.map((r) => r.id));
  return [
    ...rows.map((r) => ({ ...r, sales: count.get(r.id as string) ?? 0 })),
    ...sold
      .filter((r) => !known.has(r.id))
      .map((r) => ({ id: r.id, name: r.name, ...empty, sales: r.sales }) as unknown as T),
  ];
}

@Injectable()
export class ReportsService {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly audit: AuditService,
    private readonly crypto: FieldCrypto,
  ) {}
  /** Feed do dashboard: escritas recentes da timeline; lead apagado/anonimizado aparece sem nome. */
  activity(u: AuthUser) {
    return withUser(this.db, u.id, async (tx) => {
      const items = await tx.execute<
        Record<string, unknown>
      >(sql`select t.id,t.at,t.kind,u.name as "actorName",t.lead_id as "leadId",
        case when l.deleted_at is null and l.anonymized_at is null then l.name end as "leadName"
        from lead_timeline t join "user" u on u.id=t.actor_id left join leads l on l.id=t.lead_id
        order by t.at desc, t.id limit 8`);
      return {
        items: items.map((i) => ({ ...i, at: new Date(i.at as string).toISOString() })),
      };
    });
  }
  /**
   * Primeiro mês com dado que a pessoa enxerga (NPAC-88, "1A": a lista do Dashboard vai até ele):
   * lead criado, reunião com resultado (no dia em que ela conta, como em `calls`) ou venda, pela RLS de
   * quem pede. Sem nenhum, `null`.
   */
  async firstMonth(u: AuthUser): Promise<{ first: string | null }> {
    const [row] = await withUser(this.db, u.id, (tx) =>
      tx.execute<{ first: string | null }>(
        sql`select to_char(min(t) at time zone 'America/Sao_Paulo','YYYY-MM') as first from (
          select min(created_at) as t from leads where deleted_at is null
          union all select min(case when outcome='RESCHEDULED' then outcome_at else scheduled_at end) from meetings
            where canceled_at is null and outcome is not null
          union all select min(case when outcome='RESCHEDULED' then outcome_at else scheduled_at end) from sdr_reunioes_sem_lead()
            where canceled_at is null and outcome is not null
          union all select min(closed_at) from deals where reversed_at is null
          union all select min(closed_at) from sdr_vendas_sem_lead()) x`,
      ),
    );
    return { first: row?.first ?? null };
  }

  async search(u: AuthUser, query: ReportQuery, opts: { audit?: boolean } = {}) {
    const q = { ...query, sdrId: sdrDoFiltro(u, query.sdrId) };
    const w = window(q);
    const { start, end } = w;
    const result = await withUser(
      this.db,
      u.id,
      async (tx) => {
        const base = baseCtes(q, start, end);
        const metrics = await tx.execute<Record<string, unknown>>(metricsSql(base, start, end));
        const byProduct = await tx.execute<Record<string, unknown>>(
          // Pelo nome atual do catálogo: a venda guarda o nome da época e renomear dividiria a linha.
          sql`${base} select s.product_id as id, p.name as name,count(*) as sales,sum(s.total_cents) as "soldCents",round(avg(s.total_cents)) as "ticketCents" from sales s join products p on p.id=s.product_id group by s.product_id,p.name order by sum(s.total_cents) desc`,
        );
        const { bySdr, byCloser } = await people(tx, base, start, end);
        const days = await tx.execute<Record<string, unknown>>(dailySql(base, q, w));
        // O SDR não recebe a comparação de venda: no mês fechado, nem calcula.
        const prevDays =
          w.wholeMonth && !soSdr(u)
            ? await tx.execute<Record<string, unknown>>(prevMonthSql(base, q, w))
            : undefined;
        // Renda extra: a liderança vê a de todos; quem atua como SDR (também o SDR e Closer,
        // NPAC-90), a dele; o só Closer não recebe.
        const saleBonus = isLeader(u.role)
          ? await sdrSaleBonus(tx, q.sdrId ?? null, start, end, true)
          : u.canProspect
            ? await sdrSaleBonus(tx, u.id, start, end, false)
            : undefined;
        const sold = soSdr(u) ? await sdrSales(tx, q, start, end) : undefined;
        // Quem é SDR e Closer (NPAC-90, "2A") ganha pelas reuniões realizadas em que é o
        // SDR, com a mesma conta do SDR; o resto da tela é a do closer (que cobre outros leads).
        const asSdr =
          !isLeader(u.role) && !soSdr(u) && u.canProspect
            ? await ganhosComoSdr(tx, { ...q, sdrId: u.id }, w)
            : undefined;
        const rows = await tx.execute<{ id: string; name: string; stage: string; tier: string }>(
          sql`select l.id,l.name,s.label as stage,l.tier from leads l join pipeline_stages s on s.id=l.stage_id where ${scope(q)} and l.created_at>=${start.toISOString()} and l.created_at<${end.toISOString()} order by l.created_at desc,l.id limit ${q.pageSize ?? 20} offset ${((q.page ?? 1) - 1) * (q.pageSize ?? 20)}`,
        );
        return {
          metrics: numeric(metrics[0]!),
          byProduct: byProduct.map(numeric),
          daily: days.map((d) =>
            numeric({
              date: d.date,
              leads: d.leads,
              meetings: d.meetings,
              soldCents: d.soldCents,
              receivedCents: d.receivedCents,
              meetingValueCents: d.meetingValueCents,
            }),
          ),
          // Vendido por dia no período anterior equivalente (mesmo escopo e filtros).
          previousDaily: prevDays
            ? prevDays.map((d) => numeric({ date: d.date, soldCents: d.soldCents }))
            : days.map((d) => numeric({ date: d.prevDate, soldCents: d.prevSoldCents })),
          bySdr,
          byCloser,
          leads: [...rows],
          page: q.page ?? 1,
          pageSize: q.pageSize ?? 20,
          totalLeads: Number(metrics[0]!.leads),
          from: start.toISOString(),
          to: end.toISOString(),
          saleBonus,
          sold,
          asSdr,
        };
      },
      { isolationLevel: 'repeatable read' },
    );
    if (opts.audit !== false)
      await this.audit.record({
        actorId: u.id,
        action: 'report.view',
        entityType: 'report',
        data: { ids: result.leads.map((r) => r.id) },
      });
    const { saleBonus, sold, asSdr, ...rest } = result;
    // Renda extra (NPAC-48): o SDR vê a dele e a liderança a de todos; o closer não recebe.
    if (isLeader(u.role)) return { ...rest, saleBonus };
    // SDR e Closer (NPAC-90): a tela do closer, com a renda extra e as reuniões dele como SDR.
    if (asSdr) return { ...rest, saleBonus, asSdr };
    if (!soSdr(u) || !sold) return rest;
    // Vendas do SDR (NPAC-51, "1A"): contam ao marcar; liderança e closer, só a venda registrada.
    const sdrRows = sold.filter((r) => r.kind === 'sdr');
    const closerRows = sold.filter((r) => r.kind === 'closer');
    const metrics: Record<string, unknown> = {
      ...rest.metrics,
      sales: sdrRows.reduce((a, r) => a + r.sales, 0),
    };
    return {
      ...rest,
      metrics: dropSales(metrics),
      byProduct: [],
      previousDaily: [],
      daily: rest.daily.map(dropSales),
      bySdr: withSdrSales(rest.bySdr.map(dropSales), sdrRows, {
        leads: 0,
        p0: 0,
        p1: 0,
        p2: 0,
        descobrindo: 0,
        direct: 0,
        follow: 0,
        meetings: 0,
        done: 0,
        noShow: 0,
      }),
      byCloser: withSdrSales(rest.byCloser.map(dropSales), closerRows, {
        meetings: 0,
        done: 0,
        noShow: 0,
        noShowBps: null,
      }),
      saleBonus,
    };
  }
  /**
   * Só as linhas por SDR e por closer do mês (o que `GET /team` usa), com as mesmas consultas da
   * busca: sem métricas, série diária, produtos nem página.
   */
  async peopleOfMonth(tx: Tx) {
    const { start, end } = window({ period: 'MONTH' });
    const r = await people(tx, baseCtes({ period: 'MONTH' }, start, end), start, end);
    return { ...r, from: start.toISOString(), to: end.toISOString() };
  }
  async csv(u: AuthUser, query: ReportQuery) {
    const q = { ...query, sdrId: sdrDoFiltro(u, query.sdrId) };
    // "Tudo": sem recorte de data de criação (filtros continuam valendo).
    const created =
      q.period === 'ALL'
        ? sql`true`
        : (() => {
            const { start, end } = window(q);
            return sql`l.created_at>=${start.toISOString()} and l.created_at<${end.toISOString()}`;
          })();
    const rows = await withUser(this.db, u.id, (tx) =>
      tx.execute<{
        id: string;
        name: string;
        phone_enc: Buffer | null;
        instagram: string | null;
        email_enc: Buffer | null;
        tier: string;
      }>(
        sql`select l.id,l.name,l.phone_enc,l.instagram,l.email_enc,l.tier from leads l join pipeline_stages s on s.id=l.stage_id where ${scope(q)} and ${created} order by l.created_at,l.id limit 10001`,
      ),
    );
    if (rows.length > 10000)
      throw new BadRequestException('Reduza o período para exportar até 10 mil leads');
    await this.audit.record({
      actorId: u.id,
      action: 'report.export.csv',
      entityType: 'report',
      data: { count: rows.length },
    });
    return toCsv([
      ['Nome', 'Telefone', 'Instagram', 'E-mail', 'Perfil'],
      ...rows.map((r) => [
        r.name,
        r.phone_enc ? this.crypto.decrypt(r.phone_enc) : '',
        r.instagram ?? '',
        r.email_enc ? this.crypto.decrypt(r.email_enc) : '',
        TIER_LABELS[r.tier as Tier] ?? r.tier,
      ]),
    ]);
  }
  /**
   * Relatório do período em CSV: os mesmos números da tela (resumo, por SDR, closer e produto),
   * sem contato de lead. O SDR recebe sem os valores de venda (`search` já corta).
   */
  async exportReport(u: AuthUser, q: ReportQuery) {
    const r = await this.search(u, { ...q, page: 1, pageSize: 1 }, { audit: false });
    await this.audit.record({
      actorId: u.id,
      action: 'report.export.period',
      entityType: 'report',
    });
    const reais = (c: number) => (c / 100).toFixed(2).replace('.', ',');
    const pct = (bps: number) => (bps / 100).toFixed(2).replace('.', ',');
    const fmt = (key: string, v: unknown) =>
      key.endsWith('Cents')
        ? reais(Number(v ?? 0))
        : key.endsWith('Bps')
          ? v === null
            ? '' // taxa sem divisor: célula vazia ("-" viraria "'-" pela neutralização de fórmula)
            : pct(Number(v ?? 0))
          : (v ?? 0);
    const day = (iso: string) =>
      new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo' }).format(new Date(iso));
    const lastDay = new Date(new Date(r.to).getTime() - 1).toISOString();
    // No CSV do SDR entra o valor a receber pelas vendas que ele marcou (NPAC-51).
    const m: Record<string, unknown> = {
      ...r.metrics,
      ...(!isLeader(u.role) && 'saleBonus' in r ? { saleBonusCents: r.saleBonus?.cents ?? 0 } : {}),
      // SDR e Closer: o valor por reuniões é só o dos leads dele, como na tela; as contagens são as da tela do closer.
      ...('asSdr' in r && r.asSdr ? { meetingValueCents: r.asSdr.meetingValueCents } : {}),
    };
    const indicators: [string, string][] = [
      ['leads', 'Leads novos'],
      ['p0', 'P0'],
      ['p1', 'P1'],
      ['p2', 'P2'],
      ['descobrindo', 'Descobrindo renda'],
      ['meetings', 'Agendamentos'],
      ['direct', 'Direto'],
      ['follow', 'Follow'],
      ['done', 'Realizadas'],
      ['noShow', 'No-show'],
      ['rescheduled', 'Remarcadas'],
      ['attendanceBps', 'Comparecimento (%)'],
      ['noShowBps', 'No-show (%)'],
      ['meetingValueCents', 'Valor por reuniões realizadas (R$)'],
      ['sales', 'Vendas'],
      ['saleBonusCents', 'Valor por vendas feitas (R$)'],
      ['soldCents', 'Vendido (R$)'],
      ['receivedCents', 'Recebido no período (R$)'],
      ['outstandingCents', 'A receber das vendas do período (R$)'],
      ['conversionBps', 'Conversão (%)'],
    ];
    const table = (title: string, rows: Record<string, unknown>[], cols: [string, string][]) => {
      const present = cols.filter(([k]) => rows.some((row) => row[k] !== undefined));
      if (!rows.length) return [[], [title], ['Nenhum resultado no período']];
      return [
        [],
        [title],
        ['Nome', ...present.map(([, label]) => label)],
        ...rows.map((row) => [row.name, ...present.map(([k]) => fmt(k, row[k]))]),
      ];
    };
    const people: [string, string][] = [
      ['leads', 'Leads'],
      ['p0', 'P0'],
      ['p1', 'P1'],
      ['p2', 'P2'],
      ['descobrindo', 'Descobrindo renda'],
      ['direct', 'Direto'],
      ['follow', 'Follow'],
      ['meetings', 'Agendados'],
      ['done', 'Realizadas'],
      ['noShow', 'No-show'],
      ['sales', 'Vendas'],
      ['soldCents', 'Vendido (R$)'],
      ['ticketCents', 'Ticket médio (R$)'],
      ['conversionBps', 'Conversão (%)'],
      ['noShowBps', 'No-show (%)'],
    ];
    return toCsv([
      ['Relatório NPAC'],
      ['Período', `${day(r.from)} a ${day(lastDay)}`],
      [],
      ['Resumo'],
      ['Indicador', 'Valor'],
      ...indicators.filter(([k]) => m[k] !== undefined).map(([k, label]) => [label, fmt(k, m[k])]),
      ...table('Por SDR', r.bySdr, people),
      ...table('Por closer', r.byCloser, people),
      ...(soSdr(u) ? [] : table('Por produto', r.byProduct, people)),
    ]);
  }
  async summary(u: AuthUser, q: ReportQuery) {
    const r = await this.search(u, q);
    const m = r.metrics;
    const money = (v: unknown) =>
      new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(
        Number(v) / 100,
      );
    await this.audit.record({
      actorId: u.id,
      action: 'report.export.summary',
      entityType: 'report',
    });
    if (soSdr(u))
      return {
        // Vendas do SDR (NPAC-51): as que ele marcou e o valor a receber por elas, nunca o R$ da venda.
        text: `NPAC Corporation\nLeads: ${m.leads}\nReuniões: ${m.meetings}\nReuniões realizadas: ${m.done}\nNo-show / Remarcados: ${Number(m.noShow) + Number(m.rescheduled)}\nValor a receber por reunião realizada: ${money(m.meetingValueCents)}\nVendas: ${m.sales}\nValor a receber por venda feita: ${money(('saleBonus' in r && r.saleBonus?.cents) || 0)}`,
      };
    return {
      text: `NPAC Corporation\nLeads: ${m.leads}\nReuniões: ${m.meetings}\nVendas: ${m.sales}\nVendido: ${money(m.soldCents)}\nRecebido: ${money(m.receivedCents)}\nA receber das vendas do período: ${money(m.outstandingCents)}`,
    };
  }
}
