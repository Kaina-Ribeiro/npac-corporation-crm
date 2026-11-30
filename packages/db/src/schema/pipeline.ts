import { STAGE_KEYS } from '@npac/shared';
import { sql } from 'drizzle-orm';
import { boolean, check, integer, pgTable, text, uniqueIndex, uuid } from 'drizzle-orm/pg-core';

const systemKeys = sql.raw(STAGE_KEYS.map((k) => `'${k}'`).join(','));

/**
 * Colunas do pipeline. A liderança cria, renomeia, reordena e exclui (pedido de 04/11/2026);
 * as de sistema (chaves de `STAGE_KEYS`, com regra de negócio) não são excluídas.
 */
export const pipelineStages = pgTable(
  'pipeline_stages',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    key: text('key').notNull().unique(),
    label: text('label').notNull(),
    position: integer('position').notNull(),
    system: boolean('system')
      .notNull()
      .generatedAlwaysAs(sql`key in (${systemKeys})`),
    /**
     * NPAC-87 (Igor, 30/11/2026): "Ligar para a pessoa" do Concluir tarefa leva para esta etapa (a
     * "Ligações" da Head). Uma só; só em etapa da liderança.
     */
    callTarget: boolean('call_target').notNull().default(false),
    /** NPAC-87 ("12A"): aceita lead em "Descobrindo renda" (gatilho da 0096). Só em etapa da liderança. */
    unknownIncome: boolean('unknown_income').notNull().default(false),
  },
  (t) => [
    check(
      'pipeline_stages_opcoes_lideranca',
      sql`not ${t.system} or (not ${t.callTarget} and not ${t.unknownIncome})`,
    ),
    uniqueIndex('pipeline_stages_call_target')
      .on(t.callTarget)
      .where(sql`${t.callTarget}`),
  ],
);
