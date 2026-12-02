import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PUSH_SENDER } from '../src/push/push.service.js';
import {
  api,
  auditCount,
  closeTestApp,
  createTestApp,
  owner,
  resetAuthState,
  type MemoryPushSender,
} from './helpers.js';

// NPAC-102, Parte 1 (Igor, 02/12/2026; Gabriel "1A, 2A, 3B"): editar e apagar a mensagem do Chat.
let app: NestFastifyApplication;
let h: ReturnType<typeof api>;
let push: MemoryPushSender;
let ids: Record<string, string>;
let ale: string, murilo: string, head: string, diretor: string;
let leadId: string;

beforeAll(async () => {
  app = await createTestApp();
  h = api(app);
  push = app.get(PUSH_SENDER);
  const users = await owner<{ id: string; email: string }[]>`select id, email from "user"`;
  ids = Object.fromEntries(users.map((u) => [u.email.split('@')[0], u.id]));
});
afterAll(async () => closeTestApp(app));
beforeEach(async () => {
  await resetAuthState();
  await owner`truncate lgpd_requests, chat_reads, chat_messages, chat_members, payments, deals, lead_notes, lead_tasks, notifications, lead_timeline, meeting_reminders_sent, meeting_confirmations, meetings, form_responses, sdr_sale_marks, leads, push_subscriptions`;
  await owner`delete from chat_channels where kind = 'DM'`;
  ale = await h.signIn('ale@npac.com.br');
  murilo = await h.signIn('murilo@npac.com.br');
  head = await h.signIn('ronaldo@npac.com.br');
  diretor = await h.signIn('diretor@npac.com.br');
  const lead = await h.post(
    '/api/leads',
    {
      name: 'Maria Chat',
      instagram: '@chat.lead',
      incomeBand: 'R8_15K',
      source: 'BIO',
      summary: 'Quer mentoria',
    },
    ale,
  );
  expect(lead.status).toBe(201);
  leadId = lead.body.id;
  push.sent = [];
});

type Canal = {
  id: string;
  kind: string;
  unread: number;
  rev: number;
  lastMessageAt: string | null;
  lastMessage: { text: string } | null;
};
const canais = async (cookie: string) =>
  (await h.get('/api/chat/channels', cookie)).body as Canal[];
const geral = async (cookie: string) => (await canais(cookie)).find((c) => c.kind === 'GENERAL')!;
const canal = async (cookie: string, id: string) =>
  (await canais(cookie)).find((c) => c.id === id)!;
const enviar = async (cookie: string, canalId: string, body: string, lead?: string) => {
  const r = await h.post(
    `/api/chat/channels/${canalId}/messages`,
    { body, ...(lead ? { leadId: lead } : {}) },
    cookie,
  );
  expect(r.status).toBe(201);
  return r.body.id as number;
};
const editar = (cookie: string, id: number | string, body: string, lead: string | null = null) =>
  h.patch(`/api/chat/messages/${id}`, { body, leadId: lead }, cookie);
const apagar = (cookie: string, id: number | string) =>
  h.del(`/api/chat/messages/${id}`, {}, cookie);
const ler = async (cookie: string, canalId: string, query = '') =>
  (await h.get(`/api/chat/channels/${canalId}/messages${query}`, cookie)).body as {
    messages: {
      id: number;
      body: string;
      editedAt: string | null;
      lead: { id: string; name: string | null } | null;
    }[];
    hasMore: boolean;
    rev: number;
    changed?: { id: number; body: string }[];
    removed?: number[];
    reset?: boolean;
  };
const envelhecer = (id: number, horas: number) =>
  owner`update chat_messages set created_at = now() - ${`${horas} hours`}::interval where id = ${id}`;
const dmCom = async (cookie: string, outro: string) =>
  (await h.post('/api/chat/dm', { userId: outro }, cookie)).body.id as string;

