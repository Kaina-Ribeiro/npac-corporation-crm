import { randomUUID } from 'node:crypto';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PUSH_SENDER } from '../src/push/push.service.js';
import {
  api,
  closeTestApp,
  createTestApp,
  ORIGIN,
  owner,
  resetAuthState,
  type MemoryPushSender,
} from './helpers.js';
import { webpComExif } from './media-fixtures.js';

// NPAC-102, Parte 3 (Igor, 02/12/2026: "parecido com telegram"; Gabriel "5A"): responder e reagir no Chat.
let app: NestFastifyApplication;
let h: ReturnType<typeof api>;
let push: MemoryPushSender;
let ids: Record<string, string>;
let ale: string, murilo: string, head: string, diretor: string;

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
  await owner`truncate lgpd_requests, chat_reads, chat_messages, chat_members, payments, deals, lead_notes, lead_tasks, notifications, lead_timeline, meeting_reminders_sent, meeting_confirmations, meetings, form_responses, sdr_sale_marks, leads, push_subscriptions, mentoria_midia_exclusao`;
  await owner`delete from chat_channels where kind = 'DM'`;
  ale = await h.signIn('ale@npac.com.br');
  murilo = await h.signIn('murilo@npac.com.br');
  head = await h.signIn('ronaldo@npac.com.br');
  diretor = await h.signIn('diretor@npac.com.br');
  push.sent = [];
});

type Msg = {
  id: number;
  body: string;
  reply: {
    id: number;
    authorId: string | null;
    authorName: string;
    text: string;
    kind: string | null;
  } | null;
  reactions: { emoji: string; count: number; mine: boolean; names: string[] }[];
};
type Canal = { id: string; kind: string; unread: number; rev: number };
const canais = async (cookie: string) =>
  (await h.get('/api/chat/channels', cookie)).body as Canal[];
const geral = async (cookie: string) => (await canais(cookie)).find((c) => c.kind === 'GENERAL')!;
const canal = async (cookie: string, id: string) =>
  (await canais(cookie)).find((c) => c.id === id)!;
const dmCom = async (cookie: string, outro: string) =>
  (await h.post('/api/chat/dm', { userId: outro }, cookie)).body.id as string;
const ler = async (cookie: string, id: string, query = '') =>
  (await h.get(`/api/chat/channels/${id}/messages${query}`, cookie)).body as {
    messages: Msg[];
    rev: number;
    changed?: Msg[];
    removed?: number[];
  };
const tentar = (cookie: string, canalId: string, body: string, resto: object = {}) =>
  h.post(`/api/chat/channels/${canalId}/messages`, { body, ...resto }, cookie);
const enviar = async (cookie: string, canalId: string, body: string, resto: object = {}) => {
  const r = await tentar(cookie, canalId, body, resto);
  expect(r.status, r.text).toBe(201);
  return r.body.id as number;
};
const achar = async (cookie: string, canalId: string, id: number) =>
  (await ler(cookie, canalId)).messages.find((m) => m.id === id)!;
const anexar = (cookie: string, canalId: string, arquivo: Buffer, campos: Record<string, string>) =>
  request(app.getHttpServer())
    .post(`/api/chat/channels/${canalId}/anexos`)
    .set('Origin', ORIGIN)
    .set('Cookie', cookie)
    .field({ requestKey: randomUUID(), ...campos })
    .attach('arquivo', arquivo, { filename: 'arquivo', contentType: 'image/webp' });
const FOTO = { nome: 'print.webp', largura: '1280', altura: '720' };
const reagir = (cookie: string, id: number | string, emoji: string) =>
  h.put(`/api/chat/messages/${id}/reaction`, { emoji }, cookie);
const tirar = (cookie: string, id: number | string) =>
  h.del(`/api/chat/messages/${id}/reaction`, {}, cookie);
const apagar = (cookie: string, id: number) => h.del(`/api/chat/messages/${id}`, {}, cookie);
const editar = (cookie: string, id: number, body: string) =>
  h.patch(`/api/chat/messages/${id}`, { body, leadId: null }, cookie);
