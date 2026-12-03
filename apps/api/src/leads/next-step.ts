import { BadRequestException, ConflictException, ForbiddenException } from '@nestjs/common';
import { leads, leadTasks, meetings, pipelineStages, type Tx } from '@npac/db';
import { can, papelNoLead, type AuthUser } from '@npac/shared';
import { and, eq, gt, inArray, isNull, sql } from 'drizzle-orm';
import { cancelMeeting } from '../meetings/cancel.js';
import { recordActivity } from './activity.js';
import { sameValue } from './lead-mutations.service.js';
import type { RequestMeta } from './leads.service.js';
import {
  assertIncomeStage,
  hasOpenMeeting,
  resolveStageFields,
  timelineField,
  type StageFieldsInput,
  type StageState,
} from './stage-fields.js';

/**
 * Próximo passo do lead, comum ao "Concluir tarefa" (NPAC-67) e ao No-show (NPAC-91).
 *
 * "Novo follow-up" leva o lead para Em follow-up (NPAC-86, Igor 30/11/2026, "9A") e "Ligar para a pessoa"
 * para a etapa que a liderança marcou (NPAC-87, a "Ligações"; "13A"). Ficam onde estão: quem tem pagamento
 * combinado ou venda (sair apagaria um ou outro; só a data muda) e quem tem reunião marcada ("a ligação é
 * antes de agendar", Igor). Sem etapa marcada, "Ligar para a pessoa" só muda a data, como antes.
 */
export const FICA_NA_ETAPA = new Set(['AGENDOU_PAGAMENTO', 'VENDA']);

/**
 * Troca de etapa com as regras do "Mover para": renda, dados da etapa (os de fora dela são apagados,
 * como o motivo do Sem Perfil e o pagamento combinado) e o produto da venda a registrar. Devolve o que
 * gravar no lead e os campos para a timeline (só nomes).
 */
export async function stagePatch(
  tx: Tx,
  u: AuthUser,
  lead: typeof leads.$inferSelect,
  from: string,
  target: string,
  input: StageFieldsInput,
  reasonOptional = false,
) {
  await assertIncomeStage(tx, lead.incomeBand, target);
  const [to] = await tx
    .select({ id: pipelineStages.id })
    .from(pipelineStages)
    .where(eq(pipelineStages.key, target));
  const stage = await resolveStageFields(tx, {
    leadId: lead.id,
    target,
    changed: true,
    input,
    old: lead as StageState,
    papel: papelNoLead(u, lead),
    closerId: lead.closerId,
    leavingPayment: from === 'AGENDOU_PAGAMENTO',
    reasonOptional,
  });
  const patch: Partial<typeof leads.$inferInsert> = { stageId: to!.id };
  const fields = ['stageKey'];
  for (const [key, value] of Object.entries(stage.values) as [keyof StageState, unknown][]) {
    if (sameValue(value, lead[key])) continue;
    Object.assign(patch, { [key]: value });
    if (!fields.includes(timelineField(key))) fields.push(timelineField(key));
  }
  if (lead.soldProductId) patch.soldProductId = null;
  return { patch, fields };
}

/** Reunião marcada leva o lead para o Agendado, como o Pipeline; nas outras etapas ele fica. */
const AGENDADO_DE: Partial<Record<string, string>> = {
  SONDAGEM: 'AGENDADO_DIRETO',
  EM_FOLLOW: 'AGENDADO_FOLLOW',
};
/** O Agendado para onde a reunião marcada leva; de Ligações, o do Follow (NPAC-87, Igor "14B"). */
export const agendadoDe = (stage: { key: string; callTarget: boolean }) =>
  AGENDADO_DE[stage.key] ?? (stage.callTarget ? 'AGENDADO_FOLLOW' : undefined);

/**
 * "Agendar reunião" da ficha (NPAC-105, Igor 02/12/2026: o lead agendado continuava em Criando
 * Relacionamento): com a reunião marcada, o lead vai para o Agendado na mesma transação, com
 * `lead.moved` na timeline. Devolve a etapa nova, ou nada quando o lead fica onde está.
 */