describe('editar', () => {
  it('troca o texto e a menção, e todo mundo da conversa vê que foi editada', async () => {
    const g = await geral(ale);
    const id = await enviar(ale, g.id, 'reunião às 15h');
    expect((await ler(murilo, g.id)).messages[0]).toMatchObject({ editedAt: null });
    const r = await editar(ale, id, '  reunião às 16h  ', leadId);
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ rev: g.rev + 1 });
    const lida = await ler(murilo, g.id);
    expect(lida.rev).toBe(g.rev + 1);
    expect(lida.messages[0]).toMatchObject({
      id,
      body: 'reunião às 16h',
      editedAt: expect.any(String),
      // O Murilo não enxerga o lead do Ale: só o ID, como na mensagem nova.
      lead: { id: leadId, name: null },
    });
    expect((await ler(ale, g.id)).messages[0]!.lead).toEqual({ id: leadId, name: 'Maria Chat' });
    expect((await editar(ale, id, 'sem menção')).status).toBe(200);
    expect((await ler(ale, g.id)).messages[0]!.lead).toBeNull();
  });

  it('corpo inválido é 400; mensagem que não existe, de outro ou apagada é 404', async () => {
    const g = await geral(ale);
    const id = await enviar(ale, g.id, 'minha');
    expect((await editar(ale, id, '   ')).status).toBe(400);
    expect((await editar(ale, id, 'x'.repeat(2001))).status).toBe(400);
    expect((await h.patch(`/api/chat/messages/${id}`, { body: 'falta o lead' }, ale)).status).toBe(
      400,
    );
    expect((await editar(murilo, id, 'mexida')).status).toBe(404);
    expect((await editar(head, id, 'mexida')).status).toBe(404);
    for (const ruim of ['abc', '0', '-1', '999999999', '1.5', '99999999999999999999'])
      expect((await editar(ale, ruim, 'x')).status, ruim).toBe(404);
    expect((await apagar(ale, id)).status).toBe(200);
    expect((await editar(ale, id, 'volta')).status).toBe(404);
  });

  it('só menciona lead que a pessoa enxerga; o que já estava na mensagem continua', async () => {
    const g = await geral(ale);
    const doMurilo = await enviar(murilo, g.id, 'olha');
    expect((await editar(murilo, doMurilo, 'olha', leadId)).status).toBe(400);
    const doAle = await enviar(ale, g.id, 'esse', leadId);
    await owner`update leads set sdr_id = ${ids.murilo!} where id = ${leadId}`;
    expect((await editar(ale, doAle, 'esse aqui', leadId)).status).toBe(200);
    expect((await ler(ale, g.id)).messages.at(-1)).toMatchObject({
      body: 'esse aqui',
      lead: { id: leadId, name: null },
    });
  });

  it('depois de 48 horas, 409 com a frase para a tela, e nada muda', async () => {
    const g = await geral(ale);
    const id = await enviar(ale, g.id, 'antiga');
    await envelhecer(id, 48.1);
    const r = await editar(ale, id, 'tarde');
    expect(r.status).toBe(409);
    expect(r.body).toMatchObject({
      code: 'CHAT_PRAZO',
      message: 'Passou de 48 horas: não dá mais para editar.',
    });
    expect((await ler(ale, g.id)).messages[0]).toMatchObject({ body: 'antiga', editedAt: null });
  });
});

