import { BadRequestException, ConflictException } from '@nestjs/common';
import { leads, meetings, user, type Tx } from '@npac/db';
import type { AuthUser } from '@npac/shared';
import { and, asc, count, eq, gt, isNull } from 'drizzle-orm';
import { recordActivity } from '../leads/activity.js';

/**
 * O closer saiu e tinha reuniões marcadas (NPAC-108, Igor 03/12/2026, "2A"): o sistema pergunta qual closer
 * assume. Vale para todo jeito de deixar de ser closer: desativar a conta, trocar o cargo, desmarcar "Atua
 * como Closer" e sair do Comercial. Antes as reuniões ficavam com ele, que já não as via.
 */

/** Reunião marcada: futura, sem resultado, não cancelada, de lead que existe. */
const marcadas = () =>
  and(
    isNull(meetings.canceledAt),
    isNull(meetings.outcome),
    gt(meetings.scheduledAt, new Date()),
    isNull(leads.deletedAt),
  );

/** Quantas reuniões marcadas cada closer tem, para quem pede enxergar (RLS). */
export const reunioesPorCloser = async (tx: Tx) =>
  new Map(
    (
      await tx
        .select({ id: meetings.closerId, n: count() })
        .from(meetings)
        .innerJoin(leads, eq(leads.id, meetings.leadId))
        .where(marcadas())
        .groupBy(meetings.closerId)
    ).map((r) => [r.id, r.n]),
  );

/** A conta fecha venda agora (ativa e com a caixa)? Ler antes e depois da mudança. */
export async function ehCloser(tx: Tx, id: string) {
  const [u] = await tx
    .select({ name: user.name, active: user.active, canClose: user.canClose })
    .from(user)
    .where(eq(user.id, id));
  return { name: u?.name ?? '', sim: Boolean(u?.active && u.canClose) };
}

/**
 * Depois da mudança, na mesma transação: deixou de ser closer com reuniões marcadas → 409
 * `MEETINGS_TO_PASS` sem `para` (nada muda); com ele, as reuniões passam, cada uma com
 * `meeting.rescheduled` na ficha e aviso ao closer novo e ao SDR. Devolve quantas passaram; com alguma,
 * quem chama rearma os lembretes depois do commit.
 */
export async function passarReunioes(
  tx: Tx,
  actor: AuthUser,
  id: string,
  eraCloser: boolean,
  para?: string,
) {
  if (!eraCloser) return 0;
  const agora = await ehCloser(tx, id);
  if (agora.sim) return 0;
  const rows = await tx
    .select({ id: meetings.id, leadId: meetings.leadId, version: meetings.version })
    .from(meetings)
    .innerJoin(leads, eq(leads.id, meetings.leadId))
    .where(and(eq(meetings.closerId, id), marcadas()))
    .orderBy(asc(meetings.scheduledAt))
    .for('update', { of: meetings });
  if (!rows.length) return 0;
  if (!para)
    throw new ConflictException({
      code: 'MEETINGS_TO_PASS',
      meetings: rows.length,
      message: `${agora.name} tem ${rows.length} ${rows.length === 1 ? 'reunião marcada' : 'reuniões marcadas'}. Escolha o closer que assume.`,
    });
  if (para === id || !(await ehCloser(tx, para)).sim)
    throw new BadRequestException('Escolha um closer ativo');
  for (const m of rows) {
    await tx
      .update(meetings)
      .set({ closerId: para, version: m.version + 1, updatedAt: new Date() })
      .where(eq(meetings.id, m.id));
    // Depois da troca: o aviso vai ao closer novo (e ao SDR do lead).
    await recordActivity(tx, actor, m.leadId, 'meeting.rescheduled', ['closerId'], m.id);
  }
  return rows.length;
}
