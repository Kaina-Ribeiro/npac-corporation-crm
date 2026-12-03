import { randomUUID } from 'node:crypto';
import { readdirSync } from 'node:fs';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { rodarWorkerDeMidia } from '../src/common/media/media-worker.js';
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
import { jpegComExif, pngComTexto, webpComExif } from './media-fixtures.js';

// NPAC-102, Parte 2 (Igor, 02/12/2026): foto e PDF no Chat, cada arquivo uma mensagem; vídeo vai por link do Drive.
let app: NestFastifyApplication;
let h: ReturnType<typeof api>;
let push: MemoryPushSender;
let ids: Record<string, string>;
let ale: string, murilo: string, head: string, diretor: string;

const LIMITE = 20 * 1024 * 1024;
const pdf = (tamanho = 2048) => {
  const b = Buffer.alloc(tamanho, 0x20);
  b.write('%PDF-1.7\n', 'latin1');
  return b;
};
const MP4 = Buffer.from('\0\0\0\x18ftypisom\0\0\0\0', 'binary');
const HEIC = Buffer.from('\0\0\0\x18ftypheic\0\0\0\0', 'binary');
const arquivos = () => readdirSync(process.env.MEDIA_DIR!).length;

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

type Anexo = {
  tipo: string;
  nome: string;
  bytes: number;
  largura: number | null;
  altura: number | null;
  mini: boolean;
};
type Canal = {
  id: string;
  kind: string;
  unread: number;
  lastMessage: { text: string; kind: string | null } | null;
};
const canais = async (cookie: string) =>
  (await h.get('/api/chat/channels', cookie)).body as Canal[];
const geral = async (cookie: string) => (await canais(cookie)).find((c) => c.kind === 'GENERAL')!;
const canal = async (cookie: string, id: string) =>
  (await canais(cookie)).find((c) => c.id === id)!;
const dmCom = async (cookie: string, outro: string) =>
  (await h.post('/api/chat/dm', { userId: outro }, cookie)).body.id as string;
const ler = async (cookie: string, id: string) =>
  (await h.get(`/api/chat/channels/${id}/messages`, cookie)).body.messages as {
    id: number;
    body: string;
    lead: { id: string } | null;
    anexo: Anexo | null;
  }[];

type Envio = {
  arquivo?: Buffer;
  nome?: string;
  mini?: Buffer;
  campos?: Record<string, string>;
  tipo?: string;
};
const FOTO: Envio = {
  arquivo: webpComExif(),
  nome: 'print.webp',
  campos: { largura: '1280', altura: '720' },
};
function anexar(cookie: string, canalId: string, e: Envio, requestKey: string = randomUUID()) {
  const r = request(app.getHttpServer())
    .post(`/api/chat/channels/${canalId}/anexos`)
    .set('Origin', ORIGIN)
    .set('Cookie', cookie)
    .field({ requestKey, ...(e.nome ? { nome: e.nome } : {}), ...e.campos });
  if (e.arquivo)
    r.attach('arquivo', e.arquivo, { filename: 'arquivo', contentType: e.tipo ?? 'image/jpeg' });
  if (e.mini) r.attach('mini', e.mini, { filename: 'mini', contentType: 'image/webp' });
  return r;
}
const enviada = async (cookie: string, canalId: string, e: Envio) => {
  const r = await anexar(cookie, canalId, e);
  expect(r.status, r.text).toBe(201);
  return r.body.id as number;
};
const abrir = (cookie: string, id: number | string, mini = false) =>
  request(app.getHttpServer())
    .get(`/api/chat/anexos/${id}${mini ? '/mini' : ''}`)
    .set('Origin', ORIGIN)
    .set('Cookie', cookie)
    .buffer(true)
    .parse((res, cb) => {
      const partes: Buffer[] = [];
      res.on('data', (c: Buffer) => partes.push(c));
      res.on('end', () => cb(null, Buffer.concat(partes)));
    });

