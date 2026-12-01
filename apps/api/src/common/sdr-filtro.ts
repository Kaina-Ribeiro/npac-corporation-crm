import { ForbiddenException } from '@nestjs/common';
import { papelNoLead, soSdr, type AuthUser } from '@npac/shared';

/**
 * Filtro de SDR (NPAC-66, Igor 23/11/2026): o SDR vê só os próprios números, qualquer que seja o
 * `sdrId` pedido (um cookie antigo com outro SDR também cai aqui). Liderança e closer escolhem.
 * A RLS já limita o SDR aos leads dele; isto fecha também as vendas e marcações por `sdr_id`.
 * Quem é SDR e Closer (NPAC-90) escolhe, como o closer.
 */
export const sdrDoFiltro = (
  u: Pick<AuthUser, 'id' | 'role' | 'canClose'>,
  pedido: string | undefined,
) => (soSdr(u) ? u.id : pedido);

/**
 * Ações de SDR num lead (ação rápida, marcar venda, concluir tarefa com o próximo passo, agendar):
 * quem é SDR e Closer (NPAC-90) faz só nos leads de que é o dono; nos dos outros SDRs ele é o
 * closer. Para quem é só SDR nada muda (só vê os próprios leads); o só Closer já para no `@Can`.
 */
export function exigirSdrDoLead(
  u: Pick<AuthUser, 'id' | 'role' | 'canProspect'>,
  lead: { sdrId: string },
) {
  if (papelNoLead(u, lead) === 'CLOSER')
    throw new ForbiddenException('Neste lead você é o closer: quem cuida dele é o SDR.');
}