describe('apagar', () => {
  it('some para todos, da prévia, das não lidas e do selo do Chat', async () => {
    const g = await geral(ale);
    const fica = await enviar(ale, g.id, 'fica');
    const some = await enviar(ale, g.id, 'telefone errado');
    expect(await canal(murilo, g.id)).toMatchObject({
      unread: 2,
      lastMessage: { text: 'telefone errado' },
    });
    const r = await apagar(ale, some);
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ rev: g.rev + 1 });
    expect(await canal(murilo, g.id)).toMatchObject({
      unread: 1,
      rev: g.rev + 1,
      lastMessage: { text: 'fica' },
    });
    expect((await h.get('/api/notifications', murilo)).body.chatUnread).toBe(1);
    const lida = await ler(murilo, g.id);
    expect(lida.messages.map((m) => m.id)).toEqual([fica]);
    expect(JSON.stringify(lida)).not.toContain('telefone');
    const [linha] = await owner<
      { body: string }[]
    >`select body from chat_messages where id = ${some}`;
    expect(linha!.body).toBe('');
  });

  it('conversa em que tudo foi apagado fica sem prévia e sem não lidas', async () => {
    const dm = await dmCom(ale, ids.murilo!);
    const id = await enviar(ale, dm, 'única');
    expect((await apagar(ale, id)).status).toBe(200);
    expect(await canal(murilo, dm)).toMatchObject({
      unread: 0,
      lastMessageAt: null,
      lastMessage: null,
    });
    expect(await ler(murilo, dm)).toMatchObject({ messages: [], hasMore: false });
    expect((await h.get('/api/notifications', murilo)).body.chatUnread).toBe(0);
  });

  it('Head e Diretoria apagam qualquer mensagem do Geral, sem prazo (3B)', async () => {
    const g = await geral(ale);
    for (const quem of [head, diretor]) {
      const id = await enviar(ale, g.id, 'antiga');
      await envelhecer(id, 1000);
      expect((await apagar(murilo, id)).status).toBe(404);
      expect((await apagar(quem, id)).status).toBe(200);
    }
    expect((await ler(ale, g.id)).messages).toEqual([]);
  });

  it('na conversa privada dos outros a liderança recebe 404, e a outra pessoa também não apaga', async () => {
    const dm = await dmCom(ale, ids.murilo!);
    const id = await enviar(ale, dm, 'segredo');
    for (const quem of [murilo, head, diretor]) {
      expect((await apagar(quem, id)).status).toBe(404);
      expect((await editar(quem, id, 'x')).status).toBe(404);
    }
    expect((await ler(ale, dm)).messages).toHaveLength(1);
  });

  it('depois de 48 horas quem escreveu recebe 409 com a frase', async () => {
    const dm = await dmCom(ale, ids.murilo!);
    const id = await enviar(ale, dm, 'antiga');
    await envelhecer(id, 48.1);
    const r = await apagar(ale, id);
    expect(r.status).toBe(409);
    expect(r.body).toMatchObject({
      code: 'CHAT_PRAZO',
      message: 'Passou de 48 horas: não dá mais para apagar.',
    });
  });
});

describe('o que mudou desde o número da tela (?rev=)', () => {
  it('traz as editadas e as apagadas que já saíram da página de 50', async () => {
    const g = await geral(ale);
    const velhaEditada = await enviar(ale, g.id, 'velha 1');
    const velhaApagada = await enviar(ale, g.id, 'velha 2');
    await owner`
      insert into chat_messages (channel_id, author_id, body)
      select ${g.id}, ${ids.ale!}, 'msg ' || n from generate_series(1, 50) n`;
    const antes = await ler(murilo, g.id);
    expect(antes).toMatchObject({ rev: g.rev, hasMore: true });
    expect(antes.changed).toBeUndefined();

    await editar(ale, velhaEditada, 'velha 1 corrigida');
    await apagar(ale, velhaApagada);
    const naPagina = antes.messages.at(-1)!.id;
    await editar(ale, naPagina, 'msg 50 corrigida');

    const depois = await ler(murilo, g.id, `?rev=${antes.rev}`);
    expect(depois.rev).toBe(g.rev + 3);
    expect(depois.messages.at(-1)!.body).toBe('msg 50 corrigida');
    // A que está na página não vem repetida.
    expect(depois.changed).toEqual([
      expect.objectContaining({ id: velhaEditada, body: 'velha 1 corrigida' }),
    ]);
    expect(depois.removed).toEqual([velhaApagada]);
    expect(depois.reset).toBe(false);

    const igual = await ler(murilo, g.id, `?rev=${depois.rev}`);
    expect(igual).toMatchObject({ changed: [], removed: [], reset: false });
    expect((await h.get(`/api/chat/channels/${g.id}/messages?rev=x`, murilo)).status).toBe(400);
  });

  it('mais de 200 mudanças: manda recomeçar da página nova', async () => {
    const g = await geral(ale);
    await owner`
      insert into chat_messages (channel_id, author_id, body)
      select ${g.id}, ${ids.ale!}, 'msg ' || n from generate_series(1, 260) n`;
    await owner`update chat_channels set rev = rev + 201 where id = ${g.id}`;
    await owner`
      update chat_messages m set rev = ${g.rev} + x.n from
        (select id, row_number() over (order by id) as n from chat_messages) x
      where x.id = m.id and x.n <= 201`;
    const r = await ler(murilo, g.id, `?rev=${g.rev}`);
    expect(r).toMatchObject({ reset: true, changed: [], removed: [], rev: g.rev + 201 });
    expect(r.messages).toHaveLength(50);
  });

  it('as mensagens anteriores (?before=) não trazem apagada', async () => {
    const g = await geral(ale);
    const some = await enviar(ale, g.id, 'some');
    await owner`
      insert into chat_messages (channel_id, author_id, body)
      select ${g.id}, ${ids.ale!}, 'msg ' || n from generate_series(1, 51) n`;
    await apagar(ale, some);
    const p = await ler(murilo, g.id);
    const antigas = await ler(murilo, g.id, `?before=${p.messages[0]!.id}`);
    expect(antigas.messages.map((m) => m.body)).toEqual(['msg 1']);
    expect(antigas).toMatchObject({ hasMore: false, rev: g.rev + 1 });
  });
});