export async function moveToAgendado(
  tx: Tx,
  u: AuthUser,
  lead: Pick<typeof leads.$inferSelect, 'id' | 'stageId' | 'version' | 'incomeBand'>,
) {
  const [stage] = await tx
    .select({ key: pipelineStages.key, callTarget: pipelineStages.callTarget })
    .from(pipelineStages)
    .where(eq(pipelineStages.id, lead.stageId));
  const target = agendadoDe(stage!);
  if (!target) return undefined;
  await assertIncomeStage(tx, lead.incomeBand, target);
  const [to] = await tx
    .select({ id: pipelineStages.id })
    .from(pipelineStages)
    .where(eq(pipelineStages.key, target));
  await tx
    .update(leads)
    .set({ stageId: to!.id, version: lead.version + 1, updatedAt: new Date() })
    .where(eq(leads.id, lead.id));
  await recordActivity(tx, u, lead.id, 'lead.moved', ['stageKey']);
  return target;
}

/** Cancela as reuniões futuras e sem resultado do lead, como o "Cancelar reunião" (NPAC-85, "7A"). */
export async function cancelOpenMeetings(tx: Tx, u: AuthUser, leadId: string, meta?: RequestMeta) {
  const open = await tx
    .select({ id: meetings.id, version: meetings.version })
    .from(meetings)
    .where(
      and(
        eq(meetings.leadId, leadId),
        isNull(meetings.canceledAt),
        isNull(meetings.outcome),
        gt(meetings.scheduledAt, new Date()),
      ),
    )
    .for('update');
  for (const m of open) {
    await recordActivity(tx, u, leadId, 'meeting.canceled', ['canceledAt'], m.id, meta);
    await cancelMeeting(tx, m.id, m.version);
  }
  return open.length;
}

/**
 * Cancelou a reunião que segurava o lead no Agendado (NPAC-107, Igor 03/12/2026, "1A"): ele volta para
 * Em follow-up, com a data de contato que tinha. Com outra reunião pendente (marcada ou que já passou
 * sem resultado, de qualquer closer), fica. Chamar **antes** do `cancelMeeting`: cancelar pode tirar o
 * lead do closer.
 */
export async function leaveAgendado(
  tx: Tx,
  u: AuthUser,
  lead: typeof leads.$inferSelect,
  meetingId: string,
) {
  const [stage] = await tx
    .select({ key: pipelineStages.key })
    .from(pipelineStages)
    .where(eq(pipelineStages.id, lead.stageId));
  if (stage!.key !== 'AGENDADO_DIRETO' && stage!.key !== 'AGENDADO_FOLLOW') return;
  // O closer só enxerga as reuniões dele: a resposta vem do banco.
  const [other] = await tx.execute<{ pending: boolean }>(
    sql`select lead_outra_reuniao_pendente(${lead.id}::uuid, ${meetingId}::uuid) as pending`,
  );
  if (other!.pending) return;
  const move = await stagePatch(tx, u, lead, stage!.key, 'EM_FOLLOW', {});
  await tx
    .update(leads)
    .set({ ...move.patch, version: lead.version + 1, updatedAt: new Date() })
    .where(eq(leads.id, lead.id));
  await recordActivity(tx, u, lead.id, 'lead.moved', move.fields);
}

/**
 * O lead trocou de SDR (NPAC-107, Igor 03/12/2026, "4A"): as tarefas abertas que eram do SDR antigo vão
 * para o novo. As feitas, as da liderança e as do closer ficam. Chamar depois de gravar o novo dono.
 */
