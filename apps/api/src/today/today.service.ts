import { ForbiddenException, Inject, Injectable } from '@nestjs/common';
import {
  auditLog,
  deals,
  payments,
  leads,
  leadTasks,
  meetingConfirmations,
  meetings,
  pipelineStages,
  products,
  user,
  withUser,
  type Db,
} from '@npac/db';
import {
  can,
  papelNoLead,
  soCloser,
  soSdr,
  spDayRange,
  type AuthUser,
  isLeader,
} from '@npac/shared';
import {
  and,
  asc,
  eq,
  gte,
  inArray,
  isNotNull,
  isNull,
  lt,
  notInArray,
  or,
  sql,
  type SQL,
} from 'drizzle-orm';
import { DB } from '../common/db/db.module.js';

@Injectable()
export class TodayService {
  constructor(@Inject(DB) private readonly db: Db) {}
  async search(u: AuthUser, filters: { sdrId?: string; closerId?: string }) {
    if (!isLeader(u.role) && (filters.sdrId || filters.closerId)) throw new ForbiddenException();
    const { start, end } = spDayRange(new Date());
    return withUser(this.db, u.id, async (tx) => {
      const scope: SQL[] = [isNull(leads.deletedAt)];
      if (filters.sdrId) scope.push(eq(leads.sdrId, filters.sdrId));
      if (filters.closerId)
        scope.push(
          sql`exists(select 1 from ${meetings} where ${meetings.leadId} = ${leads.id} and ${meetings.closerId} = ${filters.closerId} and ${meetings.canceledAt} is null)`,
        );
      const base = () =>
        tx
          .select({
            id: leads.id,
            name: leads.name,
            nextContactAt: leads.nextContactAt,
            version: leads.version,
            sdrId: leads.sdrId,
          })
          .from(leads)
          .innerJoin(pipelineStages, eq(pipelineStages.id, leads.stageId));
      // Quem é SDR e Closer (NPAC-90) age como closer nos leads dos outros SDRs: sem a ação rápida
      // nem o próximo passo do Concluir tarefa. Só sai para ele (o só Closer já não tem as duas).
      const marcar = <T extends { sdrId: string | null }>(rows: T[]) =>
        rows.map(({ sdrId, ...r }) =>
          !soCloser(u) && sdrId !== null && papelNoLead(u, { sdrId }) === 'CLOSER'
            ? { ...r, comoCloser: true as const }
            : r,
        );
      // O pagamento combinado é do closer (item 13): não entra no Hoje do SDR.
      const open = notInArray(
        pipelineStages.key,
        soSdr(u) ? ['VENDA', 'PERDIDO', 'AGENDOU_PAGAMENTO'] : ['VENDA', 'PERDIDO'],
      );
      // Atrasado = já passou da hora (não só de ontem): o contato de hoje vencido sobe sozinho.
      const now = new Date();
      const overdue = marcar(
        await base()
          .where(and(...scope, open, lt(leads.nextContactAt, now)))
          .orderBy(asc(leads.nextContactAt), asc(leads.id))
          .limit(100),
      );
      const contacts = marcar(
        await base()
          .where(and(...scope, open, gte(leads.nextContactAt, now), lt(leads.nextContactAt, end)))
          .orderBy(asc(leads.nextContactAt), asc(leads.id))
          .limit(100),
      );
      const calls = await tx
        .select({
          id: meetings.id,
          leadId: leads.id,
          name: leads.name,
          scheduledAt: meetings.scheduledAt,
          outcome: meetings.outcome,
          version: meetings.version,
          sdrId: leads.sdrId,
          closerId: meetings.closerId,
          closerName: user.name,
        })
        .from(meetings)
        .innerJoin(leads, eq(leads.id, meetings.leadId))
        .innerJoin(user, eq(user.id, meetings.closerId))
        .where(
          and(
            ...scope,
            isNull(meetings.canceledAt),
            gte(meetings.scheduledAt, start),
            lt(meetings.scheduledAt, end),
          ),
        )
        .orderBy(asc(meetings.scheduledAt), asc(meetings.id))
        .limit(100);
      // Reunião que passou sem resultado fica pendente em qualquer etapa do lead, de qualquer data.
      const lateCalls = await tx
        .select({
          id: meetings.id,
          leadId: leads.id,
          name: leads.name,
          scheduledAt: meetings.scheduledAt,
          version: meetings.version,
          closerId: meetings.closerId,
          closerName: user.name,
          sdrId: leads.sdrId,
        })
        .from(meetings)
        .innerJoin(leads, eq(leads.id, meetings.leadId))
        .innerJoin(user, eq(user.id, meetings.closerId))
        .where(
          and(
            ...scope,
            isNull(meetings.canceledAt),
            isNull(meetings.outcome),
            lt(meetings.scheduledAt, now),
            // O escopo aceita o lead com qualquer reunião do closer; aqui vale a reunião dele.
            filters.closerId ? eq(meetings.closerId, filters.closerId) : undefined,
          ),
        )
        .orderBy(asc(meetings.scheduledAt), asc(meetings.id))
        .limit(100);
      // NPAC-91: quem é o closer no lead marca o No-show sem o próximo passo (vai para Em follow-up).
      const comoCloserNo = (sdrId: string) =>
        papelNoLead(u, { sdrId }) === 'CLOSER' ? { comoCloser: true as const } : {};
      const overdueMeetings = lateCalls.map(({ closerId, closerName, sdrId, ...m }) => ({
        ...m,
        closer: { id: closerId, name: closerName },
        ...comoCloserNo(sdrId),
      }));
      const openTasks = await tx
        .select({
          id: leadTasks.id,
          leadId: leads.id,
          name: leads.name,
          title: leadTasks.title,
          dueAt: leadTasks.dueAt,
          version: leadTasks.version,
          sdrId: leads.sdrId,
        })
        .from(leadTasks)
        .leftJoin(leads, eq(leads.id, leadTasks.leadId))
        .where(
          and(
            or(
              and(isNotNull(leads.id), ...scope),
              // Tarefa pessoal é só de quem a tem; a liderança vê as de alguém ao filtrar por ela.
              and(
                isNull(leadTasks.leadId),
                eq(leadTasks.assigneeId, filters.sdrId ?? filters.closerId ?? u.id),
              ),
            ),
            isNull(leadTasks.completedAt),
            or(lt(leadTasks.dueAt, end), isNull(leadTasks.dueAt)),
            isLeader(u.role) ? undefined : eq(leadTasks.assigneeId, u.id),
          ),
        )
        .orderBy(sql`${leadTasks.dueAt} asc nulls last`, asc(leadTasks.id))
        .limit(100);
      const isLate = (t: { dueAt: Date | null }) => t.dueAt !== null && t.dueAt < now;
      const marked = marcar(openTasks);
      const overdueTasks = marked.filter(isLate);
      const tasks = marked.filter((t) => !isLate(t));
      // Vendas a registrar (NPAC-51): lead em Venda sem venda ativa. Quem registra é o closer da
      // venda (`leads.closer_id`, definido ao marcar a venda ou no cadastro) ou a liderança.
      const pendingSales = !can(u, 'sale:register')
        ? []
        : await tx
            .select({
              id: leads.id,
              name: leads.name,
              product: products.name,
              closerId: leads.closerId,
              closerName: user.name,
            })
            .from(leads)
            .innerJoin(pipelineStages, eq(pipelineStages.id, leads.stageId))
            .leftJoin(products, eq(products.id, leads.soldProductId))
            .leftJoin(user, eq(user.id, leads.closerId))
            .where(
              and(
                isNull(leads.deletedAt),
                eq(pipelineStages.key, 'VENDA'),
                sql`not exists(select 1 from ${deals} where ${deals.leadId} = ${leads.id} and ${deals.reversedAt} is null)`,
                filters.sdrId ? eq(leads.sdrId, filters.sdrId) : undefined,
                isLeader(u.role)
                  ? filters.closerId
                    ? eq(leads.closerId, filters.closerId)
                    : undefined
                  : eq(leads.closerId, u.id),
              ),
            )
            .orderBy(asc(leads.updatedAt), asc(leads.id))
            .limit(100);
      const salesToRegister = pendingSales.map(({ closerId, closerName, ...s }) => ({
        ...s,
        closer: closerId && closerName ? { id: closerId, name: closerName } : null,
      }));
      await tx.insert(auditLog).values({
        actorId: u.id,
        action: 'today.view',
        entityType: 'lead',
        data: {
          ids: [
            ...overdue,
            ...contacts,
            ...calls,
            ...overdueMeetings,
            ...overdueTasks,
            ...tasks,
            ...salesToRegister,
          ].map((r) => ('leadId' in r ? r.leadId : r.id)),
        },
      });
      // Cobranças são de quem registra recebimento; o SDR não recebe (pedido do cliente, 04/11).
      const charges = !can(u, 'sale:register')
        ? []
        : await tx
            .select({
              id: payments.id,
              dealId: deals.id,
              leadId: leads.id,
              name: leads.name,
              amountCents: payments.amountCents,
              dueAt: payments.dueAt,
              version: payments.version,
            })
            .from(payments)
            .innerJoin(deals, eq(deals.id, payments.dealId))
            .innerJoin(leads, eq(leads.id, deals.leadId))
            .where(
              and(
                isNull(payments.paidAt),
                isNull(deals.reversedAt),
                lt(payments.dueAt, end),
                filters.sdrId ? eq(deals.sdrId, filters.sdrId) : undefined,
                filters.closerId ? eq(deals.closerId, filters.closerId) : undefined,
              ),
            )
            .orderBy(asc(payments.dueAt), asc(payments.id))
            .limit(100);
      // Lembretes de confirmação: só nas reuniões em que a pessoa é dona do lead.
      const own = calls.filter((c) => c.sdrId === u.id && !c.outcome);
      const confirmed = own.length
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
                own.map((c) => c.id),
              ),
            )
        : [];
      const withReminders = calls.map(({ sdrId, closerId, closerName, ...c }) => ({
        ...c,
        closer: { id: closerId, name: closerName },
        ...comoCloserNo(sdrId),
        reminders:
          sdrId === u.id && !c.outcome
            ? {
                confirmed: confirmed
                  .filter(
                    (x) =>
                      x.meetingId === c.id && x.scheduledAt.getTime() === c.scheduledAt.getTime(),
                  )
                  .map((x) => x.step as 'H1' | 'M15'),
              }
            : null,
      }));
      // Formulários ainda não vistos pela própria pessoa: só nome e horário.
      const forms = await tx.execute<{ id: string; leadId: string; name: string; at: string }>(sql`
        select n.id, t.lead_id as "leadId", l.name, t.at
        from notifications n join lead_timeline t on t.id = n.timeline_id
        join leads l on l.id = t.lead_id and l.deleted_at is null
        where n.user_id = ${u.id} and n.read_at is null and t.kind = 'form.received'
        order by t.at desc, n.id limit 20`);
      return {
        formsNew: forms.map((f) => ({ ...f, at: new Date(f.at).toISOString() })),
        overdue,
        overdueMeetings,
        overdueTasks,
        contacts,
        meetings: withReminders,
        tasks,
        charges,
        salesToRegister,
      };
    });
  }
}
