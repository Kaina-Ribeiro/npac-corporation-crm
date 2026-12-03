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
  leadContactTaken,
  leads,
  leadTasks,
  meetings,
  pipelineStages,
  products,
  user,
  withUser,
  type Db,
  type Tx,
} from '@npac/db';
import {
  TIER_BY_INCOME_BAND,
  isLeader,
  isLegacyLeadSource,
  papelNoLead,
  type AuthUser,
  type LeadUpdateInput,
} from '@npac/shared';
import { and, desc, eq, isNull, sql } from 'drizzle-orm';
import { DB } from '../common/db/db.module.js';
import { exigirSdrDoLead } from '../common/sdr-filtro.js';
import { FieldCrypto } from '../common/crypto/field-crypto.js';
import { logDoneMeeting, scheduleMeeting } from '../meetings/meetings.service.js';
import { ReminderScheduler } from '../push/reminders.js';
import { recordActivity } from './activity.js';
import { LeadsRepository } from './leads.repository.js';
import { cancelOpenMeetings, moveOpenTasks } from './next-step.js';
import { directSalePartial, recordSaleMark, type SaleMethodKey } from './sale-mark.js';
import type { RequestMeta } from './leads.service.js';
import {
  assertIncomeStage,
  PAYMENT_COMPLETION_FIELDS,
  resolveStageFields,
  STAGE_DATA_FIELDS,
  timelineField,
  type StageState,
} from './stage-fields.js';

/** Campos da timeline que acompanham a troca de etapa: com eles a mudança ainda é "moveu". */
const MOVE_FIELDS = new Set(['stageKey', 'nextContactAt', 'payment', 'lostReason']);
export const sameValue = (a: unknown, b: unknown) =>
  a instanceof Date && b instanceof Date ? a.getTime() === b.getTime() : a === b;

/** Ação rápida do Hoje (pedido do cliente, 04/11/2026). */
export type QuickAction = {
  version: number;
  action: 'CALLED' | 'RESCHEDULED' | 'NEXT_ACTION';
  at?: Date;
  title?: string;
};

/** Venda só entra pelo registro da venda (POST /finance/deals), nunca por cadastro ou PATCH. */
export const saleRequired = () =>
  new ConflictException({
    code: 'SALE_REQUIRED',
    message: 'Para mover para Venda, registre a venda na ficha do lead.',
  });

/** Bloqueio de linha + versão: uma edição antiga não sobrescreve a versão atual. */
export async function lockLead(tx: Tx, id: string, version?: number) {
  const [row] = await tx.select().from(leads).where(eq(leads.id, id)).for('update');
  if (!row || row.deletedAt) throw new NotFoundException();
  if (version !== undefined && row.version !== version)
    throw new ConflictException({
      code: 'VERSION_CONFLICT',
      message: 'O lead mudou. Atualize e tente novamente.',
    });
  return row;
}

