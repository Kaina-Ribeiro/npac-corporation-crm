import type { Tx } from '@npac/db';
import { TIERS, type Tier } from '@npac/shared';
import { sql } from 'drizzle-orm';
import {
  baseCtes,
  meetingValue,
  proprioLead,
  metricsSql,
  numeric,
  people,
  scope,
  sdrSaleBonus,
  sdrSales,
  type ReportQuery,
} from './reports.service.js';

/**
 * Dados do relatório do SDR (NPAC-95, Igor 01/12/2026, "1A, 2A, 3A, 4A, 5B"). Os números da tela saem das mesmas
 * consultas de `reports.service.ts` (`baseCtes`, `metricsSql`, `people`, `sdrSales`, `sdrSaleBonus`): realizada = só a
 * primeira do lead, no dia da reunião (NPAC-83); venda do SDR = a que ele marcou, ou a registrada sem marcação (3A).
 * Tudo sob a RLS de quem pede (`tx` vem de `withUser`).
 */

export type Periodo = { start: Date; end: Date };
const PERFIS = [...TIERS] as Tier[];

export type LinhaCloser = {
  id: string;
  name: string;
  meetings: number;
  done: number;
  noShow: number;
  sales: number;
  /** Só liderança. */
  soldCents?: number;
};
export type ConfReuniao = {
  at: Date;
  lead: string;
  tier: Tier;
  closer: string | null;
  outcome: 'DONE' | 'NO_SHOW' | 'RESCHEDULED';
  conta: boolean;
  motivo: string | null;
  cents: number;
};
export type ConfVenda = {
  at: Date;
  lead: string;
  product: string;
  closer: string | null;
  registrada: boolean;
  situacao: string;
  conta: boolean;
  cents: number;
};

export type SdrData = {
  sdr: { id: string; name: string };
  resumo: {
    leads: number;
    meetings: number;
    done: number;
    sales: number;
    noShow: number;
    /** Fração (0,5 = 50%); nula sem realizada nem no-show. */
    attendance: number | null;
  };
  ganhos: {
    porPerfil: { tier: Tier; done: number; cents: number }[];
    reunioesCents: number;
    vendas: number;
    rendaExtraCents: number;
    totalCents: number;
  };
  perfis: Record<Tier, number>;
  origem: { direct: number; follow: number };
  reunioes: {
    meetings: number;
    done: number;
    noShow: number;
    rescheduled: number;
    canceled: number;
    pending: number;
    attendance: number | null;
    noShowRate: number | null;
  };
  produtos: { id: string; name: string; sales: number; registered: number }[];
  /** Só liderança (o SDR não recebe R$ de venda, pedido de 04/11/2026). */
  financeiro?: {
    contractedCents: number;
    receivedCents: number;
    ticketCents: number | null;
    discountCents: number;
    discounted: number;
    registered: number;
    reversed: number;
  };
  closers: LinhaCloser[];
  conversao: { tier: Tier; leads: number; scheduled: number; done: number; bought: number }[];
  conferencia: { reunioes: ConfReuniao[]; vendas: ConfVenda[] };
};

/** Conferência (NPAC-98): a reunião e a venda do próprio lead aparecem, sem entrar no valor. */
const MOTIVO_PROPRIO = 'O SDR foi o closer do próprio lead: não recebe';
const n = (v: unknown) => Number(v ?? 0);
const taxa = (bps: unknown, base: number) => (base > 0 ? n(bps) / 10000 : null);

