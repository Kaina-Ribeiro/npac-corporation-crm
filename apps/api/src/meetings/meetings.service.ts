import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  leadTimeline,
  meetingConfirmations,
  meetings,
  user,
  withUser,
  type Db,
  type Tx,
} from '@npac/db';
import {
  isLeader,
  papelNoLead,
  type AuthUser,
  type MeetingOrigin,
  type MeetingOutcome,
} from '@npac/shared';
import { and, desc, eq, inArray, max, sql } from 'drizzle-orm';
import { DB } from '../common/db/db.module.js';
import { exigirSdrDoLead } from '../common/sdr-filtro.js';
import { recordActivity } from '../leads/activity.js';
import { lockLead } from '../leads/lead-mutations.service.js';
import {
  applyNoShowNext,
  checkNoShowNext,
  checkRescheduledNext,
  leaveAgendado,
  moveToAgendado,
  type NoShowNext,
} from '../leads/next-step.js';
import { recordLoggedMeetingSaleMark } from '../leads/sale-mark.js';
import { assertIncomeKnown } from '../leads/stage-fields.js';
import { ReminderScheduler } from '../push/reminders.js';
import { cancelMeeting } from './cancel.js';

type Schedule = {
  leadId: string;
  closerId: string;
  scheduledAt: Date;
  origin: MeetingOrigin;
  /** Venda Fechada no cadastro (NPAC-39): a reunião já entra realizada. */
  outcome?: 'DONE';
  outcomeAt?: Date;
};
type MeetingChange = {
  version: number;
  scheduledAt?: Date;
  closerId?: string;
  outcome?: MeetingOutcome;
  cancel?: true;
  /** Próximo passo do No-show (NPAC-91: SDR do lead e liderança) ou a nova data do Remarcado (NPAC-107, 108). */
  next?: NoShowNext;
};

/**
 * Uma reunião não cancelada por lead e minuto (NPAC-82, Igor 27/11/2026): duas iguais, marcadas
 * realizadas, somavam o valor por reunião duas vezes. O banco também recusa (índice da 0094); aqui a
 * resposta sai em português. `except` = a própria reunião, ao remarcar.
 */
async function assertNoMeetingAt(tx: Tx, leadId: string, at: Date, except?: string) {
  const rows = await tx.execute<{ id: string }>(sql`select id from meetings
    where lead_id = ${leadId} and canceled_at is null
      and date_trunc('minute', scheduled_at at time zone 'UTC')
        = date_trunc('minute', ${at.toISOString()}::timestamptz at time zone 'UTC')
      ${except ? sql`and id <> ${except}` : sql``}
    limit 1`);
  if (rows.length)
    throw new ConflictException({
      code: 'MEETING_EXISTS',
      message: 'O lead já tem reunião nesse horário.',
    });
}

/**
 * Agenda numa transação que já travou o lead: closer ativo que fecha vendas, timeline
 * `meeting.scheduled`. Quem chama rearma os lembretes depois do commit (`reminders.rearm()`).
 * Usada pelo POST /meetings e pelos Agendados do cadastro/troca de etapa (NPAC-38). Recusa outra
 * reunião do lead no mesmo minuto (NPAC-82).
 */
export async function scheduleMeeting(tx: Tx, u: AuthUser, input: Schedule) {
  await assertIncomeKnown(tx, input.leadId, 'agendar a reunião');
  const [closer] = await tx
    .select({ id: user.id })
    .from(user)
    .where(and(eq(user.id, input.closerId), eq(user.active, true), eq(user.canClose, true)));
  if (!closer) throw new BadRequestException('Closer inválido');
  await assertNoMeetingAt(tx, input.leadId, input.scheduledAt);
  const [created] = await tx
    .insert(meetings)
    .values({ ...input, createdBy: u.id })
    .returning();
  await recordActivity(tx, u, input.leadId, 'meeting.scheduled', [], created!.id);
  return { id: created!.id, version: created!.version };
}

/**
 * Reunião que já aconteceu (NPAC-62), lançada realizada no próprio horário: o valor por reunião conta
 * no dia dela. Também na entrada em Agendou Pagamento sem reunião realizada (NPAC-65). Quem chama
 * confere a permissão (SDR dono do lead ou liderança) e o horário passado. Com reunião do lead que já
 * passou sem resultado, recusa e diz qual marcar (NPAC-83, Igor 27/11/2026, "1A").
 */
export async function logDoneMeeting(
  tx: Tx,
  u: AuthUser,
  lead: { id: string; sdrId: string; stageId: string },
  input: Omit<Schedule, 'outcome' | 'outcomeAt' | 'leadId'>,
) {
  const [pending] = await tx.execute<{ quando: string }>(sql`
    select to_char(scheduled_at at time zone 'America/Sao_Paulo', 'DD/MM "às" HH24:MI') as quando
    from meetings where lead_id = ${lead.id} and canceled_at is null and outcome is null
      and scheduled_at <= now()
    order by scheduled_at limit 1`);
  if (pending)
    throw new ConflictException({
      code: 'MEETING_PENDING',
      message: `Esse lead já tem uma reunião de ${pending.quando} sem resultado. Marque ela como realizada.`,
    });
  const m = await scheduleMeeting(tx, u, {
    ...input,
    leadId: lead.id,
    outcome: 'DONE',
    outcomeAt: input.scheduledAt,
  });
  await recordActivity(tx, u, lead.id, 'meeting.outcome', ['outcome'], m.id);
  await recordLoggedMeetingSaleMark(tx, u, lead, { id: m.id, scheduledAt: input.scheduledAt });
  return m;
}

