import type { Role } from './enums.js';

export const ACTIONS = [
  'lead:create',
  'lead:update',
  'lead:move',
  'lead:reassign',
  'lead:delete',
  // Planilha de leads (NPAC-80): liderança vê todos; o SDR, só os dele (RLS), sem R$.
  'lead:export',
  'meeting:schedule',
  'meeting:reschedule',
  'meeting:outcome',
  'sale:register',
  'sale:reverse',
  'note:write',
  'task:write',
  'report:view',
  'report:all',
  'export:csv',
  'export:whatsapp',
  'chat:use',
  'playbook:edit',
  'admin:manage',
  'audit:view',
  // Módulo Acompanhamento (mentorados): só Diretoria e a equipe de acompanhamento.
  'mentoria:view',
  'mentoria:edit',
  'mentoria:export',
] as const;
export type Action = (typeof ACTIONS)[number];

export type AuthUser = { id: string; role: Role; canProspect: boolean; canClose: boolean };

/** Papel -> ações permitidas. Escopo por linha (qual lead) é decidido via RLS, não aqui. */
const MATRIX: Record<Role, ReadonlySet<Action>> = {
  DIRETOR: new Set<Action>(ACTIONS),
  // O Head não vê dados de mentorados (saúde, fé, dinheiro): só a Diretoria e o Acompanhamento.
  HEAD: new Set<Action>(ACTIONS.filter((a) => !a.startsWith('mentoria:'))),
  SDR: new Set<Action>([
    'lead:create',
    'lead:update',
    'lead:move',
    'meeting:schedule',
    'meeting:reschedule',
    'meeting:outcome',
    // Sem 'sale:register': vendas e pagamentos são do closer e da liderança (pedido do cliente,
    // 04/11/2026). O SDR só marca o resultado da reunião.
    'note:write',
    'task:write',
    'report:view',
    'lead:export',
    'export:whatsapp',
    'chat:use',
  ]),
  CLOSER: new Set<Action>([
    'lead:move',
    'meeting:reschedule',
    'meeting:outcome',
    'sale:register',
    'note:write',
    'task:write',
    'report:view',
    'export:whatsapp',
    'chat:use',
  ]),
  ACOMPANHAMENTO: new Set<Action>(['mentoria:view', 'mentoria:edit', 'mentoria:export']),
};

type Funcoes = Pick<AuthUser, 'role'> & Partial<Pick<AuthUser, 'canProspect' | 'canClose'>>;

/**
 * Ações do cargo, somadas às da outra função quando a pessoa a tem (NPAC-90): Closer com "Atua como
 * SDR" ganha as do SDR; SDR com "Atua como Closer", as do Closer.
 */
export function can(user: Funcoes, action: Action): boolean {
  if (MATRIX[user.role].has(action)) return true;
  if (user.role === 'CLOSER' && user.canProspect) return MATRIX.SDR.has(action);
  if (user.role === 'SDR' && user.canClose) return MATRIX.CLOSER.has(action);
  return false;
}

/** Só SDR (sem "Atua como Closer"): para ele valem as restrições do SDR (sem R$ de venda, filtro fixo). */
export const soSdr = (u: Pick<AuthUser, 'role' | 'canClose'>) => u.role === 'SDR' && !u.canClose;

/** Só Closer (sem "Atua como SDR"): não cadastra lead nem agenda reunião. */
export const soCloser = (u: Pick<AuthUser, 'role' | 'canProspect'>) =>
  u.role === 'CLOSER' && !u.canProspect;

/** SDR que também fecha ou Closer que também prospecta (NPAC-90). */
export const sdrECloser = (u: Pick<AuthUser, 'role' | 'canProspect' | 'canClose'>) =>
  (u.role === 'SDR' || u.role === 'CLOSER') && u.canProspect && u.canClose;

export type PapelNoLead = 'LIDER' | 'SDR' | 'CLOSER';

/**
 * Papel de quem não é liderança num lead (NPAC-90): o dono (`sdr_id`) com "Atua como SDR" age como
 * o SDR dele; nos outros leads que vê, como closer. Para quem é só SDR ou só Closer dá o de sempre
 * (o SDR só vê os dele; o Closer não prospecta). No banco: `app_atua_sdr()` e `OLD.sdr_id`.
 */
export function papelNoLead(
  u: Pick<AuthUser, 'id' | 'role' | 'canProspect'>,
  lead: { sdrId: string },
): PapelNoLead {
  if (u.role === 'DIRETOR' || u.role === 'HEAD') return 'LIDER';
  return u.canProspect && lead.sdrId === u.id ? 'SDR' : 'CLOSER';
}