export async function sdrData(
  tx: Tx,
  pedido: ReportQuery,
  sdr: { id: string; name: string },
  w: Periodo,
  lider: boolean,
): Promise<SdrData> {
  // Só período e SDR: os outros filtros da tela deixariam o relatório de pagamento pela metade.
  const q: ReportQuery = {
    period: pedido.period,
    from: pedido.from,
    to: pedido.to,
    month: pedido.month,
    sdrId: sdr.id,
  };
  const s = w.start.toISOString();
  const e = w.end.toISOString();
  const ctes = baseCtes(q, w.start, w.end);
  const m = numeric(
    (await tx.execute<Record<string, unknown>>(metricsSql(ctes, w.start, w.end)))[0]!,
  );

  // Só as que pagam: a do próprio lead (NPAC-98) fica em Reuniões realizadas, fora dos ganhos.
  const porPerfilRows = await tx.execute<{ tier: Tier; done: number; cents: number }>(
    sql`${ctes} select l.tier::text as tier,count(*) filter(where ${proprioLead} is not true) as done,coalesce(sum(${meetingValue}),0) as cents
      from calls m join scope l on l.id=m.lead_id
      where m.outcome='DONE' and m.outcome_at>=${s} and m.outcome_at<${e} group by l.tier`,
  );
  const porPerfil = PERFIS.map((tier) => {
    const r = porPerfilRows.find((x) => x.tier === tier);
    return { tier, done: n(r?.done), cents: n(r?.cents) };
  });

  const [extra] = await tx.execute<Record<string, unknown>>(
    sql`${ctes} select count(*) filter(where m.canceled_at>=${s} and m.canceled_at<${e}) as canceled,
      count(*) filter(where m.canceled_at is null and m.outcome is null and m.created_at>=${s} and m.created_at<${e}) as pending
      from meetings m where m.lead_id in(select id from scope)`,
  );

  const sold = await sdrSales(tx, q, w.start, w.end);
  const vendas = sold.find((r) => r.kind === 'sdr' && r.id === sdr.id)?.sales ?? 0;
  const bonus = await sdrSaleBonus(tx, sdr.id, w.start, w.end, false);

  const produtos = (
    await tx.execute<Record<string, unknown>>(
      sql`with scope as(select l.id from leads l join pipeline_stages s on s.id=l.stage_id where ${scope(q)}),
      sold as(
        select k.product_id,exists(select 1 from deals d where d.lead_id=k.lead_id and d.reversed_at is null) as registered
          from sdr_sale_marks k where k.canceled_at is null and k.marked_at>=${s} and k.marked_at<${e}
            and k.lead_id in(select id from scope) and k.sdr_id=${sdr.id}
        union all
        select d.product_id,true from deals d
          where d.reversed_at is null and d.closed_at>=${s} and d.closed_at<${e} and d.lead_id in(select id from scope) and d.sdr_id=${sdr.id}
            and not exists(select 1 from sdr_sale_marks k where k.lead_id=d.lead_id and k.canceled_at is null))
      select p.id,p.name,count(x.product_id) as sales,count(*) filter(where x.registered) as registered
        from products p left join sold x on x.product_id=p.id
       group by p.id,p.name,p.active having p.active or count(x.product_id)>0
       order by count(x.product_id) desc,p.name`,
    )
  ).map((r) => ({
    id: r.id as string,
    name: r.name as string,
    sales: n(r.sales),
    registered: n(r.registered),
  }));

  let financeiro: SdrData['financeiro'];
  if (lider) {
    const [f] = await tx.execute<Record<string, unknown>>(
      sql`${ctes} select coalesce(sum(greatest(d.catalog_price_cents-d.total_cents,0)),0) as discount,
        count(*) filter(where d.catalog_price_cents>d.total_cents) as discounted,
        (select count(*) from deals r where r.lead_id in(select id from scope) and r.sdr_id=${sdr.id}
          and r.reversed_at>=${s} and r.reversed_at<${e}) as reversed
        from deals d where d.id in(select id from sales)`,
    );
    const registered = n(m.sales);
    financeiro = {
      contractedCents: n(m.soldCents),
      receivedCents: n(m.receivedCents),
      ticketCents: registered ? Math.round(n(m.soldCents) / registered) : null,
      discountCents: n(f?.discount),
      discounted: n(f?.discounted),
      registered,
      reversed: n(f?.reversed),
    };
  }

  // Por closer: agendamentos, realizadas e no-show da tela; vendas do SDR por closer (3A); faturamento só liderança.
  const { byCloser } = await people(tx, ctes, w.start, w.end);
  const vendasCloser = new Map(sold.filter((r) => r.kind === 'closer').map((r) => [r.id, r]));
  const closers: LinhaCloser[] = byCloser.map((r) => ({
    id: r.id as string,
    name: r.name as string,
    meetings: n(r.meetings),
    done: n(r.done),
    noShow: n(r.noShow),
    sales: vendasCloser.get(r.id as string)?.sales ?? 0,
    ...(lider ? { soldCents: n(r.soldCents) } : {}),
  }));
  for (const r of vendasCloser.values())
    if (!closers.some((c) => c.id === r.id))
      closers.push({
        id: r.id,
        name: r.name,
        meetings: 0,
        done: 0,
        noShow: 0,
        sales: r.sales,
        ...(lider ? { soldCents: 0 } : {}),
      });

  // Conversão por perfil (2A): os leads recebidos no período e o que aconteceu com eles até agora.
  const turma = await tx.execute<Record<string, unknown>>(
    sql`with c as(select l.id,l.tier::text as tier from leads l join pipeline_stages s on s.id=l.stage_id
        where ${scope(q)} and l.created_at>=${s} and l.created_at<${e})
      select c.tier,count(*) as leads,
        count(*) filter(where exists(select 1 from meetings m where m.lead_id=c.id and m.canceled_at is null)) as scheduled,
        count(*) filter(where exists(select 1 from meetings m where m.lead_id=c.id and m.canceled_at is null and m.outcome='DONE')) as done,
        count(*) filter(where exists(select 1 from sdr_sale_marks k where k.lead_id=c.id and k.canceled_at is null)
          or exists(select 1 from deals d where d.lead_id=c.id and d.reversed_at is null)) as bought
      from c group by c.tier`,
  );
  const conversao = PERFIS.map((tier) => {
    const r = turma.find((x) => x.tier === tier);
    return {
      tier,
      leads: n(r?.leads),
      scheduled: n(r?.scheduled),
      done: n(r?.done),
      bought: n(r?.bought),
    };
  });

  const conferencia = await conferenciaDoSdr(tx, ctes, q, sdr.id, s, e);
  const done = n(m.done);
  const noShow = n(m.noShow);
  return {
    sdr,
    resumo: {
      leads: n(m.leads),
      meetings: n(m.meetings),
      done,
      sales: vendas,
      noShow,
      attendance: taxa(m.attendanceBps, done + noShow),
    },
    ganhos: {
      porPerfil,
      reunioesCents: n(m.meetingValueCents),
      vendas: bonus.count,
      rendaExtraCents: bonus.cents,
      totalCents: n(m.meetingValueCents) + bonus.cents,
    },
    perfis: { P0: n(m.p0), P1: n(m.p1), P2: n(m.p2), DESCOBRINDO: n(m.descobrindo) } as Record<
      Tier,
      number
    >,
    origem: { direct: n(m.direct), follow: n(m.follow) },
    reunioes: {
      meetings: n(m.meetings),
      done,
      noShow,
      rescheduled: n(m.rescheduled),
      canceled: n(extra?.canceled),
      pending: n(extra?.pending),
      attendance: taxa(m.attendanceBps, done + noShow),
      // No show ÷ marcadas, igual ao Painel comercial (NPAC-97, 4A); sem marcada, sem taxa.
      noShowRate: m.noShowBps === null || m.noShowBps === undefined ? null : n(m.noShowBps) / 10000,
    },
    produtos,
    ...(financeiro ? { financeiro } : {}),
    closers,
    conversao,
    conferencia,
  };
}