const inscrever = async (quem: string, cookie: string) =>
  expect(
    (
      await h.post(
        '/api/push/subscriptions',
        { endpoint: `https://push.test/${quem}`, keys: { p256dh: 'p', auth: 'a' } },
        cookie,
      )
    ).status,
  ).toBeLessThan(300);

describe('responder', () => {
  it('a resposta traz quem escreveu a original e o começo do texto; a comum vem sem nada', async () => {
    const g = await geral(ale);
    const original = await enviar(head, g.id, `Primeira linha\n\nsegunda ${'x'.repeat(300)}`);
    const id = await enviar(ale, g.id, 'Confirmado!', { replyToId: original });
    const [primeira, resposta] = (await ler(murilo, g.id)).messages;
    expect(primeira).toMatchObject({ reply: null, reactions: [] });
    expect(resposta).toMatchObject({
      id,
      body: 'Confirmado!',
      reply: { id: original, authorId: ids.ronaldo, authorName: 'Ronaldo', kind: null },
    });
    expect(resposta!.reply!.text).toMatch(/^Primeira linha segunda x+…$/);
    expect(resposta!.reply!.text).toHaveLength(120);
  });

  it('a citação é lida na hora: editada aparece editada; apagada fica sem texto e sem autor', async () => {
    const g = await geral(ale);
    const original = await enviar(ale, g.id, 'telefone 11 98765-4321');
    const id = await enviar(murilo, g.id, 'ok', { replyToId: original });
    await editar(ale, original, 'me chama no privado');
    expect((await achar(head, g.id, id)).reply).toMatchObject({ text: 'me chama no privado' });
    await apagar(ale, original);
    const r = await h.get(`/api/chat/channels/${g.id}/messages`, head);
    expect(r.text).not.toContain('98765');
    expect((r.body.messages as Msg[])[0]).toMatchObject({
      id,
      body: 'ok',
      reply: { id: original, authorId: null, authorName: '', text: '', kind: 'DELETED' },
    });
  });

  it('original que é foto, PDF ou link do Drive: diz o que é', async () => {
    const g = await geral(ale);
    const foto = (await anexar(ale, g.id, webpComExif(), FOTO)).body.id as number;
    const pdf = (
      await anexar(ale, g.id, Buffer.from('%PDF-1.7 teste'), { nome: 'Material RDV.pdf' })
    ).body.id as number;
    const drive = await enviar(
      ale,
      g.id,
      'Veja https://drive.google.com/file/d/1AbCdEfGhIjKlMnOp/view',
    );
    const so = await enviar(ale, g.id, 'https://drive.google.com/file/d/1AbCdEfGhIjKlMnOp/view');
    for (const [original, text, kind] of [
      [foto, 'Foto', 'FOTO'],
      [pdf, 'Material RDV.pdf', 'PDF'],
      [drive, 'Veja', 'DRIVE'],
      [so, 'Google Drive', 'DRIVE'],
    ] as const) {
      const id = await enviar(murilo, g.id, 'vi', { replyToId: original });
      expect((await achar(head, g.id, id)).reply, kind).toMatchObject({ text, kind });
    }
  });

  it('a original que menciona um lead que o leitor não vê não conta nada do lead', async () => {
    const lead = await h.post(
      '/api/leads',
      { name: 'Maria Chat', instagram: '@chat.lead', incomeBand: 'R8_15K', source: 'BIO' },
      ale,
    );
    const g = await geral(ale);
    const original = await enviar(ale, g.id, 'confirma com ela', { leadId: lead.body.id });
    await enviar(head, g.id, 'feito', { replyToId: original });
    const r = await h.get(`/api/chat/channels/${g.id}/messages`, murilo);
    expect((r.body.messages as Msg[])[1]!.reply!.text).toBe('confirma com ela');
    expect(r.text).not.toContain('Maria Chat');
  });

  it('um arquivo também responde', async () => {
    const g = await geral(ale);
    const original = await enviar(murilo, g.id, 'manda o print?');
    const r = await anexar(ale, g.id, webpComExif(), { ...FOTO, replyToId: String(original) });
    expect(r.status, r.text).toBe(201);
    expect((await achar(murilo, g.id, r.body.id)).reply).toMatchObject({ id: original });
  });

  it('original de outra conversa, apagada ou inventada: 400, e nada é gravado', async () => {
    const g = await geral(ale);
    const dm = await dmCom(ale, ids.murilo!);
    const daPrivada = await enviar(ale, dm, 'segredo');
    const apagada = await enviar(ale, g.id, 'some');
    await apagar(ale, apagada);
    for (const replyToId of [daPrivada, apagada, 999_999_999]) {
      const r = await tentar(ale, g.id, 'oi', { replyToId });
      expect(r.status, String(replyToId)).toBe(400);
      expect(r.body).toEqual({ code: 'CHAT_RESPOSTA', message: 'Essa mensagem foi apagada.' });
      const a = await anexar(ale, g.id, webpComExif(), { ...FOTO, replyToId: String(replyToId) });
      expect(a.status).toBe(400);
    }
    expect((await tentar(ale, g.id, 'oi', { replyToId: 'x' })).status).toBe(400);
    expect((await ler(ale, g.id)).messages).toEqual([]);
  });

  it('"Tentar de novo" de uma resposta já gravada não duplica, mesmo com a original apagada depois', async () => {
    const g = await geral(ale);
    const original = await enviar(murilo, g.id, 'some');
    const envio = { replyToId: original, requestKey: randomUUID() };
    const id = await enviar(ale, g.id, 'ok', envio);
    await apagar(murilo, original);
    push.sent = [];
    expect(await enviar(ale, g.id, 'ok', envio)).toBe(id);
    expect(push.sent).toEqual([]);
    expect((await ler(ale, g.id)).messages).toHaveLength(1);
  });

  it('avisa como mensagem normal, sem o texto', async () => {
    await inscrever('murilo', murilo);
    const g = await geral(ale);
    const original = await enviar(ale, g.id, 'texto secreto');
    push.sent = [];
    await enviar(ale, g.id, 'outro segredo', { replyToId: original });
    expect(push.sent).toHaveLength(1);
    expect(JSON.stringify(push.sent)).toContain('Nova mensagem no Chat');
    expect(JSON.stringify(push.sent)).not.toMatch(/segredo|secreto/);
    expect((await canal(murilo, g.id)).unread).toBe(2);
  });

  it('com ?rev=, a resposta antiga volta com a citação nova quando a original muda', async () => {
    const g = await geral(ale);
    const original = await enviar(ale, g.id, 'reunião às 15h');
    const some = await enviar(ale, g.id, 'some');
    const r1 = await enviar(murilo, g.id, 'ok', { replyToId: original });
    const r2 = await enviar(murilo, g.id, 'vi', { replyToId: some });
    await owner`
      insert into chat_messages (channel_id, author_id, body)
      select ${g.id}, ${ids.ale!}, 'msg ' || n from generate_series(1, 50) n`;
    const { rev } = await ler(head, g.id);
    await editar(ale, original, 'reunião às 16h');
    await apagar(ale, some);
    const depois = await ler(head, g.id, `?rev=${rev}`);
    expect(depois.removed).toEqual([some]);
    expect(depois.changed!.map((m) => [m.id, m.reply?.text, m.reply?.kind])).toEqual([
      [original, undefined, undefined],
      [r1, 'reunião às 16h', null],
      [r2, '', 'DELETED'],
    ]);
  });
});

