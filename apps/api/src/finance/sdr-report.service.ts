import { ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { withUser, type Db } from '@npac/db';
import { isLeader, type AuthUser } from '@npac/shared';
import { sql } from 'drizzle-orm';
import { AuditService } from '../audit/audit.service.js';
import { DB } from '../common/db/db.module.js';
import { window as janela, type ReportQuery } from './reports.service.js';
import { sdrData, sdrsDaEquipe, type SdrData } from './sdr-report.js';
import { planilhaDaEquipe, planilhaDoSdr } from './sdr-report-xlsx.js';

export const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

const slug = (t: string) =>
  t
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '') || 'sdr';

/**
 * Relatório do SDR em Excel (NPAC-95). Liderança: o SDR escolhido, ou a equipe toda sem SDR (5B). Quem atua como SDR
 * (também o SDR e Closer, NPAC-90): sempre o próprio. Só Closer: 403. R$ de venda só para a liderança.
 */
@Injectable()
export class SdrReportService {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly audit: AuditService,
  ) {}

  async xlsx(u: AuthUser & { name: string }, q: ReportQuery) {
    const lider = isLeader(u.role);
    if (!lider && !u.canProspect)
      throw new ForbiddenException('O relatório do SDR é para quem atua como SDR.');
    const sdrId = lider ? q.sdrId : u.id;
    const w = janela({ ...q, sdrId });
    const dados: SdrData[] = await withUser(
      this.db,
      u.id,
      async (tx) => {
        if (sdrId) {
          const [sdr] = await tx.execute<{ id: string; name: string }>(
            sql`select id,name from "user" where id=${sdrId}`,
          );
          if (!sdr) throw new NotFoundException('SDR não encontrado');
          return [await sdrData(tx, q, sdr, w, lider)];
        }
        const out: SdrData[] = [];
        for (const sdr of await sdrsDaEquipe(tx, w)) out.push(await sdrData(tx, q, sdr, w, lider));
        return out;
      },
      { isolationLevel: 'repeatable read' },
    );
    await this.audit.record({
      actorId: u.id,
      action: 'report.export.sdr',
      entityType: 'report',
      data: { sdrs: dados.length, equipe: !sdrId },
    });
    const meta = { inicio: w.start, fim: w.end, geradoEm: new Date(), geradoPor: u.name };
    const dia = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(w.start);
    if (sdrId) {
      const d = dados[0]!;
      return {
        buffer: await planilhaDoSdr(d, meta),
        filename: `relatorio-sdr-${slug(d.sdr.name)}-${dia}.xlsx`,
      };
    }
    return {
      buffer: await planilhaDaEquipe(dados, meta),
      filename: `relatorio-equipe-${dia}.xlsx`,
    };
  }
}
