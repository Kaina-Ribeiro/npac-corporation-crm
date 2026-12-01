import { createHash, randomUUID } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  deals,
  leads,
  payments,
  pipelineStages,
  products,
  user,
  withUser,
  type Db,
  type Tx,
} from '@npac/db';
import { isLeader, soSdr, type AuthUser } from '@npac/shared';
import { and, asc, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { DB } from '../common/db/db.module.js';
import { recordActivity } from '../leads/activity.js';
import { lockLead } from '../leads/lead-mutations.service.js';
import {
  assertDirectSaleMethod,
  recordOwnLeadSaleMark,
  recordPaymentSaleMark,
} from '../leads/sale-mark.js';
import { assertIncomeKnown } from '../leads/stage-fields.js';
import { AvisosScheduler } from '../mentoria/avisos.scheduler.js';
import { InscricaoDaVenda } from '../mentoria/venda/inscricao-da-venda.js';
import type { SaleInput } from './schemas.js';

/** O que o registro de venda pede (ficha e cadastro em Venda Fechada). */
export type SaleCore = Pick<
  SaleInput,
  'productId' | 'closerId' | 'totalCents' | 'method' | 'entryCents' | 'installments' | 'requestKey'
>;

/**
 * Grava venda, entrada e parcelas na transação de quem chama (que já travou o lead e conferiu a
 * idempotência). `closedAt`: dia da venda informado no cadastro (NPAC-39); a entrada é recebida
 * nesse instante. Não mexe no lead: devolve a etapa Venda para quem chama. Com `inscricao`, a venda de
 * RDV, 2M ou 6M cria o mentorado no Acompanhamento na mesma transação (NPAC-56, G9): falhou, a venda
 * inteira volta. `inscricaoId`: a inscrição criada, para quem chama rearmar os avisos depois do commit.
 */
export async function insertSale(
  tx: Tx,
  u: AuthUser,
  lead: { id: string; sdrId: string; stageId: string },
  input: SaleCore,
  hash: string,
  closedAt?: Date,
  inscricao?: InscricaoDaVenda,
) {
  // Fora da liderança, a venda é sempre de quem registra (o closer; quem é SDR e Closer, NPAC-90).
  if (!isLeader(u.role) && input.closerId !== u.id) throw new ForbiddenException();
  await assertIncomeKnown(tx, lead.id, 'registrar a venda');
  const [product] = await tx
    .select({ id: products.id, name: products.name, priceCents: products.priceCents })
    .from(products)
    .innerJoin(user, eq(user.id, products.closerId))
    .where(
      and(
        eq(products.id, input.productId),
        eq(products.closerId, input.closerId),
        eq(products.active, true),
        eq(user.active, true),
        eq(user.canClose, true),
      ),
    );
  if (!product) throw new BadRequestException('Produto/closer inválido');
  const direct = input.method === 'CARD' || input.method === 'PIX';
  if (
    direct
      ? input.installments.length > 0 || input.entryCents !== 0
      : input.installments.length === 0 ||
        input.entryCents + input.installments.reduce((a, p) => a + p.amountCents, 0) !==
          input.totalCents ||
        input.installments.some((p) => p.dueAt.getTime() <= Date.now()) ||
        (input.method === 'PARTIAL'
          ? input.entryCents <= 0 || input.entryCents >= input.totalCents
          : input.entryCents !== 0)
  )
    throw new BadRequestException(
      'Entrada e parcelas precisam fechar o total; vencimentos devem ser futuros',
    );
  const [existing] = await tx
    .select({ id: deals.id })
    .from(deals)
    .where(and(eq(deals.leadId, lead.id), isNull(deals.reversedAt)));
  if (existing) throw new ConflictException('Este lead já tem uma venda ativa');
  const stages = await tx
    .select({ id: pipelineStages.id, key: pipelineStages.key })
    .from(pipelineStages)
    .where(inArray(pipelineStages.key, ['VENDA', 'EM_FOLLOW']));
  const venda = stages.find((s) => s.key === 'VENDA');
  if (!venda) throw new BadRequestException('Etapa de venda não configurada');
  // Venda a registrar (já em Venda) não tem etapa anterior real: o estorno volta para Em follow.
  const previousStageId =
    lead.stageId === venda.id
      ? (stages.find((s) => s.key === 'EM_FOLLOW')?.id ?? null)
      : lead.stageId;
  const when = closedAt ?? new Date();
  const [d] = await tx
    .insert(deals)
    .values({
      leadId: lead.id,
      productId: product.id,
      productName: product.name,
      catalogPriceCents: product.priceCents,
      closerId: input.closerId,
      sdrId: lead.sdrId,
      totalCents: input.totalCents,
      method: input.method,
      requestKey: input.requestKey,
      requestHash: hash,
      previousStageId,
      createdBy: u.id,
      closedAt: when,
    })
    .returning();
  const entry = direct ? input.totalCents : input.entryCents;
  if (entry)
    await tx.insert(payments).values({
      dealId: d!.id,
      amountCents: entry,
      dueAt: when,
      paidAt: when,
      paidBy: u.id,
      receiptKey: randomUUID(),
    });
  if (input.installments.length)
    await tx.insert(payments).values(
      input.installments.map((p) => ({
        dealId: d!.id,
        amountCents: p.amountCents,
        dueAt: p.dueAt,
      })),
    );
  const inscricaoId = inscricao ? await inscricao.criar(tx, d!.id, lead.id) : null;
  return { id: d!.id, stageId: venda.id, inscricaoId };
}

/** Hash do pedido para a idempotência por `requestKey`. */
export const requestHash = (input: unknown) =>
  createHash('sha256').update(JSON.stringify(input)).digest('hex');

@Injectable()
export class FinanceService {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly inscricao: InscricaoDaVenda,
    private readonly avisos: AvisosScheduler,
  ) {}
  /** SDR não vê R$ de venda (item 13): sem o preço e sem a ordem por preço. */
  async catalog(u: AuthUser) {
    const sdr = soSdr(u);
    const rows = await withUser(this.db, u.id, (tx) =>
      tx
        .select({
          id: products.id,
          name: products.name,
          closerId: products.closerId,
          closerName: user.name,
          priceCents: products.priceCents,
        })
        .from(products)
        .innerJoin(user, eq(user.id, products.closerId))
        .where(and(eq(products.active, true), eq(user.active, true), eq(user.canClose, true)))
        .orderBy(sdr ? asc(products.name) : asc(products.priceCents)),
    );
    return sdr
      ? rows.map(({ id, name, closerId, closerName }) => ({ id, name, closerId, closerName }))
      : rows;
  }
  list(u: AuthUser, id: string) {
    return withUser(this.db, u.id, async (tx) => {
      await lockLead(tx, id);
      const rows = await tx
        .select()
        .from(deals)
        .where(eq(deals.leadId, id))
        .orderBy(desc(deals.closedAt));
      return Promise.all(
        rows.map(async (d) => ({
          ...d,
          requestHash: undefined,
          payments: await tx
            .select()
            .from(payments)
            .where(eq(payments.dealId, d.id))
            .orderBy(asc(payments.dueAt), asc(payments.id)),
        })),
      );
    });
  }
  async register(u: AuthUser, input: SaleInput) {
    const r = await withUser(this.db, u.id, async (tx) => {
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtextextended(${`sale:${input.requestKey}`},0))`,
      );
      const hash = requestHash(input);
      const [retry] = await tx.select().from(deals).where(eq(deals.requestKey, input.requestKey));
      if (retry) {
        if (retry.requestHash !== hash)
          throw new ConflictException('Chave já usada em outra requisição');
        return { id: retry.id, inscricaoId: null };
      }
      const lead = await lockLead(tx, input.leadId, input.version);
      // Venda direta do SDR (NPAC-65): o closer registra à vista, no cartão ou no boleto.
      await assertDirectSaleMethod(tx, lead.id, input.method);
      const d = await insertSale(tx, u, lead, input, hash, undefined, this.inscricao);
      // Vinda de Agendou Pagamento com o produto do SDR: a renda extra dele (NPAC-59).
      await recordPaymentSaleMark(tx, u, lead);
      // Quem é SDR e Closer vendendo um lead dele: a renda extra de SDR (NPAC-90, "A").
      await recordOwnLeadSaleMark(tx, u, lead, input);
      // Saiu de Agendou Pagamento (NPAC-38): o combinado vira a venda e deixa de ser estado do lead.
      await tx
        .update(leads)
        .set({
          stageId: d.stageId,
          paymentProductId: null,
          paymentAmountCents: null,
          paymentEntryCents: null,
          paymentEntryPaid: false,
          // A data era a do pagamento combinado (item 13); sem ele, é um próximo contato comum.
          ...(lead.paymentProductId ? { nextContactAt: null } : {}),
          // Venda a registrar (NPAC-41): o produto informado no cadastro vira o da venda.
          soldProductId: null,
          lostReason: null,
          lostReasonOther: null,
          version: lead.version + 1,
          updatedAt: new Date(),
        })
        .where(eq(leads.id, lead.id));
      await recordActivity(tx, u, lead.id, 'sale.registered', [], d.id);
      return { id: d.id, inscricaoId: d.inscricaoId };
    });
    // Mentorado novo: "Nova inscrição" na Fila e o push da Admin (NPAC-56).
    if (r.inscricaoId) void this.avisos.rearm();
    return { id: r.id };
  }
  receive(u: AuthUser, id: string, input: { version: number; requestKey: string }) {
    return withUser(this.db, u.id, async (tx) => {
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtextextended(${`receipt:${input.requestKey}`},0))`,
      );
      const [initial] = await tx.select().from(payments).where(eq(payments.id, id));
      if (!initial) throw new NotFoundException();
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtextextended(${`deal:${initial.dealId}`},0))`,
      );
      const [d] = await tx.select().from(deals).where(eq(deals.id, initial.dealId));
      if (!d) throw new NotFoundException();
      if (d.reversedAt) throw new ConflictException('Venda estornada');
      const [p] = await tx.select().from(payments).where(eq(payments.id, id)).for('update');
      if (!p) throw new NotFoundException();
      if (p.paidAt) {
        if (p.receiptKey === input.requestKey) return { id };
        throw new ConflictException('Parcela já recebida');
      }
      if (p.version !== input.version) throw new ConflictException({ code: 'VERSION_CONFLICT' });
      const [used] = await tx
        .select({ id: payments.id })
        .from(payments)
        .where(eq(payments.receiptKey, input.requestKey));
      if (used) throw new ConflictException('Chave já utilizada');
      await tx
        .update(payments)
        .set({
          paidAt: new Date(),
          paidBy: u.id,
          receiptKey: input.requestKey,
          version: p.version + 1,
        })
        .where(eq(payments.id, id));
      await recordActivity(tx, u, d.leadId, 'payment.received', [], id);
      return { id };
    });
  }
  async reverse(u: AuthUser, id: string, version: number) {
    const r = await withUser(this.db, u.id, async (tx) => {
      const [initial] = await tx.select().from(deals).where(eq(deals.id, id));
      if (!initial) throw new NotFoundException();
      await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`deal:${id}`},0))`);
      const [lead] = await tx
        .select()
        .from(leads)
        .where(eq(leads.id, initial.leadId))
        .for('update');
      if (!lead) throw new NotFoundException();
      const [d] = await tx.select().from(deals).where(eq(deals.id, id)).for('update');
      if (!d) throw new NotFoundException();
      if (d.reversedAt) return { id };
      if (d.version !== version) throw new ConflictException({ code: 'VERSION_CONFLICT' });
      await tx
        .update(deals)
        .set({ reversedAt: new Date(), reversedBy: u.id, version: d.version + 1 })
        .where(eq(deals.id, id));
      const [current] = await tx
        .select({ key: pipelineStages.key })
        .from(pipelineStages)
        .where(eq(pipelineStages.id, lead.stageId));
      if (current?.key === 'VENDA' && d.previousStageId)
        await tx
          .update(leads)
          .set({ stageId: d.previousStageId, version: lead.version + 1, updatedAt: new Date() })
          .where(eq(leads.id, lead.id));
      await recordActivity(tx, u, d.leadId, 'sale.reversed', [], id);
      return { id };
    });
    // O gatilho cancelou a inscrição da venda (se havia): "Venda estornada" na Fila (NPAC-56, M7).
    void this.avisos.rearm();
    return r;
  }
}
