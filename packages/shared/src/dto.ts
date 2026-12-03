import type { IncomeBand, LeadSource, LostReason, StageKey, Tier } from './enums.js';

/**
 * Lead como a API devolve (telefone já decifrado; só para quem pode ver o lead). Para o SDR,
 * `paymentAmountCents` e `paymentEntryCents` vêm sempre nulos: SDR não vê R$ de venda.
 */
export type LeadDTO = {
  id: string;
  name: string;
  phone: string | null;
  instagram: string | null;
  email: string | null;
  incomeBand: IncomeBand;
  source: LeadSource;
  /** Texto de quando a origem é "Outro". */
  sourceOther: string | null;
  tier: Tier;
  stageKey: StageKey;
  sdr: { id: string; name: string };
  /** Quem é SDR e Closer (NPAC-90), num lead de outro SDR: age como closer (só sai para ele). */
  comoCloser?: true;
  closer: { id: string; name: string } | null;
  nextContactAt: string | null;
  summary: string | null;
  /** Agendou Pagamento: produto e valor combinados (pré-preenchem o registro da venda). */
  paymentProductId: string | null;
  paymentAmountCents: number | null;
  /** Pagamento parcial (NPAC-41): entrada já paga; o restante vence em `nextContactAt`. */
  paymentEntryCents: number | null;
  /** "Já pagou uma entrada" (item 13): o SDR marca sim/não; `paymentEntryCents` é do closer. */
  paymentEntryPaid: boolean;
  /** Em Agendou Pagamento com produto e sem valor: o closer ainda completa (item 13, 3A). */
  paymentToComplete: boolean;
  /** Sem Perfil: motivo e o texto de "Outro". */
  lostReason: LostReason | null;
  lostReasonOther: string | null;
  /** Em Venda sem venda ativa (NPAC-39): cadastrado como Venda Fechada, falta registrar a venda. */
  saleToRegister: boolean;
  /** Produto vendido informado no cadastro da venda a registrar (NPAC-41); pré-preenche a venda. */
  soldProductId: string | null;
  /** NPAC-91: horário do último no-show do lead; a marca "No-show DD/MM" fica para sempre (3B). */
  ultimoNoShow: string | null;
  /** NPAC-91: no Agendado, o horário da última reunião se ela foi realizada (aviso do card, 2A). */
  reuniaoRealizada: string | null;
  version: number;
  createdAt: string;
};

export type Page<T> = { items: T[]; total: number; page: number; pageSize: number };

export type LeadCatalog = {
  /** `system`: coluna com regra de negócio (renomeia e reordena, não exclui). */
  stages: {
    id: string;
    key: StageKey;
    label: string;
    position: number;
    system: boolean;
    /** NPAC-87: "Ligar para a pessoa" leva para esta etapa (só etapa da liderança, uma só). */
    callTarget: boolean;
    /** NPAC-87: aceita lead em "Descobrindo renda" (só etapa da liderança). */
    unknownIncome: boolean;
  }[];
  team: {
    id: string;
    name: string;
    role: import('./enums.js').Role;
    canProspect: boolean;
    canClose: boolean;
  }[];
  /**
   * Nome do SDR logado (só para o papel SDR, NPAC-66): o filtro de SDR de Leads, Pipeline e
   * Relatórios fica só com ele, sem "Todos"; a API ignora outro `sdrId`.
   */
  sdrFixo?: string;
};
/** Resposta do Google Forms ligada ao lead. */
export type FormResponseDTO = {
  id: string;
  submittedAt: string;
  answers: { q: string; a: string }[];
};

export type LeadActivityDTO = {
  notes: { id: string; body: string; createdBy: string; version: number; createdAt: string }[];
  tasks: {
    id: string;
    title: string;
    dueAt: string | null;
    completedAt: string | null;
    assigneeId: string;
    version: number;
  }[];
  timeline: { id: string; kind: string; actorId: string; fields: string[]; at: string }[];
};
export type MeetingDTO = {
  id: string;
  leadId: string;
  closerId: string;
  scheduledAt: string;
  origin: import('./enums.js').MeetingOrigin;
  outcome: import('./enums.js').MeetingOutcome | null;
  canceledAt: string | null;
  version: number;
  /** Etapas de confirmação ("Confirmação enviada") feitas no horário atual. */
  confirmations: import('./reminders.js').ReminderStepConfirm[];
  /** NPAC-89: quando o horário atual foi marcado (criação ou a última remarcação). */
  scheduledSetAt: string;
  /** Só para o closer (NPAC-108): sem resultado, e o lead já tem outra reunião depois desta. */
  replaced?: boolean;
};
export type PipelineLead = Pick<
  LeadDTO,
  | 'id'
  | 'name'
  | 'tier'
  | 'stageKey'
  | 'version'
  | 'nextContactAt'
  | 'saleToRegister'
  | 'paymentToComplete'
  | 'ultimoNoShow'
  | 'reuniaoRealizada'
  | 'comoCloser'
>;
export type PipelineDTO = {
  stage: LeadCatalog['stages'][number];
  items: PipelineLead[];
  total: number;
  page: number;
}[];

/** Caixa de avisos da pessoa logada. */
export type NotificationsDTO = {
  unread: number;
  /** Follow-ups atrasados dos leads em que a pessoa é SDR. */
  overdue: number;
  items: {
    id: string;
    at: string;
    read: boolean;
    kind: string;
    actorName: string;
    leadId: string;
    leadName: string | null;
  }[];
  /** Reuniões da pessoa como closer nas próximas 2 horas. */
  soon: { id: string; at: string; leadId: string; leadName: string }[];
  /** Mensagens não lidas do chat (soma dos canais da pessoa). */
  chatUnread: number;
  /**
   * Reuniões das próximas 2 h em que a pessoa é dona do lead. A etapa vigente (1 h, 15 min,
   * 1 min) é calculada no navegador, pelo relógio, como os atrasados do Hoje.
   */
  reminders: {
    id: string;
    at: string;
    leadId: string;
    leadName: string;
    confirmed: import('./reminders.js').ReminderStepConfirm[];
  }[];
};

/** Filtro salvo da lista de leads (só critérios). */
export type SavedViewDTO = { id: string; name: string; filters: Record<string, string> };
