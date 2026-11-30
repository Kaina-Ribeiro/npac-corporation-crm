import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  Injectable,
  NotFoundException,
  Param,
  Patch,
  Post,
} from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import {
  auditLog,
  deals,
  leads,
  pipelineStages,
  products,
  user,
  withUser,
  type Db,
  type Tx,
} from '@npac/db';
import type { AuthUser } from '@npac/shared';
import { and, asc, desc, eq, isNotNull, isNull, max, ne, sql, type SQL } from 'drizzle-orm';
import { z } from 'zod';
import { AuditService } from '../audit/audit.service.js';
import { Can } from '../auth/can.decorator.js';
import { CurrentUser, type SessionUser } from '../auth/current-user.decorator.js';
import { DB } from '../common/db/db.module.js';
import { entityId, validate } from '../common/validate.js';

const cents = z.number().int().positive().max(2_000_000_000);
const productFields = {
  code: z
    .string()
    .trim()
    .regex(/^[A-Z0-9_]{2,40}$/),
  name: z.string().trim().min(1).max(120),
  closerId: z.string().min(1),
  priceCents: cents,
  // Renda extra do SDR por venda do produto (NPAC-48); zero = sem renda extra.
  sdrBonusCents: z.number().int().min(0).max(100_000_000),
  // Mentoria que a venda cria no Acompanhamento (NPAC-56, M1); nulo = "Não".
  mentoria: z.enum(['RDV', '2M', '6M']).nullable(),
  active: z.boolean(),
};
const productCreate = z
  .object(productFields)
  .omit({ active: true })
  .partial({ sdrBonusCents: true, mentoria: true })
  .strict();
const productUpdate = z
  .object(productFields)
  .omit({ code: true })
  .partial()
  .strict()
  .refine((v) => Object.keys(v).length > 0, 'Informe alteração');
const stageCreate = z.object({ label: z.string().trim().min(1).max(60) }).strict();
/** NPAC-87: além do nome, as opções da etapa da liderança ("Ligar para a pessoa", lead sem renda). */
const stageUpdate = z
  .object({
    label: stageCreate.shape.label.optional(),
    callTarget: z.boolean().optional(),
    unknownIncome: z.boolean().optional(),
  })
  .strict()
  .refine((v) => Object.keys(v).length > 0, 'Informe alteração');
const stageOrder = z.object({ ids: z.array(z.uuid()).min(1).max(100) }).strict();
const auditQuery = z
  .object({
    action: z.string().max(80).optional(),
    actorId: z.string().max(80).optional(),
    entityId: z.string().max(80).optional(),
    page: z.number().int().min(1).max(100000).default(1),
  })
  .strict();

