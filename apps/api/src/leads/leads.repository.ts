import { Injectable } from '@nestjs/common';
import { leads, meetings, pipelineStages, user, type Tx } from '@npac/db';
import {
  spDayRange,
  type IncomeBand,
  type LeadSource,
  type LostReason,
  type StageKey,
  type Tier,
} from '@npac/shared';
import {
  and,
  asc,
  count,
  desc,
  eq,
  gte,
  ilike,
  inArray,
  isNull,
  lt,
  notInArray,
  or,
  sql,
  type SQL,
} from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';

export interface LeadRow {
  id: string;
  name: string;
  phoneEnc: Buffer | null;
  instagram: string | null;
  emailEnc: Buffer | null;
  incomeBand: IncomeBand;
  source: LeadSource;
  sourceOther: string | null;
  tier: Tier;
  stageKey: StageKey;
  sdrId: string;
  sdrName: string;
  closerId: string | null;
  closerName: string | null;
  nextContactAt: Date | null;
  summary: string | null;
  paymentProductId: string | null;
  paymentAmountCents: number | null;
  paymentEntryCents: number | null;
  paymentEntryPaid: boolean;
  lostReason: LostReason | null;
  lostReasonOther: string | null;
  saleToRegister: boolean;
  soldProductId: string | null;
  /** NPAC-91: horário do último no-show do lead (marca do card, para sempre). */
  ultimoNoShow: Date | string | null;
  /** NPAC-91: horário da última reunião do lead, se ela foi realizada. */
  ultimaRealizada: Date | string | null;
  version: number;
  createdAt: Date;
}

export type LeadSearch =
  | { kind: 'phone'; bidx: string }
  | { kind: 'email'; bidx: string }
  | { kind: 'instagram'; handle: string }
  | { kind: 'text'; term: string; handle: string | null };

export interface LeadFilters {
  search?: LeadSearch;
  stage?: StageKey;
  tier?: Tier;
  sdrId?: string;
  closerId?: string;
  source?: LeadSource;
  period?: 'TODAY' | 'TOMORROW' | 'WEEK' | 'OVERDUE' | 'NO_DATE' | 'RANGE';
  from?: string;
  to?: string;
  sort?: 'createdAt' | 'name' | 'nextContactAt' | 'meetingAt';
  direction?: 'asc' | 'desc';
}

export type LeadInsert = typeof leads.$inferInsert;

const closer = alias(user, 'closer');

