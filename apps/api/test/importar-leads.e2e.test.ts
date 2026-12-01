import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { api, closeTestApp, createTestApp, owner, resetAuthState } from './helpers.js';

// NPAC-94 (Igor, 01/12/2026): importar leads em lote, "o mais importante nome e telefone apenas". Parte 2: a prévia lê
// a lista e diz, linha a linha, o que é novo, o que já está no CRM (sem dizer de quem) e o que tem erro. Não grava nada.
let app: NestFastifyApplication, h: ReturnType<typeof api>;
let ale: string, murilo: string, head: string, sonia: string;
const PREVIA = '/api/leads/import/preview';

beforeAll(async () => {
  app = await createTestApp();
  h = api(app);
});
afterAll(async () => closeTestApp(app));
beforeEach(async () => {
  await resetAuthState();
  await owner`truncate lgpd_requests, chat_reads, chat_messages, chat_members, payments, deals, lead_notes, lead_tasks, notifications, lead_timeline, meeting_reminders_sent, meeting_confirmations, meetings, form_responses, sdr_sale_marks, leads`;
  ale = await h.signIn('ale@npac.com.br');
  murilo = await h.signIn('murilo@npac.com.br');
  head = await h.signIn('ronaldo@npac.com.br');
  sonia = await h.signIn('sonia@npac.com.br');
  // Um lead da Ale e um do Murilo já no CRM.
  for (const [cookie, body] of [
    [ale, { name: 'Lead da Ale', phone: '11988887777' }],
    [murilo, { name: 'Lead do Murilo', instagram: '@ja.tem', email: 'ja@tem.com' }],
  ] as const) {
    const r = await h.post('/api/leads', { ...body, incomeBand: 'R8_15K', source: 'BIO' }, cookie);
    expect(r.status, JSON.stringify(r.body)).toBe(201);
  }
});

const leads = async () =>
  (await owner<{ n: number }[]>`select count(*)::int as n from leads`)[0]!.n;

describe('prévia da importação', () => {
  it('separa novos, já no CRM e com erro, sem gravar nada', async () => {
    const r = await h.post(
      PREVIA,
      { texto: 'Nome,Telefone\nMaria Nova,11977776666\nRepete a Ale,(11) 98888-7777\nSem Fone,\n' },
      ale,
    );
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body).toEqual(
      expect.objectContaining({
        semTitulos: false,
        colunas: { nome: 'Nome', telefone: 'Telefone' },
        colunasIgnoradas: [],
        total: 3,
        novos: 1,
        jaNoCrm: 1,
        comErro: 1,
      }),
    );
    expect(
      r.body.linhas.map((l: { linha: number; situacao: string }) => [l.linha, l.situacao]),
    ).toEqual([
      [2, 'NOVO'],
      [3, 'JA_NO_CRM'],
      [4, 'ERRO'],
    ]);
    expect(r.body.linhas[2].erros).toEqual(['Falta o telefone']);
    expect(await leads()).toBe(2);
  });

  it('acha o contato no lead de outro SDR sem dizer de quem é', async () => {
    const r = await h.post(
      PREVIA,
      {
        texto:
          'Nome,Instagram,E-mail\nPessoa Um,ja.tem,\nPessoa Dois,outra.pessoa,JA@tem.com\nPessoa Três,nova,\n',
      },
      ale,
    );
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.linhas.map((l: { situacao: string }) => l.situacao)).toEqual([
      'JA_NO_CRM',
      'JA_NO_CRM',
      'NOVO',
    ]);
    // Só o que a pessoa colou: nada do lead que já existe (dono, nome, id).
    expect(Object.keys(r.body.linhas[0]).sort()).toEqual(
      ['descricao', 'email', 'erros', 'instagram', 'linha', 'nome', 'situacao', 'telefone'].sort(),
    );
    expect(JSON.stringify(r.body)).not.toMatch(/Murilo|Lead do Murilo/);
  });

  it('a liderança também vê a prévia', async () => {
    const r = await h.post(PREVIA, { texto: 'Maria Nova;11977776666' }, head);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body).toEqual(expect.objectContaining({ semTitulos: true, novos: 1 }));
  });

  it('o closer não cadastra lead, então não importa', async () => {
    expect((await h.post(PREVIA, { texto: 'Maria Nova;11977776666' }, sonia)).status).toBe(403);
  });

  it('lista que não dá para ler volta com a frase do erro', async () => {
    const r = await h.post(PREVIA, { texto: 'Telefone,Cidade\n11977776666,Recife' }, ale);
    expect(r.status).toBe(400);
    expect(r.body.message).toBe('A lista precisa de uma coluna "Nome".');
  });

  it('aceita lista maior que 1 MB (o limite padrão das outras rotas)', async () => {
    const descricao = 'x'.repeat(900);
    const linhas = Array.from(
      { length: 1500 },
      (_, i) => `Pessoa ${i},119${String(70000000 + i).padStart(8, '0')},${descricao}`,
    );
    const texto = ['Nome,Telefone,Descrição', ...linhas].join('\n');
    expect(texto.length).toBeGreaterThan(1024 * 1024);
    const r = await h.post(PREVIA, { texto }, head);
    expect(r.status, JSON.stringify(r.body).slice(0, 300)).toBe(200);
    expect(r.body.novos).toBe(1500);
  });
});