@Injectable()
export class MeetingsService {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly reminders: ReminderScheduler,
  ) {}

  async list(u: AuthUser, leadId: string) {
    return withUser(this.db, u.id, async (tx) => {
      const lead = await lockLead(tx, leadId);
      const rows = await tx
        .select()
        .from(meetings)
        .where(eq(meetings.leadId, leadId))
        .orderBy(desc(meetings.scheduledAt))
        .limit(100);
      // Etapas confirmadas no horário atual de cada reunião (a liderança vê o que faltou).
      const confirmed = rows.length
        ? await tx
            .select({
              meetingId: meetingConfirmations.meetingId,
              step: meetingConfirmations.step,
              scheduledAt: meetingConfirmations.scheduledAt,
            })
            .from(meetingConfirmations)
            .where(
              inArray(
                meetingConfirmations.meetingId,
                rows.map((r) => r.id),
              ),
            )
        : [];
      // NPAC-89 (Igor, "16A"): quando o horário atual foi marcado (criação ou a última remarcação; trocar só o
      // closer não conta). A ficha não mostra "não confirmada" de lembrete que já tinha passado nessa hora.
      const reschedules = rows.length
        ? await tx
            .select({ meetingId: leadTimeline.entityId, at: max(leadTimeline.at) })
            .from(leadTimeline)
            .where(
              and(
                eq(leadTimeline.leadId, leadId),
                eq(leadTimeline.kind, 'meeting.rescheduled'),
                sql`'scheduledAt' = any(${leadTimeline.fields})`,
              ),
            )
            .groupBy(leadTimeline.entityId)
        : [];
      // NPAC-108: o "Remarcado" do closer pede a nova data, a não ser que o lead já tenha reunião depois
      // daquela (de outro closer ele não vê; o banco responde).
      const comoCloser = papelNoLead(u, lead) === 'CLOSER';
      const replaced = comoCloser
        ? await tx.execute<{ id: string }>(sql`select id from meetings
            where lead_id = ${leadId} and canceled_at is null and outcome is null
              and reuniao_ja_remarcada(id)`)
        : [];
      return rows.map((m) => ({
        ...m,
        ...(comoCloser ? { replaced: replaced.some((r) => r.id === m.id) } : {}),
        // Das contas (NPAC-99): a ficha mostra o dono atual do lead.
        sdrId: undefined,
        scheduledSetAt: reschedules.find((r) => r.meetingId === m.id)?.at ?? m.createdAt,
        confirmations: confirmed
          .filter(
            (c) => c.meetingId === m.id && c.scheduledAt.getTime() === m.scheduledAt.getTime(),
          )
          .map((c) => c.step),
      }));
    });
  }

  /**
   * "Confirmação enviada" de uma etapa (1 h ou 15 min). Só o dono do lead; reunião de outro
   * é 404, como se não existisse. Idempotente por reunião, etapa e horário.
   */
  async confirm(u: AuthUser, id: string, step: 'H1' | 'M15') {
    return withUser(this.db, u.id, async (tx) => {
      const [m] = await tx.execute<{
        lead_id: string;
        sdr_id: string;
        scheduled_at: Date | string;
        canceled_at: Date | null;
        outcome: string | null;
      }>(sql`select m.lead_id, l.sdr_id, m.scheduled_at, m.canceled_at, m.outcome
        from meetings m join leads l on l.id = m.lead_id
        where m.id = ${id} and l.deleted_at is null`);
      if (!m || m.sdr_id !== u.id) throw new NotFoundException();
      if (m.canceled_at || m.outcome) throw new ConflictException('A reunião já foi encerrada');
      const scheduledAt = new Date(m.scheduled_at);
      if (scheduledAt.getTime() <= Date.now())
        throw new BadRequestException('A reunião já começou');
      const inserted = await tx
        .insert(meetingConfirmations)
        .values({ meetingId: id, step, scheduledAt, userId: u.id })
        .onConflictDoNothing()
        .returning({ id: meetingConfirmations.id });
      if (inserted.length)
        await recordActivity(tx, u, m.lead_id, 'meeting.confirmed', ['step'], id);
      return { ok: true };
    });
  }
  async create(u: AuthUser, input: Schedule) {
    const result = await withUser(this.db, u.id, async (tx) => {
      const lead = await lockLead(tx, input.leadId);
      exigirSdrDoLead(u, lead);
      const created = await scheduleMeeting(tx, u, input);
      // NPAC-105: com a reunião marcada, o lead vai para o Agendado (mesma transação).
      await moveToAgendado(tx, u, lead);
      return created;
    });
    void this.reminders.rearm();
    return result;
  }
  /**
   * Reunião que já aconteceu (NPAC-62, Igor 23/11/2026, "1A, 2A"): o SDR dono do lead ou a liderança
   * lança com o horário passado e ela entra realizada, com `outcome_at` = o horário (o SDR recebe por
   * ela no dia em que aconteceu, como no cadastro em Venda Fechada). Se o lead já está em Venda com a
   * venda vinda de Agendou Pagamento e sem renda extra, a renda entra agora (NPAC-59).
   */
  async createDone(u: AuthUser, input: Omit<Schedule, 'outcome' | 'outcomeAt'>) {
    return withUser(this.db, u.id, async (tx) => {
      const lead = await lockLead(tx, input.leadId);
      exigirSdrDoLead(u, lead);
      return logDoneMeeting(tx, u, lead, input);
    });
  }
  async update(u: AuthUser, id: string, input: MeetingChange) {
    const result = await withUser(this.db, u.id, async (tx) => {
      const [initial] = await tx.select().from(meetings).where(eq(meetings.id, id));
      if (!initial) throw new NotFoundException();
      const lead = await lockLead(tx, initial.leadId);
      const [old] = await tx.select().from(meetings).where(eq(meetings.id, id)).for('update');
      if (!old) throw new NotFoundException();
      if (old.version !== input.version) throw new ConflictException({ code: 'VERSION_CONFLICT' });
      if (old.canceledAt) throw new ConflictException('Reunião cancelada');
      if (input.outcome && old.scheduledAt.getTime() > Date.now())
        throw new BadRequestException('A reunião ainda não aconteceu');
      // Com resultado, a reunião está encerrada: não remarca, não troca closer nem cancela.
      // Só a liderança corrige um resultado registrado errado.
      if (old.outcome && !(input.outcome && isLeader(u.role)))
        throw new ConflictException('A reunião já tem resultado');
      // O mesmo resultado de novo mudaria só o dia do ganho (NPAC-82).
      if (old.outcome && input.outcome === old.outcome)
        throw new ConflictException('A reunião já está com esse resultado');
      if (input.next && input.outcome !== 'NO_SHOW' && input.outcome !== 'RESCHEDULED')
        throw new BadRequestException('O próximo passo vale só para o No-show e o Remarcado.');
      // NPAC-91: no-show é resultado da reunião, não etapa; o lead segue pelo próximo passo.
      if (input.outcome === 'NO_SHOW') checkNoShowNext(u, lead, input.next);
      if (input.outcome === 'RESCHEDULED') await checkRescheduledNext(tx, u, lead, id, input.next);
      if (input.scheduledAt) await assertNoMeetingAt(tx, old.leadId, input.scheduledAt, id);
      if (input.closerId) {
        if (!isLeader(u.role)) throw new ForbiddenException();
        const [closer] = await tx
          .select({ id: user.id })
          .from(user)
          .where(and(eq(user.id, input.closerId), eq(user.active, true), eq(user.canClose, true)));
        if (!closer) throw new BadRequestException('Closer inválido');
      }
      const patch: Partial<typeof meetings.$inferInsert> = {
        version: old.version + 1,
        updatedAt: new Date(),
      };
      if (input.scheduledAt) patch.scheduledAt = input.scheduledAt;
      if (input.closerId) patch.closerId = input.closerId;
      if (input.outcome) {
        patch.outcome = input.outcome;
        // A correção da liderança mantém o dia do primeiro resultado: o ganho não muda de dia (NPAC-82).
        patch.outcomeAt = old.outcomeAt ?? new Date();
      }
      if (input.cancel) patch.canceledAt = new Date();
      const kind = input.cancel
        ? 'meeting.canceled'
        : input.outcome === 'NO_SHOW'
          ? 'meeting.no_show'
          : input.outcome
            ? 'meeting.outcome'
            : 'meeting.rescheduled';
      // Registra antes da alteração que pode revogar o próprio acesso ao lead.
      await recordActivity(
        tx,
        u,
        old.leadId,
        kind,
        Object.keys(patch).filter((k) => !['version', 'updatedAt', 'outcomeAt'].includes(k)),
        id,
      );
      if (input.cancel) {
        await leaveAgendado(tx, u, lead, id);
        await cancelMeeting(tx, id, old.version);
      } else await tx.update(meetings).set(patch).where(eq(meetings.id, id));
      if (input.outcome === 'NO_SHOW' || (input.outcome === 'RESCHEDULED' && input.next))
        await applyNoShowNext(tx, u, lead, input.next, ({ at, closerId }) =>
          scheduleMeeting(tx, u, { leadId: lead.id, closerId, scheduledAt: at, origin: 'FOLLOW' }),
        );
      return { id, version: old.version + 1 };
    });
    // Depois do commit: remarcar recomeça as etapas; cancelar ou resultado desarma.
    void this.reminders.rearm();
    return result;
  }
}
