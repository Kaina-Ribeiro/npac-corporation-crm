import { Inject, Injectable } from '@nestjs/common';
import { withUser, type Db } from '@npac/db';
import type { AuthUser } from '@npac/shared';
import type { MetaDoMes, PainelDTO } from '@npac/shared/painel';
import { AuditService } from '../audit/audit.service.js';
import { DB } from '../common/db/db.module.js';
import { gravarMeta, mesDoPainel, painelDados } from './painel.js';

/** Painel comercial da liderança (NPAC-97): as contas do mês, lidas como a pessoa (RLS). */
@Injectable()
export class PainelService {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly audit: AuditService,
  ) {}

  async painel(u: AuthUser, month?: string): Promise<PainelDTO> {
    const agora = new Date();
    const mes = mesDoPainel(month, agora);
    const dados = await withUser(this.db, u.id, (tx) => painelDados(tx, mes, agora));
    await this.audit.record({ actorId: u.id, action: 'report.painel', entityType: 'report' });
    return dados;
  }

  /** Meta de ganhos do mês (Parte 4), com a auditoria na mesma transação: só o mês, nunca o número. */
  meta(u: AuthUser, input: { month: string; ganhos: number; version: number }): Promise<MetaDoMes> {
    const mes = mesDoPainel(input.month, new Date());
    return withUser(this.db, u.id, async (tx) => {
      const meta = await gravarMeta(tx, u.id, {
        mes,
        ganhos: input.ganhos,
        version: input.version,
      });
      await this.audit.record(
        { actorId: u.id, action: 'report.meta.set', entityType: 'report', data: { mes } },
        tx,
      );
      return meta;
    });
  }
}