describe('enviar', () => {
  it('foto com texto e menção: uma mensagem, com as medidas, e a foto sai sem a localização', async () => {
    const lead = await h.post(
      '/api/leads',
      { name: 'Maria Chat', instagram: '@chat.lead', incomeBand: 'R8_15K', source: 'BIO' },
      ale,
    );
    const g = await geral(ale);
    const id = await enviada(ale, g.id, {
      arquivo: jpegComExif(),
      mini: webpComExif(),
      nome: 'Conversa com a “João”.jpg',
      campos: { body: '  olha o print  ', leadId: lead.body.id, largura: '1080', altura: '2400' },
    });
    const [m] = await ler(murilo, g.id);
    expect(m).toMatchObject({
      id,
      body: 'olha o print',
      lead: { id: lead.body.id },
      anexo: {
        tipo: 'FOTO',
        nome: 'Conversa com a “João”.jpg',
        bytes: expect.any(Number),
        largura: 1080,
        altura: 2400,
        mini: true,
      },
    });
    expect(JSON.stringify(m)).not.toMatch(/chave|mime/i);
    const foto = await abrir(murilo, id);
    expect(foto.status).toBe(200);
    const bin = (foto.body as Buffer).toString('latin1');
    expect(bin).toContain('dados-da-imagem');
    expect(bin).not.toMatch(/GPS|IPTC/);
    expect(((await abrir(murilo, id, true)).body as Buffer).toString('latin1')).not.toMatch(/GPS/);
  });

  it('PDF sem texto vale; mensagem de texto continua sem arquivo', async () => {
    const g = await geral(ale);
    await enviada(ale, g.id, { arquivo: pdf(), nome: 'Proposta.pdf', tipo: 'application/pdf' });
    await h.post(`/api/chat/channels/${g.id}/messages`, { body: 'oi' }, ale);
    expect((await ler(murilo, g.id)).map((m) => [m.body, m.anexo])).toEqual([
      [
        '',
        {
          tipo: 'PDF',
          nome: 'Proposta.pdf',
          bytes: 2048,
          largura: null,
          altura: null,
          mini: false,
        },
      ],
      ['oi', null],
    ]);
  });

  it('avisa como mensagem normal: não lida e um push sem o texto nem o nome do arquivo', async () => {
    await h.post(
      '/api/push/subscriptions',
      { endpoint: 'https://push.test/murilo', keys: { p256dh: 'p', auth: 'a' } },
      murilo,
    );
    const g = await geral(ale);
    await enviada(ale, g.id, { ...FOTO, campos: { ...FOTO.campos, body: 'segredo' } });
    expect(push.sent).toHaveLength(1);
    expect(push.sent[0]!.payload).toMatchObject({ title: 'Nova mensagem no Chat', url: '/chat' });
    expect(JSON.stringify(push.sent)).not.toMatch(/segredo|print/);
    expect((await canal(murilo, g.id)).unread).toBe(1);
    expect((await canal(ale, g.id)).unread).toBe(0);
  });

  it('quem não lê a conversa recebe 404 e nada é guardado', async () => {
    const dm = await dmCom(ale, ids.murilo!);
    const antes = arquivos();
    for (const c of [head, diretor]) expect((await anexar(c, dm, FOTO)).status).toBe(404);
    expect((await anexar(ale, randomUUID(), FOTO)).status).toBe(404);
    expect((await anexar(ale, 'abc', FOTO)).status).toBe(404);
    expect(arquivos()).toBe(antes);
  });

  it('o tipo vem dos bytes, nunca do nome: PDF chamado .jpg entra como PDF', async () => {
    const g = await geral(ale);
    await enviada(ale, g.id, { arquivo: pdf(), nome: 'foto.jpg', tipo: 'image/jpeg' });
    expect((await ler(ale, g.id))[0]!.anexo).toMatchObject({ tipo: 'PDF', nome: 'foto.pdf' });
  });

  it('vídeo e outros tipos são recusados com a frase da tela (415) e nada fica guardado', async () => {
    const g = await geral(ale);
    const antes = arquivos();
    const video = await anexar(ale, g.id, { arquivo: MP4, nome: 'reuniao.mp4' });
    expect([video.status, video.body.message]).toEqual([
      415,
      'Vídeo vai pelo link do Google Drive. Cole o link na mensagem.',
    ]);
    for (const b of [
      HEIC,
      Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script/></svg>'),
      Buffer.from('PK\x03\x04planilha'),
      Buffer.alloc(0),
    ]) {
      const r = await anexar(ale, g.id, { ...FOTO, arquivo: b });
      expect([r.status, r.body.message]).toEqual([
        415,
        'Esse arquivo não dá para enviar. Mande foto ou PDF.',
      ]);
    }
    expect(await ler(ale, g.id)).toEqual([]);
    expect(arquivos()).toBe(antes);
  });

  it('20 MB passa; um byte acima é 413', async () => {
    const g = await geral(ale);
    await enviada(ale, g.id, { arquivo: pdf(LIMITE), nome: 'grande.pdf' });
    const r = await anexar(ale, g.id, { arquivo: pdf(LIMITE + 1), nome: 'maior.pdf' });
    expect([r.status, r.body.message]).toEqual([413, 'O arquivo passou de 20 MB.']);
    expect(await ler(ale, g.id)).toHaveLength(1);
  });

  it('pedido incompleto ou inválido é 400', async () => {
    const g = await geral(ale);
    const ruins: [string, Envio, string?][] = [
      ['sem arquivo', { campos: FOTO.campos }],
      ['foto sem medidas', { arquivo: webpComExif() }],
      ['medida zero', { arquivo: webpComExif(), campos: { largura: '0', altura: '10' } }],
      ['texto comprido', { ...FOTO, campos: { ...FOTO.campos, body: 'x'.repeat(2001) } }],
      ['campo desconhecido', { ...FOTO, campos: { ...FOTO.campos, authorId: ids.murilo! } }],
      ['lead que não existe', { ...FOTO, campos: { ...FOTO.campos, leadId: randomUUID() } }],
      ['miniatura que não é foto', { ...FOTO, mini: pdf() }],
      [
        'miniatura enorme',
        { ...FOTO, mini: Buffer.concat([webpComExif(), Buffer.alloc(600_000)]) },
      ],
      ['número do envio inválido', FOTO, 'abc'],
    ];
    const antes = arquivos();
    for (const [nome, e, chave] of ruins)
      expect((await anexar(ale, g.id, e, chave)).status, nome).toBe(400);
    expect(await ler(ale, g.id)).toEqual([]);
    expect(arquivos()).toBe(antes);
  });

  it('o nome é limpo e ganha a extensão do que o arquivo é', async () => {
    const g = await geral(ale);
    const casos: [string | undefined, Buffer, string][] = [
      ['IMG_1234.HEIC', webpComExif(), 'IMG_1234.webp'],
      ['foto.JPEG', jpegComExif(), 'foto.JPEG'],
      ['../../etc/passwd', pdf(), 'passwd.pdf'],
      ['C:\\Users\\ana\\a"b\r\n.pdf', pdf(), 'a"b.pdf'],
      [undefined, pngComTexto(), 'foto.png'],
      ['   ', pdf(), 'arquivo.pdf'],
      ['v1.2 final', pdf(), 'v1.2 final.pdf'],
      [`${'é'.repeat(300)}.pdf`, pdf(), `${'é'.repeat(196)}.pdf`],
    ];
    for (const [nome, arquivo, esperado] of casos) {
      await enviada(ale, g.id, { ...FOTO, arquivo, nome });
      expect((await ler(ale, g.id)).at(-1)!.anexo!.nome).toBe(esperado);
    }
  });

  it('60 arquivos por hora por pessoa; depois, 429 com a frase', async () => {
    const g = await geral(ale);
    await owner`
      insert into chat_messages (channel_id, author_id, body, created_at, anexo_tipo, anexo_mime, anexo_bytes, anexo_nome, anexo_chave)
      select ${g.id}, ${ids.ale!}, '', now() - case when n <= 59 then interval '59 minutes' else interval '61 minutes' end,
        'PDF', 'application/pdf', 10, 'a.pdf', gen_random_uuid() from generate_series(1, 70) n`;
    await enviada(ale, g.id, FOTO);
    const r = await anexar(ale, g.id, FOTO);
    expect([r.status, r.body.message]).toEqual([
      429,
      'Foram 60 arquivos na última hora. Tente de novo daqui a pouco.',
    ]);
    await enviada(murilo, g.id, FOTO);
  });
});

