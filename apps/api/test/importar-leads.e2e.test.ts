import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import ExcelJS from 'exceljs';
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
      [
        'descricao',
        'email',
        'erros',
        'instagram',
        'linha',
        'nome',
        'renda',
        'situacao',
        'telefone',
      ].sort(),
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

// Respostas do Igor (01/12): 1C (a liderança escolhe o SDR da lista; o SDR importa para si), 3A (uma origem para a lista
// toda), 4A (contato que já existe é pulado e aparece no fim), 5A (entra no Hoje do SDR), 6B (a renda, se vier).
const IMPORTAR = '/api/leads/import';
const importados = () =>
  owner<
    {
      name: string;
      sdr_id: string;
      income_band: string;
      tier: string;
      source: string;
      source_other: string | null;
      key: string;
      summary: string | null;
      instagram: string | null;
      com_email: boolean;
      hoje: boolean;
    }[]
  >`select l.name, l.sdr_id, l.income_band, l.tier, l.source, l.source_other, s.key, l.summary, l.instagram,
      l.email_bidx is not null as com_email,
      l.next_contact_at >= now() and (l.next_contact_at at time zone 'America/Sao_Paulo')::date
        = (now() at time zone 'America/Sao_Paulo')::date as hoje
    from leads l join pipeline_stages s on s.id = l.stage_id
    where l.name not in ('Lead da Ale', 'Lead do Murilo') order by l.name`;
const id = async (email: string) =>
  (await owner<{ id: string }[]>`select id from "user" where email = ${email}`)[0]!.id;

describe('importar', () => {
  it('o SDR importa para si: novos entram, o repetido é pulado e ninguém recebe aviso', async () => {
    const r = await h.post(
      IMPORTAR,
      {
        texto:
          'Nome,Telefone,Instagram,E-mail,Descrição\n' +
          'Maria Nova,11977776666,maria.nova,maria@exemplo.com,Quer investir\n' +
          'Repete a Ale,(11) 98888-7777,,,\n' +
          'Sem Fone,,,,\n',
        source: 'BIO',
      },
      ale,
    );
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(r.body).toEqual(expect.objectContaining({ criados: 1, jaNoCrm: 1, comErro: 1 }));
    expect(
      r.body.linhas.map((l: { linha: number; situacao: string }) => [l.linha, l.situacao]),
    ).toEqual([
      [2, 'CRIADO'],
      [3, 'JA_NO_CRM'],
      [4, 'ERRO'],
    ]);
    expect(await importados()).toEqual([
      {
        name: 'Maria Nova',
        sdr_id: await id('ale@npac.com.br'),
        income_band: 'DESCOBRINDO',
        tier: 'DESCOBRINDO',
        source: 'BIO',
        source_other: null,
        key: 'SONDAGEM',
        summary: 'Quer investir',
        instagram: 'maria.nova',
        com_email: true,
        hoje: true,
      },
    ]);
    const [t] = await owner<{ kind: string }[]>`
      select kind from lead_timeline where lead_id = (select id from leads where name = 'Maria Nova')`;
    expect(t!.kind).toBe('lead.imported');
    expect((await owner`select 1 from notifications`).length).toBe(0);
  });

  it('a liderança importa para o SDR escolhido, com a renda da lista, sem um aviso por lead', async () => {
    const r = await h.post(
      IMPORTAR,
      {
        texto: 'Nome;Telefone;Renda\nBia Lima;11977775555;10 mil\nCaio Reis;11977774444;\n',
        sdrId: await id('murilo@npac.com.br'),
        source: 'OUTRO',
        sourceOther: 'Evento de novembro',
      },
      head,
    );
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(r.body.criados).toBe(2);
    const linhas = await importados();
    expect(linhas.map((l) => [l.name, l.income_band, l.tier, l.source, l.source_other])).toEqual([
      ['Bia Lima', 'R8_15K', 'P1', 'OUTRO', 'Evento de novembro'],
      ['Caio Reis', 'DESCOBRINDO', 'DESCOBRINDO', 'OUTRO', 'Evento de novembro'],
    ]);
    expect(new Set(linhas.map((l) => l.sdr_id))).toEqual(new Set([await id('murilo@npac.com.br')]));
    expect((await owner`select 1 from notifications`).length).toBe(0);
    const [a] = await owner<{ data: Record<string, unknown> }[]>`
      select data from audit_log where action = 'lead.import' order by id desc limit 1`;
    expect(a!.data).toEqual({ criados: 2, jaNoCrm: 0, comErro: 0 });
  });

  it('importar a mesma lista de novo não duplica', async () => {
    const corpo = { texto: 'Maria Nova;11977776666', source: 'BIO' };
    expect((await h.post(IMPORTAR, corpo, ale)).body.criados).toBe(1);
    const r = await h.post(IMPORTAR, corpo, ale);
    expect(r.body).toEqual(expect.objectContaining({ criados: 0, jaNoCrm: 1 }));
    expect(await leads()).toBe(3);
  });

  it('regras: liderança escolhe o SDR, SDR só para si, origem obrigatória, closer não importa', async () => {
    const texto = 'Maria Nova;11977776666';
    const semSdr = await h.post(IMPORTAR, { texto, source: 'BIO' }, head);
    expect(semSdr.status).toBe(400);
    expect(semSdr.body.message).toBe('Escolha o SDR responsável');
    const outro = await h.post(
      IMPORTAR,
      { texto, source: 'BIO', sdrId: await id('murilo@npac.com.br') },
      ale,
    );
    expect(outro.status).toBe(403);
    expect((await h.post(IMPORTAR, { texto }, ale)).status).toBe(400);
    const outroSemTexto = await h.post(IMPORTAR, { texto, source: 'OUTRO' }, ale);
    expect(outroSemTexto.status).toBe(400);
    expect(outroSemTexto.body.message).toBe('Escreva qual é a origem');
    expect((await h.post(IMPORTAR, { texto, source: 'BIO' }, sonia)).status).toBe(403);
    expect(await leads()).toBe(2);
  });
});