/** Catálogo, etapas e leitura da auditoria; escrita sujeita à RLS de HEAD. */
@Injectable()
export class AdminCatalogService {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly audit: AuditService,
  ) {}

  products(u: AuthUser) {
    return withUser(this.db, u.id, (tx) =>
      tx
        .select({
          id: products.id,
          code: products.code,
          name: products.name,
          closerId: products.closerId,
          closerName: user.name,
          priceCents: products.priceCents,
          sdrBonusCents: products.sdrBonusCents,
          mentoria: products.mentoria,
          active: products.active,
        })
        .from(products)
        .innerJoin(user, eq(user.id, products.closerId))
        .orderBy(desc(products.active), asc(products.priceCents)),
    );
  }

  async createProduct(u: AuthUser, input: z.output<typeof productCreate>) {
    const [row] = await withUser(this.db, u.id, async (tx) => {
      await this.assertCloser(tx, input.closerId);
      return tx.insert(products).values(input).returning({ id: products.id });
    }).catch((e: { code?: string; cause?: { code?: string } }) => {
      if ((e.cause?.code ?? e.code) === '23505') throw new ConflictException('Código já usado');
      throw e;
    });
    await this.record(u, 'admin.product.create', 'product', row!.id);
    return row!;
  }

  async updateProduct(u: AuthUser, id: string, input: z.output<typeof productUpdate>) {
    await withUser(this.db, u.id, async (tx) => {
      if (input.closerId) await this.assertCloser(tx, input.closerId);
      const [row] = await tx
        .update(products)
        .set(input)
        .where(eq(products.id, id))
        .returning({ id: products.id });
      if (!row) throw new NotFoundException();
    });
    await this.record(u, 'admin.product.update', 'product', id, Object.keys(input));
    return { id };
  }

  stages(u: AuthUser) {
    return withUser(this.db, u.id, (tx) =>
      tx
        .select({
          id: pipelineStages.id,
          key: pipelineStages.key,
          label: pipelineStages.label,
          position: pipelineStages.position,
          system: pipelineStages.system,
          callTarget: pipelineStages.callTarget,
          unknownIncome: pipelineStages.unknownIncome,
        })
        .from(pipelineStages)
        .orderBy(asc(pipelineStages.position)),
    );
  }

  /** Coluna nova no fim do pipeline; chave `C_` + 8 hex (as de sistema têm nome próprio). */
  async createStage(u: AuthUser, label: string) {
    const key = `C_${randomBytes(4).toString('hex').toUpperCase()}`;
    const row = await withUser(this.db, u.id, async (tx) => {
      const [last] = await tx.select({ n: max(pipelineStages.position) }).from(pipelineStages);
      const [created] = await tx
        .insert(pipelineStages)
        .values({ key, label, position: (last?.n ?? 0) + 1 })
        .returning({ id: pipelineStages.id, key: pipelineStages.key });
      return created!;
    });
    await this.record(u, 'admin.stage.create', 'stage', row.id, ['label']);
    return row;
  }

  /** Nova ordem: a lista precisa ter todas as colunas, uma vez cada. */
  async reorderStages(u: AuthUser, ids: string[]) {
    await withUser(this.db, u.id, async (tx) => {
      const all = await tx.select({ id: pipelineStages.id }).from(pipelineStages).for('update');
      const known = new Set(all.map((s) => s.id));
      if (
        new Set(ids).size !== ids.length ||
        ids.length !== known.size ||
        ids.some((id) => !known.has(id))
      )
        throw new BadRequestException('Ordem incompleta');
      for (const [i, id] of ids.entries())
        await tx
          .update(pipelineStages)
          .set({ position: i + 1 })
          .where(eq(pipelineStages.id, id));
    });
    await this.record(u, 'admin.stage.order', 'stage', undefined, ['position']);
    return { ids };
  }

  /**
   * Exclui coluna criada pela liderança. Recusa as de sistema (regras dependem delas) e as com
   * lead ativo; lead apagado não prende a coluna e vai para a primeira etapa.
   */
  async deleteStage(u: AuthUser, id: string) {
    await withUser(this.db, u.id, async (tx) => {
      const [stage] = await tx
        .select({ system: pipelineStages.system })
        .from(pipelineStages)
        .where(eq(pipelineStages.id, id))
        .for('update');
      if (!stage) throw new NotFoundException();
      if (stage.system)
        throw new ConflictException('Esta coluna é usada pelo sistema e não pode ser excluída');
      const [busy] = await tx
        .select({ id: leads.id })
        .from(leads)
        .where(and(eq(leads.stageId, id), isNull(leads.deletedAt)))
        .limit(1);
      if (busy) throw new ConflictException('Mova os leads desta coluna antes de excluir');
      // A venda guarda a etapa anterior (volta para ela no estorno) e é imutável.
      const [sold] = await tx
        .select({ id: deals.id })
        .from(deals)
        .where(eq(deals.previousStageId, id))
        .limit(1);
      if (sold)
        throw new ConflictException('Esta coluna tem venda registrada e não pode ser excluída');
      const [first] = await tx
        .select({ id: pipelineStages.id })
        .from(pipelineStages)
        .where(eq(pipelineStages.key, 'SONDAGEM'));
      await tx
        .update(leads)
        .set({ stageId: first!.id })
        .where(and(eq(leads.stageId, id), isNotNull(leads.deletedAt)));
      await tx.delete(pipelineStages).where(eq(pipelineStages.id, id));
    });
    await this.record(u, 'admin.stage.delete', 'stage', id);
  }

  /**
   * Nome e opções da etapa. As opções (NPAC-87, Igor 30/11/2026) são só das etapas da liderança: "Ligar para
   * a pessoa" leva para uma etapa só (marcar outra tira da anterior) e "Aceita lead sem renda" não sai com
   * lead sem renda nela (o gatilho só confere ao mover o lead).
   */
  async updateStage(u: AuthUser, id: string, patch: z.output<typeof stageUpdate>) {
    await withUser(this.db, u.id, async (tx) => {
      const [stage] = await tx
        .select({ system: pipelineStages.system, unknownIncome: pipelineStages.unknownIncome })
        .from(pipelineStages)
        .where(eq(pipelineStages.id, id))
        .for('update');
      if (!stage) throw new NotFoundException();
      if (stage.system && (patch.callTarget !== undefined || patch.unknownIncome !== undefined))
        throw new BadRequestException('Esta etapa é do sistema e já tem regra própria.');
      if (patch.unknownIncome === false && stage.unknownIncome) {
        const [semRenda] = await tx
          .select({ id: leads.id })
          .from(leads)
          .where(
            and(
              eq(leads.stageId, id),
              isNull(leads.deletedAt),
              eq(leads.incomeBand, 'DESCOBRINDO'),
            ),
          )
          .limit(1);
        if (semRenda)
          throw new ConflictException(
            'Há leads sem renda nesta etapa. Informe a renda ou mova esses leads antes de desmarcar.',
          );
      }
      if (patch.callTarget)
        await tx
          .update(pipelineStages)
          .set({ callTarget: false })
          .where(and(eq(pipelineStages.callTarget, true), ne(pipelineStages.id, id)));
      await tx.update(pipelineStages).set(patch).where(eq(pipelineStages.id, id));
    });
    await this.record(u, 'admin.stage.update', 'stage', id, Object.keys(patch));
    return { id };
  }

  auditLog(u: AuthUser, q: z.output<typeof auditQuery>) {
    const size = 50;
    return withUser(this.db, u.id, async (tx) => {
      const where: SQL[] = [];
      if (q.action) where.push(eq(auditLog.action, q.action));
      if (q.actorId) where.push(eq(auditLog.actorId, q.actorId));
      if (q.entityId) where.push(eq(auditLog.entityId, q.entityId));
      const filter = where.length ? and(...where) : undefined;
      const items = await tx
        .select({
          id: auditLog.id,
          at: auditLog.at,
          action: auditLog.action,
          entityType: auditLog.entityType,
          entityId: auditLog.entityId,
          actorId: auditLog.actorId,
          actorName: user.name,
          data: auditLog.data,
        })
        .from(auditLog)
        .leftJoin(user, eq(user.id, auditLog.actorId))
        .where(filter)
        .orderBy(desc(auditLog.id))
        .limit(size + 1)
        .offset((q.page - 1) * size);
      const [count] = await tx
        .select({ n: sql<number>`count(*)::int` })
        .from(auditLog)
        .where(filter);
      return {
        items: items.slice(0, size),
        hasMore: items.length > size,
        total: count!.n,
        page: q.page,
      };
    });
  }

  private async assertCloser(tx: Tx, id: string) {
    const [c] = await tx
      .select({ id: user.id })
      .from(user)
      .where(and(eq(user.id, id), eq(user.active, true), eq(user.canClose, true)));
    if (!c) throw new BadRequestException('Closer inválido');
  }

  private record(u: AuthUser, action: string, type: string, id?: string, fields?: string[]) {
    return this.audit.record({
      actorId: u.id,
      action,
      entityType: type,
      entityId: id,
      data: fields ? { fields } : undefined,
    });
  }
}