describe('"Tentar de novo" não duplica', () => {
  it('o mesmo envio de novo devolve a mesma mensagem, sem outro push e sem arquivo sobrando', async () => {
    await h.post(
      '/api/push/subscriptions',
      { endpoint: 'https://push.test/murilo', keys: { p256dh: 'p', auth: 'a' } },
      murilo,
    );
    const g = await geral(ale);
    const chave = randomUUID();
    const antes = arquivos();
    const r = await Promise.all(
      [1, 2].map(() => anexar(ale, g.id, { ...FOTO, mini: webpComExif() }, chave)),
    );
    const de_novo = await anexar(ale, g.id, { ...FOTO, mini: webpComExif() }, chave);
    expect(new Set([...r, de_novo].map((x) => x.body.id)).size).toBe(1);
    expect([...r, de_novo].map((x) => x.status)).toEqual([201, 201, 201]);
    expect(await ler(ale, g.id)).toHaveLength(1);
    expect(push.sent).toHaveLength(1);
    expect(arquivos()).toBe(antes + 2);
    // A mesma chave de outra pessoa é outro envio.
    await anexar(murilo, g.id, FOTO, chave);
    expect(await ler(ale, g.id)).toHaveLength(2);
  });

  it('vale também para o texto; a chave usada em outra conversa é 400', async () => {
    const g = await geral(ale);
    const dm = await dmCom(ale, ids.murilo!);
    const requestKey = randomUUID();
    const a = await h.post(`/api/chat/channels/${g.id}/messages`, { body: 'oi', requestKey }, ale);
    const b = await h.post(`/api/chat/channels/${g.id}/messages`, { body: 'oi', requestKey }, ale);
    expect([a.status, b.status, b.body.id]).toEqual([201, 201, a.body.id]);
    expect(await ler(ale, g.id)).toHaveLength(1);
    const outra = await h.post(
      `/api/chat/channels/${dm}/messages`,
      { body: 'oi', requestKey },
      ale,
    );
    expect(outra.status).toBe(400);
    expect(
      (await h.post(`/api/chat/channels/${g.id}/messages`, { body: 'oi', requestKey: 'x' }, ale))
        .status,
    ).toBe(400);
  });
});

