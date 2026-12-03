import { sql } from 'drizzle-orm';
import {
  bigint,
  bigserial,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  type AnyPgColumn,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { user } from './auth.js';
import { leads } from './leads.js';

/** Canal Geral (único) ou DM 1-para-1 identificada pelo par ordenado de usuários. */
export const chatChannels = pgTable(
  'chat_channels',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    kind: text('kind').notNull(),
    dmKey: text('dm_key').unique(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    /** Sobe 1 a cada edição, exclusão ou reação na conversa (NPAC-102); mensagem nova não mexe. */
    rev: bigint('rev', { mode: 'number' }).notNull().default(0),
  },
  (t) => [
    check(
      'chat_channel_kind',
      sql`${t.kind} in ('GENERAL','DM') and (${t.kind} = 'DM') = (${t.dmKey} is not null)`,
    ),
    uniqueIndex('chat_one_general')
      .on(t.kind)
      .where(sql`${t.kind} = 'GENERAL'`),
  ],
);

export const chatMembers = pgTable(
  'chat_members',
  {
    channelId: uuid('channel_id')
      .notNull()
      .references(() => chatChannels.id),
    userId: text('user_id')
      .notNull()
      .references(() => user.id),
  },
  (t) => [
    primaryKey({ columns: [t.channelId, t.userId] }),
    index('chat_members_user_idx').on(t.userId),
  ],
);

/**
 * A menção guarda só o ID do lead. A mensagem só muda por `chat_editar`, `chat_apagar` e `chat_reagir`
 * (NPAC-102): a apagada fica como linha vazia, sem texto, menção, arquivo, reação nem resposta (o gatilho
 * `chat_anexo_fora` manda o arquivo para a fila de exclusão de mídia).
 */
export const chatMessages = pgTable(
  'chat_messages',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    channelId: uuid('channel_id')
      .notNull()
      .references(() => chatChannels.id),
    authorId: text('author_id')
      .notNull()
      .references(() => user.id),
    body: text('body').notNull(),
    leadId: uuid('lead_id').references(() => leads.id),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    editedAt: timestamp('edited_at', { withTimezone: true }),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    /** Número da última mudança desta mensagem em `chat_channels.rev`; 0 = nunca mudou. */
    rev: bigint('rev', { mode: 'number' }).notNull().default(0),
    /** Número do envio dado pela tela: "Tentar de novo" nunca duplica a mensagem (NPAC-102, Parte 2). */
    requestKey: uuid('request_key'),
    /** O arquivo da mensagem (um por mensagem); tudo nulo = só texto. O binário fica no volume. */
    anexoTipo: text('anexo_tipo'),
    anexoMime: text('anexo_mime'),
    anexoBytes: integer('anexo_bytes'),
    /** Só para baixar: nunca em URL, log ou auditoria. */
    anexoNome: text('anexo_nome'),
    anexoLargura: integer('anexo_largura'),
    anexoAltura: integer('anexo_altura'),
    anexoChave: uuid('anexo_chave'),
    /** Miniatura da foto; nula = a conversa mostra a foto inteira. */
    anexoChaveMini: uuid('anexo_chave_mini'),
    /**
     * A mensagem respondida (NPAC-102, Parte 3): da mesma conversa e não apagada no envio (gatilho
     * `chat_resposta`). A citação é lida na hora, nunca copiada.
     */
    replyToId: bigint('reply_to_id', { mode: 'number' }).references(
      (): AnyPgColumn => chatMessages.id,
      { onDelete: 'set null' },
    ),
    /** Quem reagiu com o quê (`{ "<id da pessoa>": "👍" }`): uma por pessoa. Só `chat_reagir` escreve. */
    reacoes: jsonb('reacoes').$type<Record<string, string>>().notNull().default({}),
  },
  (t) => [
    check(
      'chat_body_length',
      sql`case when ${t.deletedAt} is null then char_length(${t.body}) <= 2000 and (${t.body} <> '' or ${t.anexoTipo} is not null) else ${t.body} = '' and ${t.leadId} is null end`,
    ),
    check(
      'chat_anexo_ok',
      sql`case when ${t.anexoTipo} is null
        then num_nonnulls(${t.anexoMime}, ${t.anexoBytes}, ${t.anexoNome}, ${t.anexoLargura}, ${t.anexoAltura}, ${t.anexoChave}, ${t.anexoChaveMini}) = 0
        else (${t.deletedAt} is null and ${t.anexoChave} is not null
          and ${t.anexoBytes} between 1 and 20971520 and char_length(${t.anexoNome}) between 1 and 200
          and case ${t.anexoTipo}
            when 'FOTO' then ${t.anexoMime} in ('image/jpeg','image/png','image/webp')
              and ${t.anexoLargura} between 1 and 20000 and ${t.anexoAltura} between 1 and 20000
            when 'PDF' then ${t.anexoMime} = 'application/pdf'
              and num_nonnulls(${t.anexoLargura}, ${t.anexoAltura}, ${t.anexoChaveMini}) = 0
            else false end) is true end`,
    ),
    // As seis reações de CHAT_REACOES (`@npac/shared/chat`): mudou uma lista, mude a outra.
    check(
      'chat_reacoes_ok',
      sql`jsonb_typeof(${t.reacoes}) = 'object' and (${t.deletedAt} is null or ${t.reacoes} = '{}')
        and not jsonb_path_exists(${t.reacoes}, '$.* ? (@.type() != "string" || !(@ == "👍" || @ == "❤️" || @ == "😂" || @ == "🔥" || @ == "👏" || @ == "🎉"))')`,
    ),
    uniqueIndex('chat_messages_request_key')
      .on(t.authorId, t.requestKey)
      .where(sql`${t.requestKey} is not null`),
    index('chat_messages_anexo_idx')
      .on(t.authorId, t.createdAt)
      .where(sql`${t.anexoTipo} is not null`),
    index('chat_messages_reply_idx')
      .on(t.replyToId)
      .where(sql`${t.replyToId} is not null`),
    index('chat_messages_channel_idx').on(t.channelId, t.id),
    index('chat_messages_rev_idx')
      .on(t.channelId, t.rev)
      .where(sql`${t.rev} > 0`),
  ],
);

export const chatReads = pgTable(
  'chat_reads',
  {
    channelId: uuid('channel_id')
      .notNull()
      .references(() => chatChannels.id),
    userId: text('user_id')
      .notNull()
      .references(() => user.id),
    lastReadId: bigint('last_read_id', { mode: 'number' }).notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.channelId, t.userId] })],
);

export const playbookScripts = pgTable(
  'playbook_scripts',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    topic: text('topic').notNull(),
    title: text('title').notNull(),
    body: text('body').notNull(),
    position: integer('position').notNull().default(0),
    version: integer('version').notNull().default(1),
    updatedBy: text('updated_by').references(() => user.id),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique('playbook_topic_title').on(t.topic, t.title),
    check(
      'playbook_lengths',
      sql`char_length(${t.title}) between 1 and 200 and char_length(${t.body}) between 1 and 10000`,
    ),
  ],
);
