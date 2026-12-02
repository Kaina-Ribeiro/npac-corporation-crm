import { Inject, Injectable } from '@nestjs/common';
import { withUser, type Db } from '@npac/db';
import type { AuthUser } from '@npac/shared';
import type { PainelDTO } from '@npac/shared/painel';
import { AuditService } from '../audit/audit.service.js';
import { DB } from '../common/db/db.module.js';
import { mesDoPainel, painelDados } from './painel.js';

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
}
