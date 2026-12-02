import { Body, Controller, Get, HttpCode, Post, Put, Res } from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import { LEAD_SOURCES, stageKeySchema, TIERS } from '@npac/shared';
import { MES_RE } from '@npac/shared/dashboard-mes';
import { z } from 'zod';
import { Can } from '../auth/can.decorator.js';
import { CurrentUser, type SessionUser } from '../auth/current-user.decorator.js';
import { csvHeaders } from '../common/csv.js';
import { validate } from '../common/validate.js';
import { PainelService } from './painel.service.js';
import { ReportsService } from './reports.service.js';
import { SdrReportService, XLSX } from './sdr-report.service.js';
const query = z
  .object({
    period: z.enum(['TODAY', 'MONTH', 'RANGE']).default('MONTH'),
    from: z.iso.date().optional(),
    to: z.iso.date().optional(),
    /** Mês já fechado do Dashboard (NPAC-88), só com `period: 'MONTH'`. */
    month: z.string().regex(MES_RE).optional(),
    sdrId: z.string().optional(),
    closerId: z.string().optional(),
    source: z.enum(LEAD_SOURCES).optional(),
    tier: z.enum(TIERS).optional(),
    stage: stageKeySchema.optional(),
    productId: z.uuid().optional(),
    page: z.coerce.number().int().min(1).max(1000000).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(20),
  })
  .strict();
/** CSV também exporta tudo (sem data); a busca da tela continua limitada a 1 ano. */
const csvQuery = query.extend({
  period: z.enum(['TODAY', 'MONTH', 'RANGE', 'ALL']).default('MONTH'),
});
/** Painel comercial (NPAC-97): só o mês; sem ele, o atual. */
const painelQuery = z.object({ month: z.string().regex(MES_RE).optional() }).strict();
/** Meta de ganhos do mês (Parte 4): `version` 0 quando o mês ainda não tem meta. */
const metaBody = z
  .object({
    month: z.string().regex(MES_RE),
    ganhos: z.number().int().min(1).max(9999),
    version: z.number().int().min(0),
  })
  .strict();
@Controller('reports')
@Can('report:view')
export class ReportsController {
  constructor(
    private readonly reports: ReportsService,
    private readonly sdrReport: SdrReportService,
    private readonly painelService: PainelService,
  ) {}
  @Get('activity') @Can('audit:view') activity(@CurrentUser() u: SessionUser) {
    return this.reports.activity(u);
  }
  /** Primeiro mês com dado que a pessoa enxerga: a lista de meses do Dashboard (NPAC-88, 1A). */
  @Get('months') months(@CurrentUser() u: SessionUser) {
    return this.reports.firstMonth(u);
  }
  /** Painel comercial (NPAC-97): contas da planilha do gestor, só para a liderança. */
  @Post('painel') @HttpCode(200) @Can('report:all') painel(
    @CurrentUser() u: SessionUser,
    @Body() b: unknown,
  ) {
    return this.painelService.painel(u, validate(painelQuery, b).month);
  }
  /** Meta de ganhos da equipe (NPAC-97, 2A): Head e Diretoria digitam na própria tela do painel. */
  @Put('painel/meta') @Can('report:all') painelMeta(
    @CurrentUser() u: SessionUser,
    @Body() b: unknown,
  ) {
    return this.painelService.meta(u, validate(metaBody, b));
  }
  @Post('search') @HttpCode(200) search(@CurrentUser() u: SessionUser, @Body() b: unknown) {
    return this.reports.search(u, validate(query, b));
  }
  @Post('summary') @HttpCode(200) @Can('export:whatsapp') summary(
    @CurrentUser() u: SessionUser,
    @Body() b: unknown,
  ) {
    return this.reports.summary(u, validate(query, b));
  }
  /** Relatório do período (números, sem contato): mesma permissão do resumo copiado. */
  @Post('export')
  @HttpCode(200)
  @Can('export:whatsapp')
  async exportReport(
    @CurrentUser() u: SessionUser,
    @Body() b: unknown,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const body = await this.reports.exportReport(u, validate(query, b));
    csvHeaders(reply, 'npac-relatorio-periodo.csv');
    return body;
  }
  /** Relatório do SDR em Excel (NPAC-95): o SDR escolhido, a equipe toda (liderança) ou o próprio (SDR). */
  @Post('sdr-xlsx')
  @HttpCode(200)
  @Can('export:whatsapp')
  async sdrXlsx(
    @CurrentUser() u: SessionUser,
    @Body() b: unknown,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const { buffer, filename } = await this.sdrReport.xlsx(u, validate(query, b));
    reply.header('Content-Type', XLSX);
    reply.header('Content-Disposition', `attachment; filename="${filename}"`);
    return buffer;
  }
  @Post('csv')
  @HttpCode(200)
  @Can('export:csv')
  async csv(
    @CurrentUser() u: SessionUser,
    @Body() b: unknown,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const body = await this.reports.csv(u, validate(csvQuery, b));
    csvHeaders(reply, 'npac-relatorio.csv');
    return body;
  }
}
