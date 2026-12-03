import {
  BadRequestException,
  ConflictException,
  HttpException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { auditLog, withUser, type Db, type Tx } from '@npac/db';
import type { AuthUser } from '@npac/shared';
import {
  CHAT_REACOES,
  CHAT_SEM_ORIGINAL,
  citacao,
  resumoDaMensagem,
  type ChatKind,
  type ChatReacao,
} from '@npac/shared/chat';
import { sql } from 'drizzle-orm';
import { DB } from '../common/db/db.module.js';
import { PushService } from '../push/push.service.js';

const PAGE = 50;
/** Quanto do texto da original sai do banco para a citação (que mostra 120 letras, sem o link do Drive). */
const CITADO = 600;
/** Mais mudanças do que isto desde o número da tela: ela recomeça da página nova. */
const CHANGES = 200;
/** Arquivos por pessoa por hora. */
const ARQUIVOS_POR_HORA = 60;

export type ChatAnexoDTO = {
  tipo: 'FOTO' | 'PDF';
  /** Para baixar; nunca vai em URL, log ou auditoria. */
  nome: string;
  bytes: number;
  /** Medidas da foto: a conversa guarda o lugar dela antes de a imagem chegar. */
  largura: number | null;
  altura: number | null;
  /** Há miniatura em `/chat/anexos/<id>/mini`. */
  mini: boolean;
};
/** O arquivo a gravar junto da mensagem (já no volume). */
export type NovoAnexo = Omit<ChatAnexoDTO, 'mini'> & {
  mime: string;
  chave: string;
  chaveMini: string | null;
};
/** A original de uma resposta, lida na hora; apagada fica sem texto e sem autor. */
export type ChatReplyDTO = {
  id: number;
  authorId: string | null;
  authorName: string;
  text: string;
  kind: ChatKind | 'DELETED' | null;
};
export type ChatReactionDTO = {
  emoji: ChatReacao;
  count: number;
  /** Quem lê reagiu com esta. */
  mine: boolean;
  /** Os outros que reagiram, em ordem alfabética. */
  names: string[];
};

export type ChatMessageDTO = {
  id: number;
  authorId: string;
  authorName: string;
  body: string;
  createdAt: string;
  /** Última edição (NPAC-102); nulo = nunca editada. */
  editedAt: string | null;
  /** Nome nulo = lead mencionado que o leitor não enxerga. */
  lead: { id: string; name: string | null } | null;
  /** Foto ou PDF (NPAC-102); o link do Drive mora no texto. */
  anexo: ChatAnexoDTO | null;
  /** A mensagem respondida (NPAC-102, Parte 3). */
  reply: ChatReplyDTO | null;
  /** Só as que alguém usou, na ordem de `CHAT_REACOES`. */
  reactions: ChatReactionDTO[];
};

type MessageRow = {
  id: string;
  author_id: string;
  author_name: string;
  body: string;
  created_at: Date;
  edited_at: Date | null;
  lead_id: string | null;
  lead_name: string | null;
  anexo_tipo: 'FOTO' | 'PDF' | null;
  anexo_nome: string;
  anexo_bytes: number;
  anexo_largura: number | null;
  anexo_altura: number | null;
  anexo_mini: boolean;
  reply_id: string | null;
  reply_gone: boolean;
  reply_author_id: string;
  reply_author_name: string;
  reply_body: string;
  reply_tipo: 'FOTO' | 'PDF' | null;
  reply_nome: string;
  reacoes: { emoji: string; id: string; nome: string }[] | null;
};
const reply = (r: MessageRow): ChatReplyDTO | null =>
  !r.reply_id
    ? null
    : r.reply_gone
      ? { id: Number(r.reply_id), authorId: null, authorName: '', text: '', kind: 'DELETED' }
      : {
          id: Number(r.reply_id),
          authorId: r.reply_author_id,
          authorName: r.reply_author_name,
          ...citacao(r.reply_body, r.reply_tipo && { tipo: r.reply_tipo, nome: r.reply_nome }),
        };
const reactions = (r: MessageRow, eu: string): ChatReactionDTO[] =>
  CHAT_REACOES.flatMap((emoji) => {
    const quem = (r.reacoes ?? []).filter((x) => x.emoji === emoji);
    const names = quem.filter((x) => x.id !== eu).map((x) => x.nome);
    return quem.length
      ? { emoji, count: quem.length, mine: names.length < quem.length, names }
      : [];
  });
const toDTO = (r: MessageRow, eu: string): ChatMessageDTO => ({
  id: Number(r.id),
  authorId: r.author_id,
  authorName: r.author_name,
  body: r.body,
  createdAt: new Date(r.created_at).toISOString(),
  editedAt: r.edited_at ? new Date(r.edited_at).toISOString() : null,
  lead: r.lead_id ? { id: r.lead_id, name: r.lead_name } : null,
  anexo: r.anexo_tipo && {
    tipo: r.anexo_tipo,
    nome: r.anexo_nome,
    bytes: r.anexo_bytes,
    largura: r.anexo_largura,
    altura: r.anexo_altura,
    mini: r.anexo_mini,
  },
  reply: reply(r),
  reactions: reactions(r, eu),
});
/** As mensagens que existem para quem lê: a apagada (linha vazia) nunca sai daqui. */
const MESSAGES = sql`
  select m.id, m.author_id, a.name as author_name, m.body, m.created_at, m.edited_at, m.lead_id,
    (select l.name from leads l where l.id = m.lead_id and l.deleted_at is null) as lead_name,
    m.anexo_tipo, m.anexo_nome, m.anexo_bytes, m.anexo_largura, m.anexo_altura,
    m.anexo_chave_mini is not null as anexo_mini,
    m.reply_to_id as reply_id, o.deleted_at is not null as reply_gone, o.author_id as reply_author_id,
    oa.name as reply_author_name, left(o.body, ${CITADO}) as reply_body, o.anexo_tipo as reply_tipo,
    o.anexo_nome as reply_nome,
    case when m.reacoes <> '{}' then (
      select json_agg(json_build_object('emoji', x.value, 'id', x.key, 'nome', p.name) order by p.name)
      from jsonb_each_text(m.reacoes) x join "user" p on p.id = x.key) end as reacoes
  from chat_messages m join "user" a on a.id = m.author_id
  left join chat_messages o on o.id = m.reply_to_id left join "user" oa on oa.id = o.author_id
  where m.deleted_at is null`;

/** Mensagem gravada: `again` = o mesmo envio já tinha chegado ("Tentar de novo"), sem novo aviso. */
export type Sent = {
  id: number;
  again: boolean;
  kind: 'GENERAL' | 'DM';
  author: string;
  to: string[];
};

type Change = 'editar' | 'apagar';
/** A original saiu enquanto a pessoa respondia (ou nunca foi desta conversa). */
const semOriginal = () =>
  new BadRequestException({ code: 'CHAT_RESPOSTA', message: CHAT_SEM_ORIGINAL });
/** Recusa das funções do banco na resposta certa; o resto segue como veio. */
function refused(e: unknown, what: Change = 'editar'): never {
  const pg = (e as { cause?: { code?: string; message?: string } }).cause;
  if (pg?.code === 'P0002') throw new NotFoundException();
  if (pg?.code === '22023') throw new BadRequestException('Lead indisponível');
  if (pg?.message === 'CHAT_RESPOSTA') throw semOriginal();
  if (pg?.message === 'CHAT_PRAZO')
    throw new ConflictException({
      code: 'CHAT_PRAZO',
      message: `Passou de 48 horas: não dá mais para ${what}.`,
    });
  throw e;
}

export type NewMessage = {
  body: string;
  leadId?: string;
  requestKey?: string;
  replyToId?: number;
};
type ChangedRow = {
  author_id: string;
  body: string;
  lead_id: string | null;
  kind: 'GENERAL' | 'DM';
  anexo_tipo: 'FOTO' | 'PDF' | null;
  anexo_bytes: number | null;
};

/** Toda leitura passa pela RLS: Geral para usuários ativos, DM só para os dois membros. */
@Injectable()
export class ChatService {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly push: PushService,
  ) {}

  /**
   * Conversas da pessoa (RLS: Geral e as DMs dela) com a prévia da última mensagem: o começo do
   * texto numa linha, sem o link do Drive. A prévia nunca vai para log, URL ou auditoria.
   */
  channels(u: AuthUser) {
    return withUser(this.db, u.id, async (tx) => {
      const rows = await tx.execute<{
        id: string;
        kind: 'GENERAL' | 'DM';
        name: string | null;
        unread: number;
        rev: string;
        last_at: Date | null;
        last_author_id: string | null;
        last_author_name: string | null;
        last_body: string | null;
        last_tipo: 'FOTO' | 'PDF' | null;
      }>(sql`
        select c.id, c.kind, c.rev,
          (select ou.name from chat_members om join "user" ou on ou.id = om.user_id
            where om.channel_id = c.id and om.user_id <> ${u.id} limit 1) as name,
          (select count(*)::int from chat_messages m where m.channel_id = c.id and m.author_id <> ${u.id}
            and m.deleted_at is null
            and m.id > coalesce((select r.last_read_id from chat_reads r
              where r.channel_id = c.id and r.user_id = ${u.id}), 0)) as unread,
          last.created_at as last_at, last.author_id as last_author_id,
          (select a.name from "user" a where a.id = last.author_id) as last_author_name,
          last.body as last_body, last.anexo_tipo as last_tipo
        from chat_channels c
        left join lateral (
          select m.author_id, m.body, m.created_at, m.anexo_tipo from chat_messages m
          where m.channel_id = c.id and m.deleted_at is null order by m.id desc limit 1
        ) last on true
        order by c.kind = 'GENERAL' desc, last_at desc nulls last, c.created_at`);
      return rows.map((r) => ({
        id: r.id,
        kind: r.kind,
        name: r.kind === 'GENERAL' ? 'Geral' : (r.name ?? 'Conversa'),
        unread: r.unread,
        /** Sobe a cada edição, exclusão ou reação: diz à tela quando rebuscar (NPAC-102). */
        rev: Number(r.rev),
        lastMessageAt: r.last_at ? new Date(r.last_at).toISOString() : null,
        lastMessage:
          r.last_author_id && r.last_body !== null
            ? {
                authorId: r.last_author_id,
                authorName: r.last_author_name ?? '',
                ...resumoDaMensagem(r.last_body, r.last_tipo),
              }
            : null,
      }));
    });
  }

  users(u: AuthUser) {
    return withUser(this.db, u.id, async (tx) => [
      ...(await tx.execute<{ id: string; name: string; role: string }>(
        sql`select id, name, role from "user" where active and id <> ${u.id} order by name`,
      )),
    ]);
  }

  openDm(u: AuthUser, other: string) {
    return withUser(this.db, u.id, async (tx) => {
      const valid = await tx.execute<{ ok: boolean }>(
        sql`select exists(select 1 from "user" where id = ${other} and active and id <> ${u.id}) as ok`,
      );
      if (!valid[0]?.ok) throw new BadRequestException('Destinatário inválido');
      const rows = await tx.execute<{ id: string }>(sql`select chat_open_dm(${other}) as id`);
      return { id: rows[0]!.id };
    });
  }

  /**
   * As 50 mais novas, ou as 50 antes de `before`. Com `rev` (o número que a tela tem), também o que
   * mudou desde ele fora da página: `changed` (editadas) e `removed` (apagadas). O número da conversa
   * é lido antes das mensagens: no pior caso a tela confere de novo, nunca perde uma mudança.
   */
  messages(u: AuthUser, channelId: string, { before, rev }: { before?: number; rev?: number }) {
    return withUser(this.db, u.id, async (tx) => {
      const [channel] = await tx.execute<{ rev: string }>(
        sql`select rev from chat_channels where id = ${channelId}`,
      );
      if (!channel) throw new NotFoundException();
      const cursor = before ?? null;
      const rows = await tx.execute<MessageRow>(sql`
        ${MESSAGES} and m.channel_id = ${channelId}
          and (${cursor}::bigint is null or m.id < ${cursor}::bigint)
        order by m.id desc limit ${PAGE + 1}`);
      const messages = rows
        .slice(0, PAGE)
        .reverse()
        .map((m) => toDTO(m, u.id));
      const page = { messages, hasMore: rows.length > PAGE, rev: Number(channel.rev) };
      if (rev === undefined) return page;
      return { ...page, ...(await this.changesSince(tx, u, channelId, rev, messages[0]?.id)) };
    });
  }

  /**
   * O que mudou na conversa desde `rev`: antes da página (`first`), as editadas, as que ganharam ou perderam
   * reação e as respostas cuja original mudou (a citação é lida na hora); e todas as apagadas.
   */
  private async changesSince(
    tx: Tx,
    u: AuthUser,
    channelId: string,
    rev: number,
    first?: number,
  ): Promise<{ changed: ChatMessageDTO[]; removed: number[]; reset: boolean }> {
    const marks = await tx.execute<{ id: string; gone: boolean }>(sql`
      select m.id, m.deleted_at is not null as gone from chat_messages m
      where m.channel_id = ${channelId} and m.rev > 0 and m.rev > ${rev}
      order by m.rev limit ${CHANGES + 1}`);
    if (marks.length > CHANGES) return { changed: [], removed: [], reset: true };
    const removed = marks.filter((m) => m.gone).map((m) => Number(m.id));
    if (!first || !marks.length) return { changed: [], removed, reset: false };
    const ids = sql`any(string_to_array(${marks.map((m) => m.id).join(',')}, ',')::bigint[])`;
    const rows = await tx.execute<MessageRow>(sql`
      ${MESSAGES} and m.channel_id = ${channelId} and m.id < ${first}
        and (m.id = ${ids} or m.reply_to_id = ${ids})
      order by m.id`);
    return { changed: rows.map((m) => toDTO(m, u.id)), removed, reset: false };
  }

  async send(u: AuthUser, channelId: string, input: NewMessage) {
    const sent = await this.save(u, channelId, input);
    await this.announce(sent);
    return { id: sent.id };
  }

  /** Antes de receber o arquivo: a pessoa lê a conversa e não passou do limite da hora. */
  podeAnexar(u: AuthUser, channelId: string) {
    return withUser(this.db, u.id, async (tx) => {
      await this.visible(tx, channelId);
      const [r] = await tx.execute<{ n: number }>(sql`
        select count(*)::int as n from chat_messages
        where author_id = ${u.id} and anexo_tipo is not null and created_at > now() - interval '1 hour'`);
      if (r!.n >= ARQUIVOS_POR_HORA)
        throw new HttpException(
          `Foram ${ARQUIVOS_POR_HORA} arquivos na última hora. Tente de novo daqui a pouco.`,
          429,
        );
    });
  }

  /** Onde está o arquivo da mensagem, para quem lê a conversa (RLS); sem arquivo ou apagada, 404. */
  anexo(u: AuthUser, id: number) {
    return withUser(this.db, u.id, async (tx) => {
      const [a] = await tx.execute<{
        tipo: 'FOTO' | 'PDF';
        mime: string;
        nome: string;
        chave: string;
        chaveMini: string | null;
      }>(sql`
        select anexo_tipo as tipo, anexo_mime as mime, anexo_nome as nome, anexo_chave as chave,
          anexo_chave_mini as "chaveMini"
        from chat_messages where id = ${id} and anexo_tipo is not null`);
      if (!a) throw new NotFoundException();
      return a;
    });
  }

  /** Grava a mensagem. O mesmo `requestKey` da mesma pessoa devolve a que já existe. */
  save(u: AuthUser, channelId: string, input: NewMessage & { anexo?: NovoAnexo }): Promise<Sent> {
    return withUser(this.db, u.id, async (tx) => {
      await this.visible(tx, channelId);
      const key = input.requestKey ?? null;
      const replyTo = input.replyToId ?? null;
      if (replyTo) {
        const [original] = await tx.execute(sql`
          select 1 from chat_messages
          where id = ${replyTo} and channel_id = ${channelId} and deleted_at is null`);
        // "Tentar de novo" de uma que já chegou vale mesmo se a original saiu depois.
        if (!original) {
          const old = await this.enviada(tx, u, channelId, key);
          if (!old) throw semOriginal();
          return old;
        }
      }
      if (input.leadId) {
        const lead = await tx.execute(
          sql`select 1 from leads where id = ${input.leadId} and deleted_at is null`,
        );
        if (!lead.length) throw new BadRequestException('Lead indisponível');
      }
      const a = input.anexo;
      const [row] = await tx
        .execute<{ id: string }>(
          sql`
        insert into chat_messages (channel_id, author_id, body, lead_id, request_key, anexo_tipo, anexo_mime,
          anexo_bytes, anexo_nome, anexo_largura, anexo_altura, anexo_chave, anexo_chave_mini, reply_to_id)
        values (${channelId}, ${u.id}, ${input.body}, ${input.leadId ?? null}, ${key}, ${a?.tipo ?? null},
          ${a?.mime ?? null}, ${a?.bytes ?? null}, ${a?.nome ?? null}, ${a?.largura ?? null},
          ${a?.altura ?? null}, ${a?.chave ?? null}, ${a?.chaveMini ?? null}, ${replyTo})
        on conflict (author_id, request_key) where request_key is not null do nothing returning id`,
        )
        .catch((e: unknown) => refused(e));
      if (!row) {
        const old = await this.enviada(tx, u, channelId, key);
        if (!old) throw new BadRequestException('Envio inválido');
        return old;
      }
      const id = Number(row.id);
      await this.markRead(tx, u, channelId, id);
      // Geral: a equipe ativa inteira; DM: o outro membro. Nunca o autor.
      const [channel] = await tx.execute<{ kind: 'GENERAL' | 'DM'; author: string }>(
        sql`select kind, (select name from "user" where id = ${u.id}) as author
          from chat_channels where id = ${channelId}`,
      );
      const to = await tx.execute<{ id: string }>(
        channel!.kind === 'GENERAL'
          ? sql`select id from "user" where active and id <> ${u.id}`
          : sql`select m.user_id as id from chat_members m join "user" x on x.id = m.user_id
              where m.channel_id = ${channelId} and m.user_id <> ${u.id} and x.active`,
      );
      if (a)
        await tx.insert(auditLog).values({
          actorId: u.id,
          action: 'chat.file.sent',
          entityType: 'chat_message',
          entityId: String(id),
          data: { kind: channel!.kind, file: a.tipo, bytes: a.bytes },
        });
      return {
        id,
        again: false,
        kind: channel!.kind,
        author: channel!.author,
        to: to.map((r) => r.id),
      };
    });
  }

  /** A mensagem que este envio já tinha gravado nesta conversa. */
  private async enviada(
    tx: Tx,
    u: AuthUser,
    channelId: string,
    key: string | null,
  ): Promise<Sent | null> {
    if (!key) return null;
    const [old] = await tx.execute<{ id: string }>(sql`
      select id from chat_messages
      where author_id = ${u.id} and request_key = ${key} and channel_id = ${channelId}`);
    return old ? { id: Number(old.id), again: true, kind: 'GENERAL', author: '', to: [] } : null;
  }

  /** Push depois do commit, sem o texto nem o nome do arquivo (podem ter dado de lead). */
  async announce(sent: Sent) {
    if (sent.again) return;
    await this.push.notify(sent.to, {
      title: sent.kind === 'GENERAL' ? 'Nova mensagem no Chat' : `Nova mensagem de ${sent.author}`,
      url: '/chat',
      tag: 'chat',
    });
  }

  /**
   * NPAC-102 (1A): quem escreveu troca o texto e a menção por 48 horas, nunca o arquivo. O texto antigo
   * não fica em lugar nenhum; sem push e sem não lida. Texto e menção iguais não mudam nada.
   */
  edit(u: AuthUser, id: number, input: { body: string; leadId: string | null }) {
    return this.change(u, id, 'editar', async (tx, m) => {
      if (m.author_id !== u.id) throw new NotFoundException();
      // Só a legenda de um arquivo pode sair.
      if (!input.body && !m.anexo_tipo) throw new BadRequestException('Escreva a mensagem');
      // Lead novo na mensagem: só um que a pessoa enxerga (RLS). O que já estava lá continua valendo.
      if (input.leadId && input.leadId !== m.lead_id) {
        const lead = await tx.execute(
          sql`select 1 from leads where id = ${input.leadId} and deleted_at is null`,
        );
        if (!lead.length) throw new BadRequestException('Lead indisponível');
      }
      const same = input.body === m.body && input.leadId === m.lead_id;
      return {
        same,
        rows: await tx.execute<{ rev: string }>(
          sql`select chat_editar(${id}, ${input.body}, ${input.leadId}::uuid) as rev`,
        ),
      };
    });
  }

  /** 2A: some sem deixar nada. 3B: Head e Diretoria apagam qualquer uma do Geral, sem prazo. */
  remove(u: AuthUser, id: number) {
    return this.change(u, id, 'apagar', async (tx) => ({
      same: false,
      rows: await tx.execute<{ rev: string }>(sql`select chat_apagar(${id}) as rev`),
    }));
  }

  /**
   * Uma reação por pessoa; `null` tira. Sem push, sem não lida e sem auditoria: quem reagiu fica à vista de
   * quem lê a conversa.
   */
  react(u: AuthUser, id: number, emoji: ChatReacao | null) {
    return withUser(this.db, u.id, async (tx) => {
      const [r] = await tx
        .execute<{ rev: string }>(sql`select chat_reagir(${id}, ${emoji}) as rev`)
        .catch((e: unknown) => refused(e));
      return { rev: Number(r!.rev) };
    });
  }

  /**
   * Quem pode o quê é conferido no banco (`chat_editar`, `chat_apagar`, sob a trava da conversa). Aqui
   * ficam a resposta e a auditoria: quem, qual mensagem e o tipo da conversa, nunca o texto nem o lead.
   */
  private change(
    u: AuthUser,
    id: number,
    what: Change,
    run: (
      tx: Tx,
      m: Pick<ChangedRow, 'author_id' | 'body' | 'lead_id' | 'anexo_tipo'>,
    ) => Promise<{ same: boolean; rows: { rev: string }[] }>,
  ) {
    return withUser(this.db, u.id, async (tx) => {
      const [m] = await tx.execute<ChangedRow>(sql`
        select m.author_id, m.body, m.lead_id, m.anexo_tipo, m.anexo_bytes, c.kind
        from chat_messages m join chat_channels c on c.id = m.channel_id
        where m.id = ${id} and m.deleted_at is null`);
      if (!m) throw new NotFoundException();
      const { same, rows } = await run(tx, m).catch((e: unknown) => refused(e, what));
      if (!same)
        await tx.insert(auditLog).values({
          actorId: u.id,
          action: what === 'editar' ? 'chat.message.edited' : 'chat.message.deleted',
          entityType: 'chat_message',
          entityId: String(id),
          data: {
            kind: m.kind,
            own: m.author_id === u.id,
            ...(what === 'apagar' && m.anexo_tipo
              ? { file: m.anexo_tipo, bytes: m.anexo_bytes }
              : {}),
          },
        });
      return { rev: Number(rows[0]!.rev) };
    });
  }

  read(u: AuthUser, channelId: string, lastReadId: number) {
    return withUser(this.db, u.id, async (tx) => {
      await this.visible(tx, channelId);
      await this.markRead(tx, u, channelId, lastReadId);
      return { ok: true };
    });
  }

  private async visible(tx: Tx, channelId: string) {
    const rows = await tx.execute(sql`select 1 from chat_channels where id = ${channelId}`);
    if (!rows.length) throw new NotFoundException();
  }

  private async markRead(tx: Tx, u: AuthUser, channelId: string, id: number) {
    await tx.execute(sql`
      insert into chat_reads (channel_id, user_id, last_read_id) values (${channelId}, ${u.id}, ${id})
      on conflict (channel_id, user_id)
      do update set last_read_id = greatest(chat_reads.last_read_id, excluded.last_read_id)`);
  }
}