// 2A (Igor, 01/12): "pode ser CSV ou modelo Excel". O .xlsx vira texto na API (a tela não carrega leitor de Excel) e o
// resto segue igual; o modelo já vem com as colunas e a lista de rendas.
describe('planilha do Excel', () => {
  const xlsx = async (linhas: unknown[][]) => {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Leads');
    for (const l of linhas) ws.addRow(l);
    return Buffer.from(await wb.xlsx.writeBuffer()).toString('base64');
  };

  it('converte o .xlsx em texto que a prévia lê', async () => {
    const arquivo = await xlsx([
      ['Nome', 'Telefone', 'Renda', 'Descrição'],
      ['Maria Nova', 11977776666, '10 mil', 'Disse "quero" no direct'],
      ['Repete a Ale', '(11) 98888-7777', null, null],
    ]);
    const r = await h.post('/api/leads/import/planilha', { arquivo }, ale);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const previa = await h.post(PREVIA, { texto: r.body.texto }, ale);
    expect(previa.body).toEqual(expect.objectContaining({ novos: 1, jaNoCrm: 1, comErro: 0 }));
    expect(previa.body.linhas[0]).toEqual(
      expect.objectContaining({
        nome: 'Maria Nova',
        telefone: '+5511977776666',
        renda: 'R8_15K',
        descricao: 'Disse "quero" no direct',
      }),
    );
  });

  it('arquivo que não é Excel volta com a frase', async () => {
    const r = await h.post(
      '/api/leads/import/planilha',
      { arquivo: Buffer.from('não sou planilha').toString('base64') },
      ale,
    );
    expect(r.status).toBe(400);
    expect(r.body.message).toBe(
      'Não foi possível ler a planilha. Salve em Excel (.xlsx) ou CSV e tente de novo.',
    );
  });

  it('o modelo vem com as colunas e a renda em lista', async () => {
    const res = await h
      .get('/api/leads/import/modelo', ale)
      .buffer(true)
      .parse((r, cb) => {
        const partes: Buffer[] = [];
        r.on('data', (c: Buffer) => partes.push(c));
        r.on('end', () => cb(null, Buffer.concat(partes)));
      });
    expect(res.status).toBe(200);
    expect(String(res.headers['content-type'])).toContain('spreadsheetml');
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(res.body as unknown as ArrayBuffer);
    const ws = wb.getWorksheet('Leads')!;
    expect((ws.getRow(1).values as unknown[]).slice(1)).toEqual([
      'Nome',
      'Telefone',
      'Instagram',
      'E-mail',
      'Renda',
      'Descrição',
    ]);
    expect(ws.getCell('E2').dataValidation?.type).toBe('list');
    expect((await h.get('/api/leads/import/modelo', sonia)).status).toBe(403);

    // Igor, 02/12: "colocar a planilha de exemplo". O exemplo fica em aba própria: a importação só lê a "Leads".
    const exemplo = wb.getWorksheet('Exemplo')!;
    const linhas = [1, 2, 3, 4].map((n) =>
      [1, 2, 3, 4, 5, 6].map((c) => exemplo.getRow(n).getCell(c).text),
    );
    expect(linhas[0]).toEqual((ws.getRow(1).values as unknown[]).slice(1));
    const previa = await h.post(PREVIA, { texto: linhas.map((l) => l.join('\t')).join('\n') }, ale);
    expect(previa.body).toEqual(expect.objectContaining({ novos: 3, jaNoCrm: 0, comErro: 0 }));
    const lido = await h.post(
      '/api/leads/import/planilha',
      { arquivo: (res.body as Buffer).toString('base64') },
      ale,
    );
    expect(lido.status).toBe(200);
    expect(lido.body.texto).toContain('Nome');
    expect(lido.body.texto).not.toContain(linhas[1]![0]);
  });
});
