import { index, integer, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { user } from './auth.js';
import { meetingOriginEnum, meetingOutcomeEnum } from './enums.js';
import { leads } from './leads.js';

export const meetings = pgTable(
  'meetings',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    leadId: uuid('lead_id')
      .notNull()
      .references(() => leads.id),
    closerId: text('closer_id')
      .notNull()
      .references(() => user.id),
    /**
     * SDR da reunião (NPAC-99): o dono do lead quando ela aconteceu. Só o banco grava (gatilhos
     * `meetings_sdr` e `leads_meetings_sdr`, 0105); o valor enviado pela API é ignorado.
     */
    sdrId: text('sdr_id')
      .notNull()
      .$defaultFn(() => '')
      .references(() => user.id),
    scheduledAt: timestamp('scheduled_at', { withTimezone: true }).notNull(),
    origin: meetingOriginEnum('origin').notNull(),
    outcome: meetingOutcomeEnum('outcome'),
    outcomeAt: timestamp('outcome_at', { withTimezone: true }),
    version: integer('version').notNull().default(1),
    canceledAt: timestamp('canceled_at', { withTimezone: true }),
    createdBy: text('created_by')
      .notNull()
      .references(() => user.id),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    legacyId: text('legacy_id').unique(),
  },
  (t) => [
    index('meetings_lead_id_idx').on(t.leadId),
    index('meetings_closer_id_idx').on(t.closerId),
  ],
);