const escapeLike = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`);

/**
 * Acesso a dados de leads. Recebe sempre a transação de `withUser`: a visibilidade
 * é decidida pela RLS no Postgres, nunca aqui.
 */
@Injectable()
export class LeadsRepository {
  async stageId(tx: Tx, key: StageKey): Promise<string | undefined> {
    const [row] = await tx
      .select({ id: pipelineStages.id })
      .from(pipelineStages)
      .where(eq(pipelineStages.key, key));
    return row?.id;
  }

  async activeUserFlags(
    tx: Tx,
    id: string,
  ): Promise<{ canProspect: boolean; canClose: boolean } | undefined> {
    const [row] = await tx
      .select({ canProspect: user.canProspect, canClose: user.canClose })
      .from(user)
      .where(and(eq(user.id, id), eq(user.active, true)));
    return row;
  }

  async insert(tx: Tx, values: LeadInsert): Promise<string> {
    const [row] = await tx.insert(leads).values(values).returning({ id: leads.id });
    if (!row) throw new Error('insert de lead não retornou id');
    return row.id;
  }

  async findById(tx: Tx, id: string): Promise<LeadRow | undefined> {
    // Excluído responde 404 como inexistente, igual a lockLead (a liderança ainda o vê na RLS).
    const [row] = await this.baseQuery(tx).where(and(eq(leads.id, id), isNull(leads.deletedAt)));
    return row;
  }

  async list(
    tx: Tx,
    filters: LeadFilters,
    page: number,
    pageSize: number,
  ): Promise<{ rows: LeadRow[]; total: number }> {
    const where = this.where(filters);
    const rows = await this.baseQuery(tx)
      .where(where)
      .orderBy(this.order(filters), desc(leads.id))
      .limit(pageSize)
      .offset((page - 1) * pageSize);
    const [totalRow] = await tx
      .select({ n: count() })
      .from(leads)
      .innerJoin(pipelineStages, eq(pipelineStages.id, leads.stageId))
      .where(where);
    return { rows, total: totalRow?.n ?? 0 };
  }

  /** Linhas do CSV de leads (até 10 001, para o chamador recusar acima de 10 mil). */
  /**
   * Linhas da planilha (NPAC-80): tudo o que a ficha do lead tem. Reunião e venda vêm por
   * subconsulta (uma linha por lead, sem multiplicar), sob a RLS de quem exporta.
   */
  exportRows(tx: Tx, filters: LeadFilters, created?: { start: Date; end: Date }, ids?: string[]) {
    // Nome inteiro da tabela nas subconsultas correlacionadas (CLAUDE.md, Banco).
    const lastMeeting = (col: SQL) => sql`(
      select ${col} from meetings m left join "user" mc on mc.id = m.closer_id
      where m.lead_id = "leads"."id" and m.canceled_at is null
      order by m.scheduled_at desc, m.id desc limit 1)`;
    const activeDeal = (col: SQL) => sql`(
      select ${col} from deals d where d.lead_id = "leads"."id" and d.reversed_at is null
      order by d.closed_at desc limit 1)`;
    const productName = (id: SQL) =>
      sql<string | null>`(select p.name from products p where p.id = ${id})`;
    return tx
      .select({
        name: leads.name,
        phoneEnc: leads.phoneEnc,
        instagram: leads.instagram,
        emailEnc: leads.emailEnc,
        incomeBand: leads.incomeBand,
        tier: leads.tier,
        source: leads.source,
        sourceOther: leads.sourceOther,
        stage: pipelineStages.label,
        sdrName: user.name,
        closerName: closer.name,
        nextContactAt: leads.nextContactAt,
        summary: leads.summary,
        paymentProduct: productName(sql`"leads"."payment_product_id"`),
        paymentAmountCents: leads.paymentAmountCents,
        paymentEntryCents: leads.paymentEntryCents,
        paymentEntryPaid: leads.paymentEntryPaid,
        soldProduct: productName(sql`"leads"."sold_product_id"`),
        dealProduct: activeDeal(sql`d.product_name`).mapWith(String),
        dealClosedAt: activeDeal(sql`d.closed_at`).mapWith(leads.createdAt),
        dealTotalCents: activeDeal(sql`d.total_cents`).mapWith(Number),
        lostReason: leads.lostReason,
        lostReasonOther: leads.lostReasonOther,
        meetingAt: lastMeeting(sql`m.scheduled_at`).mapWith(leads.createdAt),
        meetingOutcome: lastMeeting(sql`m.outcome`).mapWith(String),
        meetingCloser: lastMeeting(sql`mc.name`).mapWith(String),
        createdAt: leads.createdAt,
        updatedAt: leads.updatedAt,
      })
      .from(leads)
      .innerJoin(pipelineStages, eq(pipelineStages.id, leads.stageId))
      .innerJoin(user, eq(user.id, leads.sdrId))
      .leftJoin(closer, eq(closer.id, leads.closerId))
      .where(
        and(
          this.where(filters),
          created ? gte(leads.createdAt, created.start) : undefined,
          created ? lt(leads.createdAt, created.end) : undefined,
          ids ? inArray(leads.id, ids) : undefined,
        ),
      )
      .orderBy(asc(leads.createdAt), asc(leads.id))
      .limit(10_001);
  }

  private baseQuery(tx: Tx) {
    return tx
      .select({
        id: leads.id,
        name: leads.name,
        phoneEnc: leads.phoneEnc,
        instagram: leads.instagram,
        emailEnc: leads.emailEnc,
        incomeBand: leads.incomeBand,
        source: leads.source,
        sourceOther: leads.sourceOther,
        tier: leads.tier,
        stageKey: pipelineStages.key,
        sdrId: leads.sdrId,
        sdrName: user.name,
        closerId: leads.closerId,
        closerName: closer.name,
        nextContactAt: leads.nextContactAt,
        summary: leads.summary,
        paymentProductId: leads.paymentProductId,
        paymentAmountCents: leads.paymentAmountCents,
        paymentEntryCents: leads.paymentEntryCents,
        paymentEntryPaid: leads.paymentEntryPaid,
        soldProductId: leads.soldProductId,
        lostReason: leads.lostReason,
        lostReasonOther: leads.lostReasonOther,
        // Venda a registrar (NPAC-39): em Venda sem venda ativa; função do banco (0038).
        saleToRegister: sql<boolean>`lead_sale_pending(${leads.id})`,
        // NPAC-91 (Igor, 01/12/2026): marcas do card. O último no-show fica para sempre ("3B"); a
        // reunião realizada vale enquanto é a última do lead (o aviso aparece só no Agendado, "2A").
        ultimoNoShow: sql<Date | string | null>`(select max(m.scheduled_at) from meetings m
          where m.lead_id = "leads"."id" and m.outcome = 'NO_SHOW' and m.canceled_at is null)`,
        ultimaRealizada: sql<Date | string | null>`(select case when m.outcome = 'DONE'
          then m.scheduled_at end from meetings m
          where m.lead_id = "leads"."id" and m.canceled_at is null
          order by m.scheduled_at desc limit 1)`,
        version: leads.version,
        createdAt: leads.createdAt,
      })
      .from(leads)
      .innerJoin(pipelineStages, eq(pipelineStages.id, leads.stageId))
      .innerJoin(user, eq(user.id, leads.sdrId))
      .leftJoin(closer, eq(closer.id, leads.closerId))
      .$dynamic();
  }

  private where(f: LeadFilters): SQL | undefined {
    const parts: (SQL | undefined)[] = [isNull(leads.deletedAt)];
    if (f.search?.kind === 'phone') parts.push(eq(leads.phoneBidx, f.search.bidx));
    if (f.search?.kind === 'email') parts.push(eq(leads.emailBidx, f.search.bidx));
    if (f.search?.kind === 'instagram') parts.push(eq(leads.instagram, f.search.handle));
    if (f.search?.kind === 'text') {
      const byName = ilike(leads.name, `%${escapeLike(f.search.term)}%`);
      parts.push(f.search.handle ? or(byName, eq(leads.instagram, f.search.handle)) : byName);
    }
    if (f.stage) parts.push(eq(pipelineStages.key, f.stage));
    if (f.tier) parts.push(eq(leads.tier, f.tier));
    if (f.sdrId) parts.push(eq(leads.sdrId, f.sdrId));
    if (f.closerId) parts.push(eq(leads.closerId, f.closerId));
    if (f.source) parts.push(eq(leads.source, f.source));
    if (f.period === 'NO_DATE') parts.push(isNull(leads.nextContactAt));
    if (f.period === 'OVERDUE')
      parts.push(
        lt(leads.nextContactAt, spDayRange(new Date()).start),
        notInArray(pipelineStages.key, ['VENDA', 'PERDIDO']),
      );
    if (f.period && !['NO_DATE', 'OVERDUE'].includes(f.period)) {
      const now = new Date();
      let range = spDayRange(now);
      if (f.period === 'TOMORROW') range = spDayRange(range.end);
      if (f.period === 'WEEK')
        range.end = spDayRange(new Date(range.start.getTime() + 6 * 86_400_000)).end;
      if (f.period === 'RANGE' && f.from && f.to)
        range = {
          start: spDayRange(new Date(`${f.from}T12:00:00Z`)).start,
          end: spDayRange(new Date(`${f.to}T12:00:00Z`)).end,
        };
      parts.push(gte(leads.nextContactAt, range.start), lt(leads.nextContactAt, range.end));
    }
    return parts.length > 0 ? and(...parts) : undefined;
  }

  private order(f: LeadFilters): SQL {
    const column =
      f.sort === 'name'
        ? leads.name
        : f.sort === 'nextContactAt'
          ? leads.nextContactAt
          : f.sort === 'meetingAt'
            ? sql`(select min(${meetings.scheduledAt}) from ${meetings} where ${meetings.leadId} = ${leads.id} and ${meetings.canceledAt} is null)`
            : leads.createdAt;
    return sql`${f.direction === 'asc' ? asc(column) : desc(column)} nulls last`;
  }
}
