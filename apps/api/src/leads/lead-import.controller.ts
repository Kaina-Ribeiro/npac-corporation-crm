import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  Post,
  Req,
  Res,
} from '@nestjs/common';
import { LEAD_SOURCE_OPTIONS, SOURCE_OTHER_MAX } from '@npac/shared';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { Can } from '../auth/can.decorator.js';
import { CurrentUser, type SessionUser } from '../auth/current-user.decorator.js';
import { modeloXlsx, planilhaParaTexto } from './lead-import-planilha.js';
import { LeadImportService } from './lead-import.service.js';

const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

const textoSchema = z.object({ texto: z.string() }).strict();
// .xlsx em base64 (a rota aceita até 6 MB de corpo).
const planilhaSchema = z.object({ arquivo: z.base64().max(6 * 1024 * 1024) }).strict();
const importarSchema = z
  .object({
    texto: z.string(),
    sdrId: z.string().min(1).optional(),
    source: z.enum(LEAD_SOURCE_OPTIONS),
    sourceOther: z.string().trim().max(SOURCE_OTHER_MAX).optional(),
  })
  .strict();

function parse<T extends z.ZodType>(schema: T, body: unknown): z.output<T> {
  const r = schema.safeParse(body);
  if (!r.success) throw new BadRequestException('Dados inválidos');
  return r.data;
}

/**
 * Importar leads em lote (NPAC-94). `lead:create`: a liderança e quem atua como SDR (o closer não cadastra). A
 * liderança escolhe o SDR da lista; o SDR importa para si (Igor, "1C").
 */
@Controller('leads/import')
export class LeadImportController {
  constructor(private readonly imports: LeadImportService) {}

  @Post('preview')
  @HttpCode(200)
  @Can('lead:create')
  preview(@CurrentUser() u: SessionUser, @Body() body: unknown) {
    return this.imports.preview(u, parse(textoSchema, body).texto);
  }

  @Post()
  @Can('lead:create')
  importar(@CurrentUser() u: SessionUser, @Body() body: unknown, @Req() req: FastifyRequest) {
    return this.imports.importar(u, parse(importarSchema, body), {
      ip: req.ip,
      userAgent: req.headers['user-agent'],
    });
  }

  /** .xlsx → texto que a prévia e a importação leem (2A). */
  @Post('planilha')
  @HttpCode(200)
  @Can('lead:create')
  async planilha(@Body() body: unknown) {
    const { arquivo } = parse(planilhaSchema, body);
    return { texto: await planilhaParaTexto(Buffer.from(arquivo, 'base64')) };
  }

  /** "Baixar planilha de exemplo": aba "Leads" para preencher e aba "Exemplo" preenchida. */
  @Get('modelo')
  @Can('lead:create')
  async modelo(@Res({ passthrough: true }) reply: FastifyReply) {
    reply.header('Content-Type', XLSX);
    reply.header('Content-Disposition', 'attachment; filename="exemplo-importar-leads.xlsx"');
    return modeloXlsx();
  }
}