@Injectable()
export class LeadMutationsService {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly crypto: FieldCrypto,
    private readonly repo: LeadsRepository,
    private readonly reminders: ReminderScheduler,
  ) {}

  async update(u: AuthUser, id: string, input: LeadUpdateInput, meta: RequestMeta) {
    const keys = Object.keys(input).filter((k) => k !== 'version');
    // Na timeline o texto de "Outro" conta como a própria origem (a lista de campos é fechada);
    // pagamento e motivo entram pelo nome do grupo; a reunião tem o próprio registro.
    const fields = [
      ...new Set(
        keys
          .filter((k) => k !== 'meeting' && k !== 'meetingDone')
          .map((k) => (k === 'sourceOther' ? 'source' : timelineField(k))),
      ),
    ];
    const result = await withUser(this.db, u.id, async (tx) => {
      const old = await lockLead(tx, id, input.version);
      // No lead dos outros SDRs, quem é SDR e Closer age como closer (NPAC-90).
      const comoCloser = papelNoLead(u, old) === 'CLOSER';
      const [current] = await tx
        .select({ key: pipelineStages.key })
        .from(pipelineStages)
        .where(eq(pipelineStages.id, old.stageId));
      let target = current!.key;
      let stageId = old.stageId;
      if (input.stageKey) {
        const found = await this.repo.stageId(tx, input.stageKey);
        if (!found) throw new BadRequestException('Etapa inexistente');
        stageId = found;
        target = input.stageKey;
      }
      const stageChanged = stageId !== old.stageId;
      if (stageChanged || input.incomeBand)
        await assertIncomeStage(tx, input.incomeBand ?? old.incomeBand, target);
      // Closer move a etapa e, junto com a troca, grava os dados dela (pagamento, motivo, data).
      // Reunião nova ele não agenda (RLS e permissão `meeting:schedule`). Sem trocar a etapa, só
      // o closer do lead completa o pagamento que o SDR informou (item 13).
      const completing =
        !stageChanged &&
        target === 'AGENDOU_PAGAMENTO' &&
        old.closerId === u.id &&
        old.paymentProductId !== null &&
        old.paymentAmountCents === null &&
        input.paymentAmountCents !== undefined &&
        keys.every((k) => (PAYMENT_COMPLETION_FIELDS as readonly string[]).includes(k));
      if (
        comoCloser &&
        !completing &&
        keys.some(
          (k) =>
            k !== 'stageKey' &&
            !(stageChanged && (STAGE_DATA_FIELDS as readonly string[]).includes(k)),
        )
      )
        throw new ForbiddenException();
      const source = input.source ?? old.source;
      if (input.source && input.source !== old.source && isLegacyLeadSource(input.source))
        throw new BadRequestException('Esta origem não é mais usada. Escolha uma da lista.');
      const sourceOther =
        source !== 'OUTRO'
          ? null
          : input.sourceOther !== undefined
            ? input.sourceOther
            : old.sourceOther;
      // Leads antigos em "Outro" ficaram sem texto; só exige ao escolher "Outro" agora.
      if (source === 'OUTRO' && old.source !== 'OUTRO' && !sourceOther)
        throw new BadRequestException('Escreva qual é a origem');
      if (!isLeader(u.role) && fields.some((f) => f === 'sdrId' || f === 'closerId'))
        throw new ForbiddenException();
      if (input.sdrId && !(await this.repo.activeUserFlags(tx, input.sdrId))?.canProspect)
        throw new BadRequestException('SDR inválido');
      if (input.closerId && !(await this.repo.activeUserFlags(tx, input.closerId))?.canClose)
        throw new BadRequestException('Closer inválido');
      const phoneBidx =
        input.phone === undefined
          ? old.phoneBidx
          : input.phone
            ? this.crypto.blindIndex(input.phone)
            : null;
      const instagram = input.instagram === undefined ? old.instagram : input.instagram;
      if (!phoneBidx && !instagram) throw new BadRequestException('Informe telefone ou Instagram');
      const emailBidx =
        input.email === undefined
          ? old.emailBidx
          : input.email
            ? this.crypto.blindIndex(input.email)
            : null;
      for (const key of [
        phoneBidx && `phone:${phoneBidx}`,
        instagram && `instagram:${instagram}`,
        emailBidx && `email:${emailBidx}`,
      ]
        .filter((v): v is string => Boolean(v))
        .sort()) {
        await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${key}, 0))`);
      }
      if (await leadContactTaken(tx, phoneBidx, instagram, emailBidx, id))
        throw new ConflictException({ code: 'DUPLICATE_LEAD', message: 'Contato já cadastrado.' });
      const patch: Partial<typeof leads.$inferInsert> = {
        version: old.version + 1,
        updatedAt: new Date(),
      };
      for (const key of ['name', 'incomeBand', 'source', 'sdrId', 'closerId', 'summary'] as const) {
        if (input[key] !== undefined) Object.assign(patch, { [key]: input[key] });
      }
      if (input.stageKey) {
        patch.stageId = stageId;
        if (stageChanged) await this.guardSaleStage(tx, id, input.stageKey);
        // Saiu da Venda sem a venda registrada: o produto informado no cadastro deixa de valer.
        if (stageChanged && old.soldProductId) patch.soldProductId = null;
      }
      // Dados da etapa (NPAC-38): exigidos só na troca; fora da etapa são apagados.
      const stage = await resolveStageFields(tx, {
        leadId: id,
        target,
        changed: stageChanged,
        input,
        old: old as StageState,
        papel: papelNoLead(u, old),
        closerId: old.closerId,
        leavingPayment: stageChanged && current!.key === 'AGENDOU_PAGAMENTO',
      });
      for (const [key, value] of Object.entries(stage.values) as [keyof StageState, unknown][]) {
        if (sameValue(value, old[key])) continue;
        Object.assign(patch, { [key]: value });
        if (!fields.includes(timelineField(key))) fields.push(timelineField(key));
      }
      if (stage.closerId && stage.closerId !== old.closerId) patch.closerId = stage.closerId;
      if (input.phone !== undefined) {
        patch.phoneBidx = phoneBidx;
        patch.phoneEnc = input.phone ? this.crypto.encrypt(input.phone) : null;
      }
      if (input.instagram !== undefined) patch.instagram = instagram;
      if (input.email !== undefined) {
        patch.emailBidx = emailBidx;
        patch.emailEnc = input.email ? this.crypto.encrypt(input.email) : null;
      }
      if (sourceOther !== old.sourceOther) patch.sourceOther = sourceOther ?? null;
      // O perfil acompanha a faixa (gatilho no banco); a timeline registra quando ele muda.
      if (input.incomeBand && TIER_BY_INCOME_BAND[input.incomeBand] !== old.tier) {
        patch.tier = TIER_BY_INCOME_BAND[input.incomeBand];
        fields.push('tier');
      }
      const kind =
        fields.includes('sdrId') || fields.includes('closerId')
          ? 'lead.reassigned'
          : fields.includes('stageKey') && fields.every((f) => MOVE_FIELDS.has(f))
            ? 'lead.moved'
            : 'lead.updated';
      // Closer sem reunião perde o lead ao tirá-lo de Agendou Pagamento, e a timeline só aceita
      // lead visível: ele registra antes. Os demais depois, para o aviso ir ao dono novo.
      if (comoCloser) await recordActivity(tx, u, id, kind, fields, undefined, meta);
      // Agendou Pagamento sem reunião realizada (NPAC-65): a que já aconteceu entra antes da troca.
      if (stage.meetingDone) await logDoneMeeting(tx, u, old, stage.meetingDone);
      await tx.update(leads).set(patch).where(eq(leads.id, id));
      if (!comoCloser) await recordActivity(tx, u, id, kind, fields, undefined, meta);
      if (stage.notifyCloser)
        await recordActivity(tx, u, id, 'payment.pending', [], undefined, meta);
      // Trocou o SDR: as tarefas abertas do antigo vão junto (NPAC-107, "4A").
      if (patch.sdrId && patch.sdrId !== old.sdrId)
        await moveOpenTasks(tx, old.sdrId, patch.sdrId, id);
      // Mesma transação: se a reunião falhar, a etapa não muda.
      if (stage.meeting) await scheduleMeeting(tx, u, { leadId: id, ...stage.meeting });
      // Sem Perfil cancela a reunião marcada (NPAC-107, "3A"), como o "Lead perdido".
      const canceled =
        stageChanged && target === 'PERDIDO' ? await cancelOpenMeetings(tx, u, id, meta) : 0;
      return { id, version: old.version + 1, agenda: Boolean(stage.meeting) || canceled > 0 };
    });
    // Depois do commit, como no POST /meetings.
    if (result.agenda) void this.reminders.rearm();
    return { id: result.id, version: result.version };
  }

  /**
   * Chamado: registra e tira o próximo contato. Remarcado: novo próximo contato. Próxima ação:
   * vira tarefa com prazo e o lead sai da lista de contatos. Tudo numa transação, com versão.
   */
  async quickAction(u: AuthUser, id: string, input: QuickAction, meta: RequestMeta) {
    if (input.action !== 'CALLED' && !input.at) throw new BadRequestException('Informe a data');
    if (input.action === 'NEXT_ACTION' && !input.title?.trim())
      throw new BadRequestException('Informe a próxima ação');
    return withUser(this.db, u.id, async (tx) => {
      const old = await lockLead(tx, id, input.version);
      exigirSdrDoLead(u, old);
      // A data do pagamento combinado é do closer e da liderança (item 13); quem é SDR e Closer
      // marca a data quando o closer do pagamento é ele (NPAC-90).
      if (papelNoLead(u, old) === 'SDR' && old.closerId !== u.id) {
        const [stage] = await tx
          .select({ key: pipelineStages.key })
          .from(pipelineStages)
          .where(eq(pipelineStages.id, old.stageId));
        if (stage?.key === 'AGENDOU_PAGAMENTO')
          throw new ForbiddenException('A data do pagamento fica com o closer.');
      }
      const nextContactAt = input.action === 'RESCHEDULED' ? input.at! : null;
      await tx
        .update(leads)
        .set({ nextContactAt, version: old.version + 1, updatedAt: new Date() })
        .where(eq(leads.id, id));
      if (input.action === 'NEXT_ACTION') {
        const [task] = await tx
          .insert(leadTasks)
          .values({
            leadId: id,
            title: input.title!.trim(),
            dueAt: input.at!,
            // Mesma regra da tarefa da ficha: a liderança delega ao SDR do lead.
            assigneeId: isLeader(u.role) ? old.sdrId : u.id,
            createdBy: u.id,
          })
          .returning({ id: leadTasks.id });
        await recordActivity(tx, u, id, 'task.created', [], task!.id, meta);
      } else {
        await recordActivity(
          tx,
          u,
          id,
          input.action === 'CALLED' ? 'lead.called' : 'lead.contact_rescheduled',
          ['nextContactAt'],
          undefined,
          meta,
        );
      }
      return { id, version: old.version + 1 };
    });
  }

  /**
   * Marcar venda (NPAC-48, Igor 17/11/2026): depois da reunião realizada, o SDR do lead (ou a
   * liderança) informa só o produto, sem valor. O lead vai para Venda como "venda a registrar"
   * (mesmo estado do cadastro em Venda Fechada), o closer da reunião passa a ser o do lead e
   * recebe o pedido de registro; o SDR ganha a renda extra do produto na data de hoje (1A).
   * Vindo de Agendou Pagamento (NPAC-68, Igor 23/11/2026: o cliente pagou), o closer da venda é o
   * do pagamento (`leads.closer_id`), e o produto, um dele; a reunião realizada continua obrigatória.
   * Venda direta (NPAC-65, Igor 23/11/2026, "4.1A, 2.1A"): sem reunião realizada e fora de Agendou
   * Pagamento, o SDR escolhe o closer (`directSale.closerId`); a marcação fica sem reunião.
   * Forma de pagamento (NPAC-96, Igor 01/12/2026, "1C"): no boleto, a renda extra vale R$ 0; quando o
   * closer registrar, vale a forma dele. Venda direta não é Parcial (NPAC-65).
   */
  async markSale(
    u: AuthUser,
    id: string,
    input: {
      version: number;
      productId: string;
      method: SaleMethodKey;
      directSale?: { closerId: string };
    },
    meta: RequestMeta,
  ) {
    if (input.directSale && input.method === 'PARTIAL') throw directSalePartial();
    return withUser(this.db, u.id, async (tx) => {
      const old = await lockLead(tx, id, input.version);
      exigirSdrDoLead(u, old);
      const [current] = await tx
        .select({ key: pipelineStages.key })
        .from(pipelineStages)
        .where(eq(pipelineStages.id, old.stageId));
      if (current!.key === 'VENDA')
        throw new ConflictException({
          code: 'ALREADY_SOLD',
          message: 'Este lead já está em Venda.',
        });
      await assertIncomeStage(tx, old.incomeBand, 'VENDA');
      // A reunião realizada mais recente (pelo horário, como a ficha mostra) decide o closer da venda.
      const [meeting] = await tx
        .select({ id: meetings.id, closerId: meetings.closerId })
        .from(meetings)
        .where(
          and(eq(meetings.leadId, id), eq(meetings.outcome, 'DONE'), isNull(meetings.canceledAt)),
        )
        .orderBy(desc(meetings.scheduledAt), desc(meetings.id))
        .limit(1);
      const leavingPayment = current!.key === 'AGENDOU_PAGAMENTO';
      if (input.directSale && (meeting || leavingPayment))
        throw new ConflictException({
          code: 'NOT_DIRECT_SALE',
          message: meeting
            ? 'Este lead teve reunião realizada: marque a venda pela reunião.'
            : 'Agendou Pagamento vem depois da reunião: lance a reunião que já aconteceu.',
        });
      if (!meeting && !input.directSale)
        throw new ConflictException({
          code: 'MEETING_DONE_REQUIRED',
          message: 'Marque a venda depois de uma reunião realizada.',
        });
      const closerId = input.directSale
        ? input.directSale.closerId
        : (leavingPayment && old.closerId) || meeting!.closerId;
      const [product] = await tx
        .select({ id: products.id })
        .from(products)
        .innerJoin(user, eq(user.id, products.closerId))
        .where(
          and(
            eq(products.id, input.productId),
            eq(products.closerId, closerId),
            eq(products.active, true),
            eq(user.active, true),
            eq(user.canClose, true),
          ),
        );
      if (!product)
        throw new BadRequestException(
          input.directSale
            ? 'Produto inválido para o closer escolhido'
            : closerId === meeting!.closerId
              ? 'Produto inválido para o closer da reunião'
              : 'Produto inválido para o closer do pagamento',
        );
      const venda = await this.repo.stageId(tx, 'VENDA');
      if (!venda) throw new BadRequestException('Etapa de venda não configurada');
      // Saindo de Agendou Pagamento, o combinado deixa de valer (como no registro da venda).
      const stage = await resolveStageFields(tx, {
        leadId: id,
        target: 'VENDA',
        changed: true,
        input: {},
        old: old as StageState,
        papel: papelNoLead(u, old),
        closerId: old.closerId,
        leavingPayment,
      });
      await tx
        .update(leads)
        .set({
          ...stage.values,
          stageId: venda,
          soldProductId: product.id,
          closerId,
          version: old.version + 1,
          updatedAt: new Date(),
        })
        .where(eq(leads.id, id));
      await recordSaleMark(tx, u, {
        leadId: id,
        sdrId: old.sdrId,
        productId: product.id,
        meetingId: meeting?.id ?? null,
        method: input.method,
      });
      const fields = ['stageKey'];
      if (closerId !== old.closerId) fields.push('closerId');
      await recordActivity(tx, u, id, 'lead.moved', fields, undefined, meta);
      // O aviso vai ao closer do lead (e ao SDR, quando quem marca é a liderança). Entidade = a reunião
      // só quando o closer dela é o da venda: o closer de outra reunião não registra esta venda.
      await recordActivity(
        tx,
        u,
        id,
        'sale.pending',
        [],
        meeting && closerId === meeting.closerId ? meeting.id : undefined,
        meta,
      );
      return { id, version: old.version + 1 };
    });
  }

  /**
   * A etapa Venda acompanha a venda registrada: só entra pelo registro (que cria a venda e
   * as parcelas) e só sai pelo estorno. Mover à mão deixaria funil e financeiro divergentes.
   */
  private async guardSaleStage(tx: Tx, id: string, target: string) {
    if (target === 'VENDA') throw saleRequired();
    const [active] = await tx
      .select({ id: deals.id })
      .from(deals)
      .where(and(eq(deals.leadId, id), isNull(deals.reversedAt)));
    if (active)
      throw new ConflictException({
        code: 'ACTIVE_SALE',
        message: 'Este lead tem uma venda ativa. Estorne a venda antes de mudar a etapa.',
      });
  }

  async remove(u: AuthUser, id: string, version: number, meta: RequestMeta) {
    return withUser(this.db, u.id, async (tx) => {
      const old = await lockLead(tx, id, version);
      const [active] = await tx
        .select({ id: deals.id })
        .from(deals)
        .where(and(eq(deals.leadId, id), isNull(deals.reversedAt)));
      if (active)
        throw new ConflictException({
          code: 'ACTIVE_SALE',
          message: 'Estorne a venda ativa antes de excluir o lead.',
        });
      await recordActivity(tx, u, id, 'lead.deleted', [], undefined, meta);
      await tx
        .update(leads)
        .set({ deletedAt: new Date(), updatedAt: new Date(), version: old.version + 1 })
        .where(eq(leads.id, id));
      return { id, version: old.version + 1 };
    });
  }
}