@Controller('admin')
@Can('admin:manage')
export class AdminCatalogController {
  constructor(private readonly catalog: AdminCatalogService) {}
  @Get('products') products(@CurrentUser() u: SessionUser) {
    return this.catalog.products(u);
  }
  @Post('products') createProduct(@CurrentUser() u: SessionUser, @Body() body: unknown) {
    return this.catalog.createProduct(u, validate(productCreate, body));
  }
  @Patch('products/:id') updateProduct(
    @CurrentUser() u: SessionUser,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return this.catalog.updateProduct(u, entityId(id), validate(productUpdate, body));
  }
  @Get('stages') stages(@CurrentUser() u: SessionUser) {
    return this.catalog.stages(u);
  }
  @Patch('stages/:id') updateStage(
    @CurrentUser() u: SessionUser,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return this.catalog.updateStage(u, entityId(id), validate(stageUpdate, body));
  }
  @Post('stages') createStage(@CurrentUser() u: SessionUser, @Body() body: unknown) {
    return this.catalog.createStage(u, validate(stageCreate, body).label);
  }
  @Post('stages/order') @HttpCode(200) reorderStages(
    @CurrentUser() u: SessionUser,
    @Body() body: unknown,
  ) {
    return this.catalog.reorderStages(u, validate(stageOrder, body).ids);
  }
  @Delete('stages/:id') @HttpCode(204) async deleteStage(
    @CurrentUser() u: SessionUser,
    @Param('id') id: string,
  ) {
    await this.catalog.deleteStage(u, entityId(id));
  }
  @Post('audit/search') @HttpCode(200) @Can('audit:view') audit(
    @CurrentUser() u: SessionUser,
    @Body() body: unknown,
  ) {
    return this.catalog.auditLog(u, validate(auditQuery, body));
  }
}
