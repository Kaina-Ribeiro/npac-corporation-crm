import { z } from 'zod';
import {
  INCOME_BANDS,
  LEAD_SOURCE_OPTIONS,
  LOST_REASON_OTHER_MAX,
  LOST_REASONS,
  MEETING_ORIGINS,
  SOURCE_OTHER_MAX,
  STAGE_KEY_PATTERN,
} from '../enums.js';
import { normalizeEmail, normalizeInstagram, normalizePhoneBR } from '../normalize.js';

/** Etapa por chave; a existência é conferida no banco ("Etapa inexistente"). */
export const stageKeySchema = z.string().regex(STAGE_KEY_PATTERN);

const blankToUndefined = (v: unknown) => (typeof v === 'string' && v.trim() === '' ? undefined : v);

const normalized = (label: string, fn: (s: string) => string | null) =>
  z.preprocess(
    blankToUndefined,
    z
      .string()
      .transform((s, ctx) => {
        const out = fn(s);
        if (out === null) {
          ctx.addIssue({ code: 'custom', message: `${label} inválido` });
          return z.NEVER;
        }
        return out;
      })
      .optional(),
  );

/**
 * Reunião pedida pelos Agendados (NPAC-38): criada junto com o lead ou a troca de etapa, com a
 * origem da etapa (Direto/Follow). Mesmas regras do POST /meetings: horário futuro, closer ativo.
 */
const meetingShape = {
  scheduledAt: z.iso.datetime({ offset: true }).transform((s) => new Date(s)),
  closerId: z.string().min(1, 'Escolha o closer da reunião'),
};
export const stageMeetingSchema = z
  .object({
    ...meetingShape,
    scheduledAt: meetingShape.scheduledAt.refine(
      (d) => d.getTime() > Date.now(),
      'Escolha um horário futuro',
    ),
  })
  .strict();

/**
 * Reunião que já aconteceu, lançada junto da entrada em Agendou Pagamento sem reunião realizada
 * (NPAC-65, cadastro ou troca): mesmas regras do POST /meetings/done (NPAC-62), até um ano atrás.
 */
const YEAR_MS = 365 * 86_400_000;
export const stageMeetingDoneSchema = z
  .object({
    scheduledAt: meetingShape.scheduledAt
      .refine((d) => d.getTime() <= Date.now(), 'Escolha um horário que já passou')
      .refine((d) => d.getTime() >= Date.now() - YEAR_MS, 'Escolha uma data de até um ano atrás'),
    closerId: meetingShape.closerId,
    origin: z.enum(MEETING_ORIGINS),
  })
  .strict();

const cents = z.number().int().positive().max(2_000_000_000);

/**
 * Venda Fechada no cadastro (NPAC-39): "Registrar a venda agora", só para quem tem
 * `sale:register`. Mesmas regras do registro da ficha; `closedOn` (dia de Brasília, nunca futuro)
 * vira `deals.closed_at` e a entrada é o que já foi pago, recebido nesse dia. Closer = o da reunião.
 */
export const leadSaleSchema = z
  .object({
    closedOn: z.iso.date(),
    productId: z.uuid(),
    method: z.enum(['CARD', 'PIX', 'BANK_SLIP', 'PARTIAL']),
    totalCents: cents,
    entryCents: z.number().int().min(0).max(2_000_000_000).default(0),
    installments: z
      .array(
        z
          .object({
            amountCents: cents,
            dueAt: z.iso.datetime({ offset: true }).transform((s) => new Date(s)),
          })
          .strict(),
      )
      .max(120)
      .default([]),
    requestKey: z.uuid(),
  })
  .strict();
export type LeadSaleInput = z.output<typeof leadSaleSchema>;

/**
 * Campos que cada etapa pede (NPAC-38). Aqui só o formato; quando são exigidos (409
 * `MEETING_REQUIRED`, `PAYMENT_REQUIRED`, `REASON_REQUIRED`) a API decide pela etapa.
 */
