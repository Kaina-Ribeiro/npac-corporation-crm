import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  leadNotes,
  leads,
  leadTasks,
  meetings,
  pipelineStages,
  withUser,
  type Db,
  type Tx,
} from '@npac/db';
import { can, MEETING_ORIGIN_BY_STAGE, papelNoLead, type AuthUser } from '@npac/shared';
import { and, eq, gt, isNull } from 'drizzle-orm';
import { DB } from '../common/db/db.module.js';
import { exigirSdrDoLead } from '../common/sdr-filtro.js';
import { cancelMeeting } from '../meetings/cancel.js';
import { scheduleMeeting } from '../meetings/meetings.service.js';
import { ReminderScheduler } from '../push/reminders.js';
import { recordActivity } from './activity.js';
import { lockLead, sameValue } from './lead-mutations.service.js';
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
 * Próximo passo ao concluir a tarefa (NPAC-67, Igor 23/11/2026): Agendou reunião, Novo follow-up
 * ou Ligar para a pessoa (os dois últimos viram o próximo contato do lead), e Lead perdido (NPAC-85).
 */
export const TASK_NEXT_STEPS = ['MEETING', 'FOLLOW_UP', 'CALL', 'LOST'] as const;
export type TaskNextStep = (typeof TASK_NEXT_STEPS)[number];

type TaskCompletionBase = {
  /** Versão da tarefa (a tela do Hoje não tem a do lead). */
  version: number;
  /** "O que aconteceu": vira nota da ficha. */
  note: string;
};
export type TaskCompletion = TaskCompletionBase &
  (
    | {
        next: Exclude<TaskNextStep, 'LOST'>;
        /** Horário da reunião ou do próximo contato. */
        at: Date;
        /** Closer da reunião (só em MEETING). */
        closerId?: string;
        meetingId?: undefined;
      }
    | {
        /** NPAC-81: o lead já tem reunião marcada em aberto; a tarefa usa ela, sem criar outra. */
        next: 'MEETING';
        meetingId: string;
        at?: undefined;
        closerId?: undefined;
      }
    | {
        /** NPAC-85 (Igor 30/11/2026, "5A, 6B, 7A"): Sem Perfil sem motivo; a reunião marcada é cancelada. */
        next: 'LOST';
        at?: undefined;
        closerId?: undefined;
        meetingId?: undefined;
      }
  );

/**
 * "Novo follow-up" leva o lead para Em follow-up (NPAC-86, Igor 30/11/2026, "9A") e "Ligar para a pessoa"
 * para a etapa que a liderança marcou (NPAC-87, a "Ligações"; "13A"). Ficam onde estão: quem tem pagamento
 * combinado ou venda (sair apagaria um ou outro; só a data muda) e quem tem reunião marcada ("a ligação é
 * antes de agendar", Igor). Sem etapa marcada, "Ligar para a pessoa" só muda a data, como antes.
 */
const FICA_NA_ETAPA = new Set(['AGENDOU_PAGAMENTO', 'VENDA']);

/** "Agendou reunião" leva o lead para o Agendado, como o Pipeline; nas outras etapas ele fica. */
const AGENDADO_DE: Partial<Record<string, string>> = {
  SONDAGEM: 'AGENDADO_DIRETO',
  EM_FOLLOW: 'AGENDADO_FOLLOW',
  NO_SHOW: 'AGENDADO_FOLLOW',
};

/**
 * Concluir a tarefa do lead pedindo o que aconteceu e o próximo passo (NPAC-67): o lead nunca fica
 * sem próxima ação. Tarefa concluída, nota e próximo passo na mesma transação, cada um na timeline
 * (só tipos e nomes de campos). Fora do `lead-mutations.service.ts` de propósito.
 */