describe('abrir', () => {
  it('a foto abre na tela e o PDF baixa, com o nome certo só no cabeçalho', async () => {
    const g = await geral(ale);
    const f = await enviada(ale, g.id, { ...FOTO, nome: 'ação “1”.webp' });
    const p = await enviada(ale, g.id, { arquivo: pdf(), nome: `José's "proposta".pdf` });
    const foto = await abrir(murilo, f);
    expect(foto.headers).toMatchObject({
      'content-type': 'image/webp',
      'x-content-type-options': 'nosniff',
      'cache-control': 'private, max-age=86400',
    });
    expect(foto.headers.vary).toMatch(/cookie/i);
    expect(foto.headers['content-disposition']).toBe(
      `inline; filename*=UTF-8''a%C3%A7%C3%A3o%20%E2%80%9C1%E2%80%9D.webp`,
    );
    const doc = await abrir(murilo, p);
    expect(doc.headers['content-type']).toBe('application/pdf');
    expect(doc.headers['content-length']).toBe('2048');
    expect(doc.headers['content-disposition']).toBe(
      `attachment; filename*=UTF-8''Jos%C3%A9%27s%20%22proposta%22.pdf`,
    );
  });

  it('sem miniatura, o endereço dela devolve a foto', async () => {
    const id = await enviada(ale, (await geral(ale)).id, FOTO);
    expect((await abrir(ale, id, true)).body).toEqual((await abrir(ale, id)).body);
  });

  it('só quem lê a conversa: privada é 404 até para a Diretoria; sem login é 401', async () => {
    const dm = await dmCom(ale, ids.murilo!);
    const id = await enviada(ale, dm, { ...FOTO, mini: webpComExif() });
    for (const c of [ale, murilo]) expect((await abrir(c, id)).status).toBe(200);
    for (const c of [head, diretor])
      for (const mini of [false, true]) expect((await abrir(c, id, mini)).status).toBe(404);
    expect((await h.get(`/api/chat/anexos/${id}`)).status).toBe(401);
    const texto = (await h.post(`/api/chat/channels/${dm}/messages`, { body: 'oi' }, ale)).body.id;
    for (const ruim of [texto, 'abc', '0', '999999999'])
      expect((await abrir(ale, ruim)).status, String(ruim)).toBe(404);
  });

  it('arquivo que sumiu do servidor é 404, não erro', async () => {
    const id = await enviada(ale, (await geral(ale)).id, FOTO);
    await owner`update chat_messages set anexo_chave = gen_random_uuid() where id = ${id}`;
    expect((await abrir(ale, id)).status).toBe(404);
  });
});