export const stageFieldsShape = {
  meeting: stageMeetingSchema.optional(),
  /** Agendou Pagamento sem reunião realizada: a que já aconteceu (NPAC-65). */
  meetingDone: stageMeetingDoneSchema.optional(),
  /** Agendou Pagamento: produto e valor combinados (centavos); a data vai em `nextContactAt`. */
  paymentProductId: z.uuid().optional(),
  paymentAmountCents: z.number().int().positive().optional(),
  /**
   * Pagamento parcial (NPAC-41): entrada já paga, menor que o valor; o restante vence na data
   * combinada. `null` apaga (deixou de ser parcial).
   */
  paymentEntryCents: z.number().int().positive().nullable().optional(),
  /** Só o SDR (item 13): closer que completa o pagamento e "já pagou uma entrada" (sim/não). */
  paymentCloserId: z.string().min(1).optional(),
  paymentEntryPaid: z.boolean().optional(),
  /** Sem Perfil: motivo; "Outro" pede o texto. */
  lostReason: z.enum(LOST_REASONS).optional(),
  lostReasonOther: z.preprocess(
    blankToUndefined,
    z.string().trim().max(LOST_REASON_OTHER_MAX).optional(),
  ),
};

export const leadCreateSchema = z
  .object({
    name: z.string().trim().min(2).max(120),
    phone: normalized('Telefone', normalizePhoneBR),
    instagram: normalized('Instagram', normalizeInstagram),
    // Adicional: não conta para a regra de "informe telefone ou Instagram".
    email: z.preprocess(
      blankToUndefined,
      z
        .string()
        .transform(normalizeEmail)
        .pipe(z.email('E-mail inválido').max(254, 'E-mail inválido'))
        .optional(),
    ),
    incomeBand: z.enum(INCOME_BANDS),
    // Cadastro só oferece a lista atual; as antigas (Instagram, WhatsApp) ficam nos leads existentes.
    source: z.enum(LEAD_SOURCE_OPTIONS, { error: 'Escolha a origem' }),
    sourceOther: z.preprocess(blankToUndefined, z.string().trim().max(SOURCE_OTHER_MAX).optional()),
    // Sem `tier`: o perfil vem da faixa de renda (TIER_BY_INCOME_BAND, gatilho no banco).
    sdrId: z.string().optional(),
    closerId: z.string().optional(),
    stageKey: stageKeySchema.default('SONDAGEM'),
    nextContactAt: z.iso
      .datetime({ offset: true })
      .transform((s) => new Date(s))
      .optional(),
    summary: z.string().max(5000).optional(),
    ...stageFieldsShape,
    // Venda Fechada (NPAC-39): a reunião já aconteceu (a API confere o horário).
    meeting: z.object(meetingShape).strict().optional(),
    // Venda direta do SDR (NPAC-65, "4.3A"): Venda Fechada sem reunião; o closer escolhido põe o valor.
    directSale: z.object({ closerId: meetingShape.closerId }).strict().optional(),
    sale: leadSaleSchema.optional(),
    // Sem a venda agora: o produto vendido (obrigatório; do closer da reunião). NPAC-41.
    soldProductId: z.uuid().optional(),
    // Sem a venda agora: a forma de pagamento (obrigatória; no boleto, sem renda extra). NPAC-96.
    soldMethod: z.enum(['CARD', 'PIX', 'BANK_SLIP', 'PARTIAL']).optional(),
  })
  // Agendados: no cadastro a reunião pode já ter começado, de qualquer dia (NPAC-84, Igor 30/11/2026,
  // "1B, 2A, 4C"); entra agendada, sem resultado. Mover para Agendado (PATCH) segue só futuro.
  .refine((v) => v.phone !== undefined || v.instagram !== undefined, {
    message: 'Informe telefone ou Instagram',
    path: ['phone'],
  })
  // O texto só acompanha "Outro"; nas demais origens a API descarta.
  .refine((v) => v.source !== 'OUTRO' || v.sourceOther !== undefined, {
    message: 'Escreva qual é a origem',
    path: ['sourceOther'],
  });

export type LeadCreateInput = z.output<typeof leadCreateSchema>;