/**
 * Conferência dos ganhos (4A): cada reunião com resultado no período (realizada e no-show pelo dia da reunião, remarcada
 * pelo dia do resultado) e se entrou no valor; cada venda marcada (também as canceladas) e as registradas sem marcação. A soma do
 * que entrou é o total a receber.
 */
async function conferenciaDoSdr(
  tx: Tx,
  ctes: ReturnType<typeof baseCtes>,
  q: ReportQuery,
  sdrId: string,
  s: string,
  e: string,
): Promise<SdrData['conferencia']> {
  const reunioes = (
    await tx.execute<Record<string, unknown>>(
      sql`${ctes} select m.id,l.name as lead,l.tier::text as tier,u.name as closer,m.outcome::text as outcome,
        case when m.outcome='RESCHEDULED' then m.outcome_at else m.scheduled_at end as at,(f.id is not null) as first,(${proprioLead}) as proprio,${meetingValue} as cents
        from meetings m join leads l on l.id=m.lead_id left join "user" u on u.id=m.closer_id left join first_done f on f.id=m.id
        where m.lead_id in(select id from scope) and m.canceled_at is null and m.outcome is not null
          and ((m.outcome<>'RESCHEDULED' and m.scheduled_at>=${s} and m.scheduled_at<${e})
            or (m.outcome='RESCHEDULED' and m.outcome_at>=${s} and m.outcome_at<${e}))
        order by 6,m.id`,
    )
  ).map((r): ConfReuniao => {
    const outcome = r.outcome as ConfReuniao['outcome'];
    const tier = r.tier as Tier;
    const primeira = outcome === 'DONE' && r.first === true;
    // NPAC-98: o SDR que é o closer do próprio lead não ganha pela reunião.
    const proprio = r.proprio === true;
    const conta = primeira && !proprio;
    const motivo =
      outcome === 'NO_SHOW'
        ? 'No-show'
        : outcome === 'RESCHEDULED'
          ? 'Remarcada'
          : !primeira
            ? '2ª reunião realizada do mesmo lead (só a primeira conta)'
            : proprio
              ? MOTIVO_PROPRIO
              : tier === 'DESCOBRINDO'
                ? 'Descobrindo renda vale R$ 0,00'
                : null;
    return {
      at: new Date(r.at as string),
      lead: r.lead as string,
      tier,
      closer: (r.closer as string | null) ?? null,
      outcome,
      conta,
      motivo,
      cents: conta ? n(r.cents) : 0,
    };
  });

  // Marcações pela data da marcação, como a renda extra (`sdrSaleBonus`); o lead pode estar fora do acesso de quem pede.
  // O closer é o da venda (o da marcação, que decide o motivo); as canceladas antes da 0103 não têm: vale o da reunião.
  const marcas = (
    await tx.execute<Record<string, unknown>>(
      sql`select k.marked_at as at,l.name as lead,p.name as product,uc.name as closer,k.bonus_cents,k.canceled_at,k.method,k.closer_id=k.sdr_id as proprio,
        exists(select 1 from deals d where d.lead_id=k.lead_id and d.reversed_at is null) as registered
        from sdr_sale_marks k join products p on p.id=k.product_id left join leads l on l.id=k.lead_id
        left join meetings m on m.id=k.meeting_id left join "user" uc on uc.id=coalesce(k.closer_id,m.closer_id,l.closer_id)
        where k.sdr_id=${sdrId} and k.marked_at>=${s} and k.marked_at<${e} order by k.marked_at,k.id`,
    )
  ).map((r): ConfVenda => {
    const cancelada = r.canceled_at !== null && r.canceled_at !== undefined;
    // NPAC-96 ("1C"): venda no boleto não gera renda extra (a forma do registro vale sobre a do SDR).
    const boleto = r.method === 'BANK_SLIP';
    const proprio = r.proprio === true;
    const paga = !cancelada && !boleto && !proprio;
    return {
      at: new Date(r.at as string),
      lead: (r.lead as string | null) ?? 'Lead fora do seu acesso',
      product: r.product as string,
      closer: (r.closer as string | null) ?? null,
      registrada: r.registered === true,
      situacao: cancelada
        ? `Cancelada em ${diaCurto(new Date(r.canceled_at as string))} (venda estornada ou o lead saiu da Venda)`
        : boleto
          ? 'Venda no boleto: não gera renda extra'
          : proprio
            ? MOTIVO_PROPRIO
            : 'Ativa',
      conta: paga,
      cents: paga ? n(r.bonus_cents) : 0,
    };
  });

  const semMarca = (
    await tx.execute<Record<string, unknown>>(
      sql`with scope as(select l.id from leads l join pipeline_stages s on s.id=l.stage_id where ${scope(q)})
        select d.closed_at as at,l.name as lead,p.name as product,u.name as closer,d.closer_id=d.sdr_id as proprio from deals d
        join leads l on l.id=d.lead_id join products p on p.id=d.product_id left join "user" u on u.id=d.closer_id
        where d.reversed_at is null and d.closed_at>=${s} and d.closed_at<${e} and d.lead_id in(select id from scope)
          and d.sdr_id=${sdrId} and not exists(select 1 from sdr_sale_marks k where k.lead_id=d.lead_id and k.canceled_at is null)
        order by d.closed_at,d.id`,
    )
  ).map((r): ConfVenda => ({
    at: new Date(r.at as string),
    lead: r.lead as string,
    product: r.product as string,
    closer: (r.closer as string | null) ?? null,
    registrada: true,
    situacao:
      r.proprio === true
        ? MOTIVO_PROPRIO
        : 'Venda registrada pelo closer sem marcação do SDR: não gera renda extra',
    conta: false,
    cents: 0,
  }));

  return {
    reunioes,
    vendas: [...marcas, ...semMarca].sort((a, b) => a.at.getTime() - b.at.getTime()),
  };
}

