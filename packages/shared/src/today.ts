import type { MeetingOutcome } from './enums.js';
import type { ReminderStepConfirm } from './reminders.js';
type TodayTask = {
  id: string;
  leadId: string | null;
  title: string;
  name: string | null;
  dueAt: string | null;
  version: number;
  /** Quem é SDR e Closer (NPAC-90), num lead de outro SDR: age como closer (conclui direto). */
  comoCloser?: true;
};

export type TodayDTO = {
  /** Respostas do Forms ainda não vistas pela pessoa: `id` é o do aviso. */
  formsNew: { id: string; leadId: string; name: string; at: string }[];
  charges: import('./finance.js').ChargeDTO[];
  /**
   * Leads em Venda sem a venda registrada (NPAC-51), para quem registra: o closer da venda vê os
   * dele e a liderança, os de todos. `id` é o do lead; SDR recebe a lista vazia.
   */
  salesToRegister: {
    id: string;
    name: string;
    product: string | null;
    closer: { id: string; name: string } | null;
  }[];
  /** `comoCloser`: quem é SDR e Closer (NPAC-90), num lead de outro SDR: sem a ação rápida. */
  overdue: {
    id: string;
    name: string;
    nextContactAt: string | null;
    version: number;
    comoCloser?: true;
  }[];
  /** Reuniões que já passaram sem resultado, de qualquer data e em qualquer etapa do lead. */
  overdueMeetings: {
    id: string;
    leadId: string;
    name: string;
    scheduledAt: string;
    version: number;
    closer: { id: string; name: string };
    /** NPAC-91: a pessoa é o closer neste lead (marca o No-show sem o próximo passo). */
    comoCloser?: true;
  }[];
  /** Tarefas com prazo vencido; não aparecem em `tasks`. */
  overdueTasks: TodayTask[];
  contacts: {
    id: string;
    name: string;
    nextContactAt: string | null;
    version: number;
    comoCloser?: true;
  }[];
  meetings: {
    id: string;
    leadId: string;
    name: string;
    scheduledAt: string;
    outcome: MeetingOutcome | null;
    version: number;
    closer: { id: string; name: string };
    /** Só para o dono do lead (SDR): etapas já confirmadas no horário atual. */
    reminders: { confirmed: ReminderStepConfirm[] } | null;
    /** NPAC-91: a pessoa é o closer neste lead (marca o No-show sem o próximo passo). */
    comoCloser?: true;
  }[];
  tasks: TodayTask[];
};
