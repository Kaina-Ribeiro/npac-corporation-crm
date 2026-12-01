import { BadRequestException, Body, Controller, HttpCode, Post } from '@nestjs/common';
import { z } from 'zod';
import { Can } from '../auth/can.decorator.js';
import { CurrentUser, type SessionUser } from '../auth/current-user.decorator.js';
import { LeadImportService } from './lead-import.service.js';

const textoSchema = z.object({ texto: z.string() }).strict();

/**
 * Importar leads em lote (NPAC-94). Por ora com `lead:create` (SDR e liderança; o closer não cadastra): quem importa
 * espera a resposta do Igor (pergunta 1, 01/12/2026).
 */
@Controller('leads/import')
export class LeadImportController {
  constructor(private readonly imports: LeadImportService) {}

  @Post('preview')
  @HttpCode(200)
  @Can('lead:create')
  preview(@CurrentUser() u: SessionUser, @Body() body: unknown) {
    const r = textoSchema.safeParse(body);
    if (!r.success) throw new BadRequestException('Dados inválidos');
    return this.imports.preview(u, r.data.texto);
  }
}