describe('editar e apagar', () => {
  it('editar muda só a legenda, que pode sair; a de texto continua precisando de texto', async () => {
    const g = await geral(ale);
    const id = await enviada(ale, g.id, { ...FOTO, campos: { ...FOTO.campos, body: 'legenda' } });
    const editar = (m: number, body: string) =>
      h.patch(`/api/chat/messages/${m}`, { body, leadId: null }, ale);
    expect((await editar(id, '')).status).toBe(200);
    expect((await ler(murilo, g.id))[0]).toMatchObject({ body: '', anexo: { nome: 'print.webp' } });
    expect((await editar(id, 'outra')).status).toBe(200);
    const texto = (await h.post(`/api/chat/channels/${g.id}/messages`, { body: 'oi' }, ale)).body
      .id;
    expect((await editar(texto, '  ')).status).toBe(400);
  });

  it('apagar leva o arquivo: 404 na hora e o volume fica limpo quando o worker roda', async () => {
    const g = await geral(ale);
    const antes = arquivos();
    const id = await enviada(ale, g.id, { ...FOTO, mini: webpComExif() });
    expect(arquivos()).toBe(antes + 2);
    expect((await h.del(`/api/chat/messages/${id}`, {}, head)).status).toBe(200);
    for (const mini of [false, true]) expect((await abrir(murilo, id, mini)).status).toBe(404);
    expect(await rodarWorkerDeMidia(app)).toBe(2);
    expect(arquivos()).toBe(antes);
  });

  it('a auditoria guarda o tipo e o tamanho, nunca o nome nem o texto; abrir não audita', async () => {
    const g = await geral(ale);
    const id = await enviada(ale, g.id, {
      arquivo: pdf(),
      nome: 'Contrato da Maria.pdf',
      campos: { body: 'telefone 98765' },
    });
    await abrir(murilo, id);
    await h.del(`/api/chat/messages/${id}`, {}, ale);
    const linhas = await owner<{ action: string; entity_id: string; data: unknown }[]>`
      select action, entity_id, data from audit_log where action like 'chat.%' order by id`;
    expect(linhas.map((l) => ({ ...l }))).toEqual([
      {
        action: 'chat.file.sent',
        entity_id: String(id),
        data: { kind: 'GENERAL', file: 'PDF', bytes: 2048 },
      },
      {
        action: 'chat.message.deleted',
        entity_id: String(id),
        data: { kind: 'GENERAL', own: true, file: 'PDF', bytes: 2048 },
      },
    ]);
    const tudo = await owner<{ t: string }[]>`select audit_log::text as t from audit_log`;
    expect(tudo.map((l) => l.t).join()).not.toMatch(/Contrato|98765/);
  });
});

describe('prévia na lista de conversas', () => {
  const DRIVE = 'https://drive.google.com/file/d/1AbC_dEf-GhIjKlMnOp/view?usp=sharing';
  it('diz o que é quando não há texto, e mostra o texto quando há', async () => {
    const g = await geral(ale);
    const previa = async () => (await canal(murilo, g.id)).lastMessage;
    const texto = (body: string) => h.post(`/api/chat/channels/${g.id}/messages`, { body }, ale);
    await texto('só  texto');
    expect(await previa()).toMatchObject({ kind: null, text: 'só texto' });
    await enviada(ale, g.id, FOTO);
    expect(await previa()).toMatchObject({ kind: 'FOTO', text: 'Foto' });
    await enviada(ale, g.id, { ...FOTO, campos: { ...FOTO.campos, body: 'olha isso' } });
    expect(await previa()).toMatchObject({ kind: 'FOTO', text: 'olha isso' });
    await enviada(ale, g.id, { arquivo: pdf(), nome: 'Contrato.pdf' });
    expect(await previa()).toMatchObject({ kind: 'PDF', text: 'PDF' });
    await texto(DRIVE);
    expect(await previa()).toMatchObject({ kind: 'DRIVE', text: 'Google Drive' });
    await texto(`gravação de ontem ${DRIVE}\nvejam`);
    expect(await previa()).toMatchObject({ kind: 'DRIVE', text: 'gravação de ontem vejam' });
    await texto(`${'a'.repeat(300)} ${DRIVE}`);
    expect((await previa())!.text).toBe(`${'a'.repeat(119)}…`);
  });
});