export async function moveOpenTasks(tx: Tx, from: string, to: string, leadId?: string) {
  await tx
    .update(leadTasks)
    .set({ assigneeId: to, version: sql`${leadTasks.version} + 1`, updatedAt: new Date() })
    .where(
      and(
        eq(leadTasks.assigneeId, from),
        isNull(leadTasks.completedAt),
        leadId
          ? eq(leadTasks.leadId, leadId)
          : inArray(
              leadTasks.leadId,
              tx
                .select({ id: leads.id })
                .from(leads)
                .where(and(eq(leads.sdrId, to), isNull(leads.deletedAt))),
            ),
      ),
    );
}

/** A etapa que a liderança marcou para o "Ligar para a pessoa" (NPAC-87), se houver. */
export async function callTargetKey(tx: Tx) {
  const [s] = await tx
    .select({ key: pipelineStages.key })
    .from(pipelineStages)
    .where(eq(pipelineStages.callTarget, true));
  return s?.key ?? null;
}

/** Próximo passo depois do No-show (NPAC-91, Igor 01/12/2026, "1A"). */
export type NoShowNext =
  | { next: 'FOLLOW_UP'; at: Date }
  | { next: 'MEETING'; at: Date; closerId: string }
  | { next: 'LOST' };
export const NO_SHOW_NEXT_STEPS = ['FOLLOW_UP', 'MEETING', 'LOST'] as const;

/** Etapas de onde o No-show do closer não tira o lead: já em follow-up, pagamento, venda ou perdido. */
const NO_SHOW_FICA = new Set(['EM_FOLLOW', 'AGENDOU_PAGAMENTO', 'VENDA', 'PERDIDO']);

/**
 * Confere o próximo passo do No-show antes de gravar o resultado: o SDR do lead e a liderança escolhem
 * (400 sem ele); o closer não escolhe (403): o lead vai sozinho para Em follow-up e o SDR é avisado.
 */
export function checkNoShowNext(u: AuthUser, lead: { sdrId: string }, next?: NoShowNext) {
  const comoCloser = papelNoLead(u, lead) === 'CLOSER';
  if (comoCloser && next) throw new ForbiddenException('O próximo passo fica com o SDR do lead.');
  if (!comoCloser && !next) throw new BadRequestException('Escolha o próximo passo.');
  if (next && next.next !== 'LOST' && next.at.getTime() <= Date.now())
    throw new BadRequestException('Escolha uma data futura.');
  if (next?.next === 'MEETING' && !can(u, 'meeting:schedule')) throw new ForbiddenException();
}

/** Já existe reunião do lead, de qualquer closer, depois desta (o closer só enxerga as dele; 0114). */
const alreadyReplaced = async (tx: Tx, meetingId: string) =>
  (
    await tx.execute<{ yes: boolean }>(sql`select reuniao_ja_remarcada(${meetingId}::uuid) as yes`)
  )[0]!.yes;

/**
 * Confere o "Remarcado" antes de gravar (NPAC-107, Igor 03/12/2026, "2A"): quem marca manda a nova data
 * (400 sem ela), que segue pelo "Remarcar reunião" do No-show. O SDR do lead e a liderança escolhem o
 * closer; com a nova reunião já marcada pela ficha, não pede outra. O closer põe a data ele mesmo e a
 * reunião fica com ele (NPAC-108, "1A"); se o lead já tem reunião depois desta, só registra o resultado
 * (409 com data). No banco, a 0114 só deixa o closer criar essa.
 */
export async function checkRescheduledNext(
  tx: Tx,
  u: AuthUser,
  lead: { id: string; sdrId: string },
  meetingId: string,
  next?: NoShowNext,
) {
  const comoCloser = papelNoLead(u, lead) === 'CLOSER';
  const replaced = comoCloser
    ? await alreadyReplaced(tx, meetingId)
    : !next && (await hasOpenMeeting(tx, lead.id));
  if (!next && replaced) return;
  if (next?.next !== 'MEETING') throw new BadRequestException('Escolha a nova data da reunião.');
  if (next.at.getTime() <= Date.now()) throw new BadRequestException('Escolha uma data futura.');
  if (!comoCloser) {
    if (!can(u, 'meeting:schedule')) throw new ForbiddenException();
    return;
  }
  if (next.closerId !== u.id) throw new ForbiddenException('A nova reunião fica com você.');
  if (replaced)
    throw new ConflictException({
      code: 'MEETING_EXISTS',
      message: 'O lead já tem outra reunião depois dessa. Atualize a página.',
    });
}

