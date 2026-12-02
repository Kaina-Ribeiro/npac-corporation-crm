import {
  BadRequestException,
  Body,
  Delete,
  Controller,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  Patch,
  Post,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import {
  leadCreateSchema,
  leadUpdateSchema,
  LEAD_SOURCES,
  stageKeySchema,
  TIERS,
  type LeadDTO,
  type Page,
} from '@npac/shared';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { csvHeaders } from '../common/csv.js';
import { z } from 'zod';
import { Can } from '../auth/can.decorator.js';
import { CurrentUser, type SessionUser } from '../auth/current-user.decorator.js';
import { LeadsService, type RequestMeta } from './leads.service.js';
import { LeadMutationsService } from './lead-mutations.service.js';
import { SALE_METHOD_KEYS } from './sale-mark.js';

const MAX_PAGE_SIZE = 100;

const listQuerySchema = z.object({
  search: z.string().max(254).optional(),
  stage: stageKeySchema.optional(),
  tier: z.enum(TIERS).optional(),
  sdrId: z.string().optional(),
  closerId: z.string().optional(),
  source: z.enum(LEAD_SOURCES).optional(),
  period: z.enum(['TODAY', 'TOMORROW', 'WEEK', 'OVERDUE', 'NO_DATE', 'RANGE']).optional(),
  from: z.iso.date().optional(),
  to: z.iso.date().optional(),
  sort: z.enum(['createdAt', 'name', 'nextContactAt', 'meetingAt']).optional(),
  direction: z.enum(['asc', 'desc']).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce
    .number()
    .int()
    .min(1)
    .default(20)
    .transform((n) => Math.min(n, MAX_PAGE_SIZE)),
});

// A tela manda a ordenação junto com os filtros; o CSV sai por data de criação.
const exportQuerySchema = listQuerySchema
  .omit({ page: true, pageSize: true })
  .extend({
    createdFrom: z.iso.date().optional(),
    createdTo: z.iso.date().optional(),
    // "Só os marcados" (NPAC-80): a RLS decide quais desses a pessoa vê.
    ids: z.array(z.uuid()).min(1).max(1000).optional(),
  })
  .strict();

const quickActionSchema = z
  .object({
    version: z.number().int().positive(),
    action: z.enum(['CALLED', 'RESCHEDULED', 'NEXT_ACTION']),
    at: z.iso
      .datetime({ offset: true })
      .transform((v) => new Date(v))
      .optional(),
    title: z.string().max(200).optional(),
  })
  .strict();

const saleMarkSchema = z
  .object({
    version: z.number().int().positive(),
    productId: z.uuid(),
    // Forma de pagamento (NPAC-96, "1C"): no boleto, a venda não dá a renda extra do SDR.
    method: z.enum(SALE_METHOD_KEYS, { error: 'Escolha a forma de pagamento' }),
    // Venda direta (NPAC-65): sem reunião, o SDR escolhe o closer que põe o valor.
    directSale: z
      .object({ closerId: z.string().min(1) })
      .strict()
      .optional(),
  })
  .strict();

const uuid = z.uuid();

function parse<T extends z.ZodType>(schema: T, input: unknown): z.output<T> {
  const r = schema.safeParse(input);
  if (!r.success) {
    throw new BadRequestException({ message: 'Dados inválidos', issues: z.flattenError(r.error) });
  }
  return r.data;
}

const meta = (req: FastifyRequest): RequestMeta => ({
  ip: req.ip,
  userAgent: req.headers['user-agent'],
});

@Controller('leads')
export class LeadsController {
  constructor(
    private readonly leads: LeadsService,
    private readonly mutations: LeadMutationsService,
  ) {}

  @Patch(':id')
  @Can('lead:move')
  update(
    @CurrentUser() u: SessionUser,
    @Param('id') id: string,
    @Body() body: unknown,
    @Req() req: FastifyRequest,
  ) {
    if (!uuid.safeParse(id).success) throw new NotFoundException();
    return this.mutations.update(u, id, parse(leadUpdateSchema, body), meta(req));
  }

  @Post(':id/quick-action')
  @Can('lead:update')
  quickAction(
    @CurrentUser() u: SessionUser,
    @Param('id') id: string,
    @Body() body: unknown,
    @Req() req: FastifyRequest,
  ) {
    if (!uuid.safeParse(id).success) throw new NotFoundException();
    return this.mutations.quickAction(u, id, parse(quickActionSchema, body), meta(req));
  }

  /** Marcar venda (NPAC-48): SDR do lead e liderança, só o produto (closer não: ele registra). */
  @Post(':id/sale-mark')
  @Can('lead:update')
  markSale(
    @CurrentUser() u: SessionUser,
    @Param('id') id: string,
    @Body() body: unknown,
    @Req() req: FastifyRequest,
  ) {
    if (!uuid.safeParse(id).success) throw new NotFoundException();
    return this.mutations.markSale(u, id, parse(saleMarkSchema, body), meta(req));
  }

  @Delete(':id')
  @Can('lead:delete')
  remove(
    @CurrentUser() u: SessionUser,
    @Param('id') id: string,
    @Body() body: unknown,
    @Req() req: FastifyRequest,
  ) {
    if (!uuid.safeParse(id).success) throw new NotFoundException();
    return this.mutations.remove(
      u,
      id,
      parse(z.object({ version: z.number().int().positive() }).strict(), body).version,
      meta(req),
    );
  }

  @Post()
  @HttpCode(201)
  @Can('lead:create')
  create(
    @CurrentUser() u: SessionUser,
    @Body() body: unknown,
    @Req() req: FastifyRequest,
  ): Promise<{ id: string }> {
    return this.leads.create(u, parse(leadCreateSchema, body), meta(req));
  }

  @Get('catalog')
  catalog(@CurrentUser() u: SessionUser) {
    return this.leads.catalog(u);
  }

  @Get('pipeline')
  pipeline(@CurrentUser() u: SessionUser, @Req() req: FastifyRequest) {
    return this.leads.pipeline(u, { page: 1, pageSize: 30 }, meta(req));
  }

  @Post('pipeline/search')
  @HttpCode(200)
  pipelineSearch(@CurrentUser() u: SessionUser, @Body() body: unknown, @Req() req: FastifyRequest) {
    return this.leads.pipeline(u, parse(listQuerySchema, body), meta(req));
  }

  @Get()
  list(
    @CurrentUser() u: SessionUser,
    @Query() query: unknown,
    @Req() req: FastifyRequest,
  ): Promise<Page<LeadDTO>> {
    // Pesquisa pessoal só por POST: não fica em histórico, URL ou logs de proxy.
    return this.leads.list(
      u,
      parse(listQuerySchema.omit({ search: true }).strict(), query),
      meta(req),
    );
  }

  @Post('search')
  @HttpCode(200)
  search(
    @CurrentUser() u: SessionUser,
    @Body() body: unknown,
    @Req() req: FastifyRequest,
  ): Promise<Page<LeadDTO>> {
    return this.leads.list(u, parse(listQuerySchema, body), meta(req));
  }

  @Post('csv')
  @HttpCode(200)
  @Can('lead:export')
  async csv(
    @CurrentUser() u: SessionUser,
    @Body() body: unknown,
    @Req() req: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<string> {
    const csv = await this.leads.csv(u, parse(exportQuerySchema, body), meta(req));
    csvHeaders(reply, 'npac-leads.csv');
    return csv;
  }

  @Get(':id')
  get(
    @CurrentUser() u: SessionUser,
    @Param('id') id: string,
    @Req() req: FastifyRequest,
  ): Promise<LeadDTO> {
    if (!uuid.safeParse(id).success) throw new NotFoundException();
    return this.leads.get(u, id, meta(req));
  }
}
