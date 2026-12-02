import { BadRequestException } from '@nestjs/common';
import { deals, meetings, pipelineStages, products, sdrSaleMarks, user, type Tx } from '@npac/db';
import { sdrECloser, type AuthUser } from '@npac/shared';
import { and, desc, eq, gte, isNull, sql } from 'drizzle-orm';

/** Venda direta do SDR (NPAC-65, Igor 23/11/2026): só à vista, no cartão ou no boleto, sem entrada. */
export const directSalePartial = () =>
  new BadRequestException('Venda direta é à vista, no cartão ou no boleto, sem entrada.');

/** A venda a registrar de uma venda direta (marcação ativa sem reunião) não aceita entrada. */
export async function assertDirectSaleMethod(tx: Tx, leadId: string, method: string) {
  if (method !== 'PARTIAL') return;
  // O closer não lê as marcações do SDR (RLS): a função do banco responde só sim/não (0081).
  const [row] = await tx.execute<{ direct: boolean }>(
    sql`select lead_direct_sale(${leadId}) as direct`,
  );
  if (row?.direct) throw directSalePartial();
}

/** Formas de pagamento da venda (as mesmas de `deals.method`). */
export const SALE_METHOD_KEYS = ['PIX', 'CARD', 'BANK_SLIP', 'PARTIAL'] as const;
export type SaleMethodKey = (typeof SALE_METHOD_KEYS)[number];

/**
 * Venda marcada pelo SDR (NPAC-48): grava a renda extra do SDR do lead com o valor do catálogo de
 * hoje (1A). Vale para "Marcar venda" na ficha, para o cadastro em Venda Fechada e para a venda
 * registrada de um lead em Agendou Pagamento (NPAC-59). A saída (lead deixa a Venda, venda
 * estornada) é por gatilho no banco (0066).
 * Forma de pagamento (NPAC-96, Igor 01/12/2026, "1C"): no boleto, a renda vale R$ 0. Quem decide é o
 * gatilho `sdr_sale_marks_bonus` (0102): com a venda já registrada, vale a forma do registro; sem
 * ela, a que o SDR escolheu (`method`), trocada pela do closer quando ele registrar.
 */
export async function recordSaleMark(
  tx: Tx,
  u: AuthUser,
  mark: {
    leadId: string;
    sdrId: string;
    productId: string;
    /** Nulo = venda direta, sem reunião (NPAC-65). */
    meetingId: string | null;
    markedAt?: Date;
    /** A que o SDR escolheu; sem ela (venda já registrada), o banco usa a do registro. */
    method?: SaleMethodKey;
  },
) {
  const [p] = await tx
    .select({ bonusCents: products.sdrBonusCents })
    .from(products)
    .where(eq(products.id, mark.productId));
  const catalogo = p?.bonusCents ?? 0;
  await tx.insert(sdrSaleMarks).values({
    ...mark,
    method: mark.method ?? null,
    catalogBonusCents: catalogo,
    bonusCents: catalogo,
    markedBy: u.id,
  });
}

/**
 * NPAC-59 (Igor, 23/11/2026, "A"): quem põe o lead em Agendou Pagamento com o produto já fez a venda
 * do SDR. Ao registrar a venda (closer ou liderança), o SDR do lead ganha a renda extra do produto
 * informado no pagamento (a renda segue o produto do SDR, 17/11), ligada à reunião realizada mais
 * recente, na data do registro. Sem reunião realizada ou com marcação ativa, nada muda. Chame antes
 * de limpar os campos do pagamento no lead.
 */
export async function recordPaymentSaleMark(
  tx: Tx,
  u: AuthUser,
  lead: { id: string; sdrId: string; stageId: string; paymentProductId: string | null },
) {
  if (!lead.paymentProductId) return;
  const [stage] = await tx
    .select({ key: pipelineStages.key })
    .from(pipelineStages)
    .where(eq(pipelineStages.id, lead.stageId));
  if (stage?.key !== 'AGENDOU_PAGAMENTO') return;
  const [active] = await tx
    .select({ id: sdrSaleMarks.id })
    .from(sdrSaleMarks)
    .where(and(eq(sdrSaleMarks.leadId, lead.id), isNull(sdrSaleMarks.canceledAt)));
  if (active) return;
  const [meeting] = await tx
    .select({ id: meetings.id })
    .from(meetings)
    .where(
      and(eq(meetings.leadId, lead.id), eq(meetings.outcome, 'DONE'), isNull(meetings.canceledAt)),
    )
    .orderBy(desc(meetings.scheduledAt), desc(meetings.id))
    .limit(1);
  if (!meeting) return;
  await recordSaleMark(tx, u, {
    leadId: lead.id,
    sdrId: lead.sdrId,
    productId: lead.paymentProductId,
    meetingId: meeting.id,
  });
}