const diaCurto = (d: Date) =>
  new Intl.DateTimeFormat('pt-BR', {
    timeZone: 'America/Sao_Paulo',
    day: '2-digit',
    month: '2-digit',
  }).format(d);

/** SDRs da planilha da equipe (5B): quem prospecta e está ativo, e quem saiu mas teve movimento no período. */
export async function sdrsDaEquipe(tx: Tx, w: Periodo): Promise<{ id: string; name: string }[]> {
  const s = w.start.toISOString();
  const e = w.end.toISOString();
  return tx.execute<{ id: string; name: string }>(
    sql`select u.id,u.name from "user" u
      where (u.active and u.can_prospect)
        or exists(select 1 from leads l where l.sdr_id=u.id and l.deleted_at is null and l.created_at>=${s} and l.created_at<${e})
        or exists(select 1 from meetings m join leads l on l.id=m.lead_id where l.sdr_id=u.id and l.deleted_at is null
          and m.canceled_at is null and (m.scheduled_at>=${s} and m.scheduled_at<${e} or m.outcome='RESCHEDULED' and m.outcome_at>=${s} and m.outcome_at<${e}))
        or exists(select 1 from sdr_sale_marks k where k.sdr_id=u.id and k.marked_at>=${s} and k.marked_at<${e})
      order by u.name`,
  );
}