describe('reagir', () => {
  it('conta por reação, diz qual é a sua e quem mais reagiu; outra troca e tirar some', async () => {
    const g = await geral(ale);
    const id = await enviar(head, g.id, 'Que mês, time!');
    const r = await reagir(ale, id, '🔥');
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ rev: g.rev + 1 });
    await reagir(murilo, id, '🔥');
    await reagir(diretor, id, '👍');
    expect((await achar(ale, g.id, id)).reactions).toEqual([
      { emoji: '👍', count: 1, mine: false, names: ['Diretor'] },
      { emoji: '🔥', count: 2, mine: true, names: ['Murilo'] },
    ]);
    expect((await achar(head, g.id, id)).reactions[1]).toEqual({
      emoji: '🔥',
      count: 2,
      mine: false,
      names: ['Ale', 'Murilo'],
    });
    await reagir(ale, id, '👏');
    expect((await achar(ale, g.id, id)).reactions.map((x) => [x.emoji, x.count, x.mine])).toEqual([
      ['👍', 1, false],
      ['🔥', 1, false],
      ['👏', 1, true],
    ]);
    const fora = await tirar(ale, id);
    expect([fora.status, fora.body]).toEqual([200, { rev: g.rev + 5 }]);
    expect((await achar(ale, g.id, id)).reactions.map((x) => x.emoji)).toEqual(['👍', '🔥']);
    // Uma linha por mensagem, com quantas reações tiver.
    expect((await ler(ale, g.id)).messages).toHaveLength(1);
  });

  it('duas pessoas ao mesmo tempo contam as duas', async () => {
    const g = await geral(ale);
    const id = await enviar(head, g.id, 'oi');
    const rs = await Promise.all([ale, murilo, diretor].map((c) => reagir(c, id, '🎉')));
    expect(rs.map((r) => r.status)).toEqual([200, 200, 200]);
    expect((await achar(ale, g.id, id)).reactions).toEqual([
      { emoji: '🎉', count: 3, mine: true, names: ['Diretor', 'Murilo'] },
    ]);
  });

  it('só as seis: qualquer outra coisa é 400', async () => {
    const id = await enviar(ale, (await geral(ale)).id, 'oi');
    for (const emoji of ['😡', '', 'oi']) expect((await reagir(ale, id, emoji)).status).toBe(400);
  });

  it('privada alheia, apagada, inexistente ou inválida: 404, também para a liderança', async () => {
    const dm = await dmCom(ale, ids.murilo!);
    const privada = await enviar(ale, dm, 'oi');
    const apagada = await enviar(ale, (await geral(ale)).id, 'some');
    await apagar(ale, apagada);
    for (const [cookie, id] of [
      [head, privada],
      [diretor, privada],
      [ale, apagada],
      [ale, 999_999_999],
      [ale, 'abc'],
    ] as const) {
      expect((await reagir(cookie, id, '👍')).status, String(id)).toBe(404);
      expect((await tirar(cookie, id)).status, String(id)).toBe(404);
    }
    expect((await reagir(murilo, privada, '👍')).status).toBe(200);
  });

  it('não gera push, não lida nem "editada", e avisa as telas uma vez', async () => {
    const n = async () =>
      Number((await owner<{ n: string }[]>`select n::text as n from app_revision`)[0]!.n);
    await inscrever('ale', ale);
    await inscrever('murilo', murilo);
    const g = await geral(ale);
    const id = await enviar(ale, g.id, 'oi');
    await h.post(`/api/chat/channels/${g.id}/read`, { lastReadId: id }, murilo);
    push.sent = [];
    const n0 = await n();
    await reagir(head, id, '❤️');
    expect(await n()).toBe(n0 + 1);
    // A mesma de novo não muda nada.
    await reagir(head, id, '❤️');
    expect(await n()).toBe(n0 + 1);
    expect(push.sent).toEqual([]);
    for (const c of [ale, murilo]) expect((await canal(c, g.id)).unread).toBe(0);
    expect(await achar(ale, g.id, id)).toMatchObject({ editedAt: null });
  });

  it('com ?rev=, a reação numa mensagem antiga chega sem recarregar o resto', async () => {
    const g = await geral(ale);
    const velha = await enviar(ale, g.id, 'velha');
    await owner`
      insert into chat_messages (channel_id, author_id, body)
      select ${g.id}, ${ids.ale!}, 'msg ' || n from generate_series(1, 50) n`;
    const { rev } = await ler(murilo, g.id);
    await reagir(head, velha, '👏');
    const depois = await ler(murilo, g.id, `?rev=${rev}`);
    expect(depois.changed!.map((m) => [m.id, m.reactions[0]!.names])).toEqual([
      [velha, ['Ronaldo']],
    ]);
  });
});