/**
 * NPAC-90 (Igor, 01/12/2026, "A"): quem é SDR e Closer ganha a renda extra de SDR sempre que vende um
 * lead dele, mesmo sem "Marcar venda". Venda registrada com ele de closer, no lead em que ele é o SDR
 * e atua como SDR: marcação com o produto da venda, ligada à reunião realizada mais recente (sem ela,
 * nula, como a venda direta), na data do registro. Quem é só Closer não ganha, e a liderança segue
 * como antes (a pergunta foi sobre o Murilo); com marcação ativa (já marcou, ou veio de Agendou
 * Pagamento), nada muda.
 */
export async function recordOwnLeadSaleMark(
  tx: Tx,
  u: AuthUser,
  lead: { id: string; sdrId: string },
  sale: { closerId: string; productId: string },
) {
  if (lead.sdrId !== sale.closerId) return;
  const [dono] = await tx
    .select({ role: user.role, canProspect: user.canProspect, canClose: user.canClose })
    .from(user)
    .where(and(eq(user.id, lead.sdrId), eq(user.active, true)));
  if (!dono || !sdrECloser(dono)) return;
  const [active] = await tx
    .select({ id: sdrSaleMarks.id })
    .from(sdrSaleMarks)
    .where(and(eq(sdrSaleMarks.leadId, lead.id), isNull(sdrSaleMarks.canceledAt)));
  if (active) return;
  const [meeting] = await tx
    .select({ id: meetings.id })
    .from(meetings)
    .where(
      and(eq(meetings.leadId, lead.id), eq(meetings.outcome, 'DONE'), isNull(meetings.canceledAt)),
    )
    .orderBy(desc(meetings.scheduledAt), desc(meetings.id))
    .limit(1);
  await recordSaleMark(tx, u, {
    leadId: lead.id,
    sdrId: lead.sdrId,
    productId: sale.productId,
    meetingId: meeting?.id ?? null,
  });
}

/** A renda extra do SDR existe desde 17/11/2026 (0066); a 0079 usa o mesmo corte. */
const RENDA_DESDE = new Date('2026-11-17T03:00:00Z');

/**
 * NPAC-62: a reunião realizada lançada depois (horário passado) completa a venda que já estava
 * registrada sem ela. Lead em Venda, venda ativa vinda de Agendou Pagamento, fechada depois da
 * reunião e desde 17/11, sem marcação ativa: o SDR do lead ganha a renda extra do produto da venda,
 * na data da venda (como a 0079).
 */
export async function recordLoggedMeetingSaleMark(
  tx: Tx,
  u: AuthUser,
  lead: { id: string; sdrId: string; stageId: string },
  meeting: { id: string; scheduledAt: Date },
) {
  const [stage] = await tx
    .select({ key: pipelineStages.key })
    .from(pipelineStages)
    .where(eq(pipelineStages.id, lead.stageId));
  if (stage?.key !== 'VENDA') return;
  const [active] = await tx
    .select({ id: sdrSaleMarks.id })
    .from(sdrSaleMarks)
    .where(and(eq(sdrSaleMarks.leadId, lead.id), isNull(sdrSaleMarks.canceledAt)));
  if (active) return;
  const [deal] = await tx
    .select({ productId: deals.productId, closedAt: deals.closedAt })
    .from(deals)
    .innerJoin(pipelineStages, eq(pipelineStages.id, deals.previousStageId))
    .where(
      and(
        eq(deals.leadId, lead.id),
        isNull(deals.reversedAt),
        eq(pipelineStages.key, 'AGENDOU_PAGAMENTO'),
        gte(deals.closedAt, RENDA_DESDE),
      ),
    )
    .limit(1);
  if (!deal || meeting.scheduledAt > deal.closedAt) return;
  await recordSaleMark(tx, u, {
    leadId: lead.id,
    sdrId: lead.sdrId,
    productId: deal.productId,
    meetingId: meeting.id,
    markedAt: deal.closedAt,
  });
}