@Injectable()
export class TaskCompleteService {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly reminders: ReminderScheduler,
  ) {}

  async complete(
    u: AuthUser,
    leadId: string,
    taskId: string,
    input: TaskCompletion,
    meta: RequestMeta,
  ) {
    // "Agendou reunião" aceita a reunião que já começou (NPAC-84, Igor 30/11/2026, "3A"); o próximo
    // contato (follow-up e ligação) segue só futuro.
    if (input.next !== 'MEETING' && input.at && input.at.getTime() <= Date.now())
      throw new BadRequestException('Escolha uma data futura.');
    if (input.next === 'MEETING') {
      if (!can(u, 'meeting:schedule')) throw new ForbiddenException();
      if (!input.meetingId && !input.closerId)
        throw new BadRequestException('Escolha o closer da reunião.');
    }
    let canceled = 0;
    const result = await withUser(this.db, u.id, async (tx) => {
      const lead = await lockLead(tx, leadId);
      exigirSdrDoLead(u, lead);
      const [task] = await tx
        .select()
        .from(leadTasks)
        .where(and(eq(leadTasks.id, taskId), eq(leadTasks.leadId, leadId)))
        .for('update');
      if (!task) throw new NotFoundException();
      if (task.version !== input.version)
        throw new ConflictException({
          code: 'VERSION_CONFLICT',
          message: 'A tarefa mudou. Atualize e tente novamente.',
        });
      if (task.completedAt)
        throw new ConflictException({
          code: 'TASK_DONE',
          message: 'Esta tarefa já foi concluída.',
        });
      const [stage] = await tx
        .select({ key: pipelineStages.key, callTarget: pipelineStages.callTarget })
        .from(pipelineStages)
        .where(eq(pipelineStages.id, lead.stageId));
      // Mesma regra da ação rápida: a data do pagamento combinado é do closer e da liderança.
      if (
        (input.next === 'FOLLOW_UP' || input.next === 'CALL') &&
        papelNoLead(u, lead) === 'SDR' &&
        lead.closerId !== u.id &&
        stage!.key === 'AGENDOU_PAGAMENTO'
      )
        throw new ForbiddenException('A data do pagamento fica com o closer.');
      if (input.next === 'MEETING') await this.checkMeeting(tx, leadId, input);
      // A venda e a venda a registrar saem só pelo "Mover para" da ficha (estorno ou confirmação).
      if (input.next === 'LOST' && stage!.key === 'VENDA')
        throw new ConflictException({
          code: 'SALE_STAGE',
          message: 'O lead está em Venda Fechada. Para tirar da venda, use “Mover para” na ficha.',
        });

      const now = new Date();
      await tx
        .update(leadTasks)
        .set({ completedAt: now, updatedAt: now, version: task.version + 1 })
        .where(eq(leadTasks.id, taskId));
      await recordActivity(tx, u, leadId, 'task.updated', ['completedAt'], taskId, meta);
      const [note] = await tx
        .insert(leadNotes)
        .values({ leadId, body: input.note, createdBy: u.id })
        .returning({ id: leadNotes.id });
      await recordActivity(tx, u, leadId, 'note.created', [], note!.id, meta);

      if (input.next === 'MEETING') {
        // De Ligações, Agendado do Follow (NPAC-87, Igor "14B").
        const target =
          AGENDADO_DE[stage!.key] ?? (stage!.callTarget ? 'AGENDADO_FOLLOW' : undefined);
        if (target) {
          await assertIncomeStage(tx, lead.incomeBand, target);
          const [to] = await tx
            .select({ id: pipelineStages.id })
            .from(pipelineStages)
            .where(eq(pipelineStages.key, target));
          await tx
            .update(leads)
            .set({ stageId: to!.id, version: lead.version + 1, updatedAt: now })
            .where(eq(leads.id, leadId));
          await recordActivity(tx, u, leadId, 'lead.moved', ['stageKey'], undefined, meta);
        }
        // Lead que já passou da primeira reunião (ou numa etapa da liderança) entra como follow-up.
        // Com a reunião já marcada (NPAC-81), nada é criado.
        if (!input.meetingId)
          await scheduleMeeting(tx, u, {
            leadId,
            closerId: input.closerId!,
            scheduledAt: input.at!,
            origin: MEETING_ORIGIN_BY_STAGE[target ?? stage!.key] ?? 'FOLLOW',
          });
      } else if (input.next === 'LOST') {
        // 7A: a reunião marcada (futura, sem resultado) sai da agenda do closer; a que já passou fica
        // para receber o resultado.
        canceled = await cancelOpenMeetings(tx, u, leadId, meta);
        if (stage!.key !== 'PERDIDO') {
          const move = await stagePatch(tx, u, lead, stage!.key, 'PERDIDO', {}, true);
          await tx
            .update(leads)
            .set({ ...move.patch, version: lead.version + 1, updatedAt: now })
            .where(eq(leads.id, leadId));
          await recordActivity(tx, u, leadId, 'lead.moved', move.fields, undefined, meta);
        }
      } else {
        const destino = input.next === 'FOLLOW_UP' ? 'EM_FOLLOW' : await callTargetKey(tx);
        const move =
          destino &&
          destino !== stage!.key &&
          !FICA_NA_ETAPA.has(stage!.key) &&
          !(await hasOpenMeeting(tx, leadId))
            ? await stagePatch(tx, u, lead, stage!.key, destino, { nextContactAt: input.at! })
            : null;
        await tx
          .update(leads)
          .set({
            nextContactAt: input.at!,
            ...move?.patch,
            version: lead.version + 1,
            updatedAt: now,
          })
          .where(eq(leads.id, leadId));
        await recordActivity(
          tx,
          u,
          leadId,
          move ? 'lead.moved' : 'lead.contact_rescheduled',
          move?.fields ?? ['nextContactAt'],
          undefined,
          meta,
        );
      }
      return { id: taskId, version: task.version + 1 };
    });
    // Depois do commit, como no POST /meetings.
    if ((input.next === 'MEETING' && !input.meetingId) || canceled) void this.reminders.rearm();
    return result;
  }

  /**
   * NPAC-81 (Igor, 27/11/2026): o lead já tinha reunião marcada e "Agendou reunião" criava outra
   * igual. A reunião escolhida tem de ser do lead, em aberto e futura; reunião nova no mesmo horário
   * de uma em aberto é recusada (a janelinha mostra a que existe).
   */
  private async checkMeeting(tx: Tx, leadId: string, input: TaskCompletion) {
    const open = await tx
      .select({ id: meetings.id, scheduledAt: meetings.scheduledAt })
      .from(meetings)
      .where(
        and(
          eq(meetings.leadId, leadId),
          isNull(meetings.canceledAt),
          isNull(meetings.outcome),
          gt(meetings.scheduledAt, new Date()),
        ),
      );
    if (input.meetingId) {
      if (!open.some((m) => m.id === input.meetingId))
        throw new ConflictException({
          code: 'MEETING_GONE',
          message: 'Essa reunião não está mais marcada. Atualize e tente novamente.',
        });
      return;
    }
    const minute = (d: Date) => Math.floor(d.getTime() / 60_000);
    if (open.some((m) => minute(m.scheduledAt) === minute(input.at!)))
      throw new ConflictException({
        code: 'MEETING_EXISTS',
        message: 'O lead já tem reunião marcada nesse horário. Escolha a reunião marcada.',
      });
  }
}

/**
 * Troca de etapa do Concluir tarefa com as regras do "Mover para": renda, dados da etapa (os de fora
 * dela são apagados, como o motivo do Sem Perfil e o pagamento combinado) e o produto da venda a
 * registrar. Devolve o que gravar no lead e os campos para a timeline (só nomes).
 */
async function stagePatch(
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

/** Cancela as reuniões futuras e sem resultado do lead, como o "Cancelar reunião" (NPAC-85, "7A"). */
async function cancelOpenMeetings(tx: Tx, u: AuthUser, leadId: string, meta: RequestMeta) {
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

/** A etapa que a liderança marcou para o "Ligar para a pessoa" (NPAC-87), se houver. */
async function callTargetKey(tx: Tx) {
  const [s] = await tx
    .select({ key: pipelineStages.key })
    .from(pipelineStages)
    .where(eq(pipelineStages.callTarget, true));
  return s?.key ?? null;
}