describe('sem barulho e sem rastro do texto', () => {
  const inscrever = (quem: string, cookie: string) =>
    h.post(
      '/api/push/subscriptions',
      { endpoint: `https://push.test/${quem}`, keys: { p256dh: 'p', auth: 'a' } },
      cookie,
    );

  it('editar e apagar não geram push nem mexem no "lido até"', async () => {
    expect((await inscrever('murilo', murilo)).status).toBeLessThan(300);
    const g = await geral(ale);
    const id = await enviar(ale, g.id, 'oi');
    expect(push.sent).toHaveLength(1);
    await h.post(`/api/chat/channels/${g.id}/read`, { lastReadId: id }, murilo);
    push.sent = [];
    await editar(ale, id, 'oi de novo');
    expect(await canal(murilo, g.id)).toMatchObject({ unread: 0 });
    await apagar(ale, id);
    expect(await canal(murilo, g.id)).toMatchObject({ unread: 0 });
    expect(push.sent).toEqual([]);
  });

  it('a auditoria guarda quem, qual mensagem e o tipo da conversa, nunca o texto nem o lead', async () => {
    const g = await geral(ale);
    const id = await enviar(ale, g.id, 'telefone 11 98765-4321');
    await editar(ale, id, 'texto trocado', leadId);
    await apagar(head, id);
    const linhas = await owner<
      { actor_id: string; action: string; entity_type: string; entity_id: string; data: unknown }[]
    >`select actor_id, action, entity_type, entity_id, data from audit_log where action like 'chat.%' order by id`;
    expect(linhas.map((l) => ({ ...l }))).toEqual([
      {
        actor_id: ids.ale,
        action: 'chat.message.edited',
        entity_type: 'chat_message',
        entity_id: String(id),
        data: { kind: 'GENERAL', own: true },
      },
      {
        actor_id: ids.ronaldo,
        action: 'chat.message.deleted',
        entity_type: 'chat_message',
        entity_id: String(id),
        data: { kind: 'GENERAL', own: false },
      },
    ]);
    const tudo = await owner<{ t: string }[]>`select audit_log::text as t from audit_log`;
    expect(tudo.map((l) => l.t).join()).not.toMatch(/98765|texto trocado|Maria Chat/);
  });

  it('o que foi recusado não deixa auditoria', async () => {
    const g = await geral(ale);
    const id = await enviar(ale, g.id, 'oi');
    await editar(murilo, id, 'x');
    await apagar(murilo, id);
    await editar(ale, id, 'oi');
    expect(await auditCount('chat.message.edited')).toBe(0);
    expect(await auditCount('chat.message.deleted')).toBe(0);
  });

  it('cada mudança avisa as telas uma vez só', async () => {
    const n = async () =>
      Number((await owner<{ n: string }[]>`select n::text as n from app_revision`)[0]!.n);
    const g = await geral(ale);
    const id = await enviar(ale, g.id, 'oi');
    const n0 = await n();
    await editar(ale, id, 'um');
    expect(await n()).toBe(n0 + 1);
    await apagar(ale, id);
    expect(await n()).toBe(n0 + 2);
  });
});