/**
 * Aplica o próximo passo do No-show na transação do resultado (NPAC-91). Devolve se a agenda mudou
 * (reunião nova ou cancelada), para rearmar os lembretes depois do commit.
 * - Novo follow-up: Em follow-up com a data (de Agendou Pagamento e Venda só a data, como no Concluir tarefa).
 * - Remarcar reunião: reunião nova de follow-up (quem chama agenda) e Agendado do Follow.
 * - Lead perdido: Sem Perfil sem motivo e as reuniões futuras canceladas (NPAC-85).
 * - Sem passo (closer): Em follow-up, sem mexer na data; fica onde está com outra reunião marcada.
 */
export async function applyNoShowNext(
  tx: Tx,
  u: AuthUser,
  lead: typeof leads.$inferSelect,
  next: NoShowNext | undefined,
  schedule: (input: { at: Date; closerId: string }) => Promise<unknown>,
) {
  const [stage] = await tx
    .select({ key: pipelineStages.key })
    .from(pipelineStages)
    .where(eq(pipelineStages.id, lead.stageId));
  const from = stage!.key;
  const now = new Date();
  const save = async (
    patch: Partial<typeof leads.$inferInsert>,
    kind: string,
    fields: string[],
  ) => {
    await tx
      .update(leads)
      .set({ ...patch, version: lead.version + 1, updatedAt: now })
      .where(eq(leads.id, lead.id));
    await recordActivity(tx, u, lead.id, kind, fields);
  };

  if (!next) {
    if (NO_SHOW_FICA.has(from) || (await hasOpenMeeting(tx, lead.id))) return false;
    const move = await stagePatch(tx, u, lead, from, 'EM_FOLLOW', {});
    await save(move.patch, 'lead.moved', move.fields);
    return false;
  }
  if (next.next === 'LOST') {
    if (from === 'VENDA')
      throw new ConflictException({
        code: 'SALE_STAGE',
        message: 'O lead está em Venda Fechada. Para tirar da venda, use “Mover para” na ficha.',
      });
    const canceled = await cancelOpenMeetings(tx, u, lead.id);
    if (from !== 'PERDIDO') {
      const move = await stagePatch(tx, u, lead, from, 'PERDIDO', {}, true);
      await save(move.patch, 'lead.moved', move.fields);
    }
    return canceled > 0;
  }
  if (next.next === 'MEETING') {
    await schedule({ at: next.at, closerId: next.closerId });
    if (from !== 'AGENDADO_FOLLOW' && !FICA_NA_ETAPA.has(from)) {
      const move = await stagePatch(tx, u, lead, from, 'AGENDADO_FOLLOW', {});
      await save(move.patch, 'lead.moved', move.fields);
    }
    return true;
  }
  // A data do pagamento combinado é do closer e da liderança (item 13), como na ação rápida.
  if (from === 'AGENDOU_PAGAMENTO' && papelNoLead(u, lead) === 'SDR' && lead.closerId !== u.id)
    throw new ForbiddenException('A data do pagamento fica com o closer.');
  const move =
    from !== 'EM_FOLLOW' && !FICA_NA_ETAPA.has(from) && !(await hasOpenMeeting(tx, lead.id))
      ? await stagePatch(tx, u, lead, from, 'EM_FOLLOW', { nextContactAt: next.at })
      : null;
  await save(
    { nextContactAt: next.at, ...move?.patch },
    move ? 'lead.moved' : 'lead.contact_rescheduled',
    move?.fields ?? ['nextContactAt'],
  );
  return false;
}
