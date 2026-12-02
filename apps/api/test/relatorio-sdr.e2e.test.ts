import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import ExcelJS from 'exceljs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { api, closeTestApp, createTestApp, owner, resetAuthState } from './helpers.js';

// NPAC-95 (Igor, 01/12/2026, "1A, 2A, 3A, 4A, 5B"): relatório do SDR em Excel, em blocos, com a aba "Conferência dos
// ganhos" para pagar sem erro. Os números têm de ser os da tela de Relatórios.
let app: NestFastifyApplication, h: ReturnType<typeof api>;
let ale: string, head: string, sonia: string;
const ids: Record<string, string> = {};
const lead: Record<string, string> = {};
let bonusCents = 0;
const ROTA = '/api/reports/sdr-xlsx';
const dia = (d: Date) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(d);
const periodo = {
  period: 'RANGE',
  from: dia(new Date(Date.now() - 86_400_000)),
  to: dia(new Date()),
};

type Linha = unknown[];
async function planilha(cookie: string, body: object) {
  const res = await h
    .post(ROTA, body, cookie)
    .buffer(true)
    .parse((r, cb) => {
      const partes: Buffer[] = [];
      r.on('data', (c: Buffer) => partes.push(c));
      r.on('end', () => cb(null, Buffer.concat(partes)));
    });
  if (res.status !== 200) return { status: res.status, abas: {} as Record<string, Linha[]> };
  // `CAPTURAS=<pasta>`: grava a planilha (dados fictícios do teste) para abrir no Excel e conferir o visual.
  if (process.env.CAPTURAS) {
    const nome = /filename="([^"]+)"/.exec(String(res.headers['content-disposition']))?.[1];
    if (nome) writeFileSync(join(process.env.CAPTURAS, nome), res.body as Buffer);
  }
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(res.body as unknown as ArrayBuffer);
  const abas: Record<string, Linha[]> = {};
  wb.eachSheet((ws) => {
    const linhas: Linha[] = [];
    ws.eachRow({ includeEmpty: false }, (row) =>
      linhas.push((row.values as unknown[]).slice(1).map((v) => (v === undefined ? null : v))),
    );
    abas[ws.name] = linhas;
  });
  return { status: res.status, type: String(res.headers['content-type']), abas };
}
const linha = (linhas: Linha[], rotulo: string) => {
  const l = linhas.find((r) => r[0] === rotulo);
  if (!l) throw new Error(`sem a linha "${rotulo}"`);
  return l;
};
const temTexto = (linhas: Linha[], texto: string) =>
  linhas.some((r) => r.some((c) => typeof c === 'string' && c.includes(texto)));

beforeAll(async () => {
  app = await createTestApp();
  h = api(app);
  await resetAuthState();
  await owner`truncate lgpd_requests, chat_reads, chat_messages, chat_members, payments, deals, lead_notes, lead_tasks, notifications, lead_timeline, meeting_reminders_sent, meeting_confirmations, meetings, form_responses, sdr_sale_marks, leads`;
  ale = await h.signIn('ale@npac.com.br');
  head = await h.signIn('ronaldo@npac.com.br');
  sonia = await h.signIn('sonia@npac.com.br');
  for (const u of await owner<{ id: string; email: string }[]>`select id, email from "user"`)
    ids[u.email.split('@')[0]!] = u.id;

  // Um lead de cada perfil (+ um P1 a mais), todos da Ale.
  const novos: [string, string][] = [
    ['p0', 'R15_50K'],
    ['p1', 'R8_15K'],
    ['p2', 'R5_8K'],
    ['desc', 'DESCOBRINDO'],
    ['p1b', 'R8_15K'],
  ];
  for (const [chave, incomeBand] of novos) {
    const r = await h.post(
      '/api/leads',
      { name: `Relatório ${chave}`, instagram: `@rel.${chave}`, incomeBand, source: 'BIO' },
      ale,
    );
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    lead[chave] = r.body.id;
  }
  const reuniao = (leadId: string, horas: number, origem: string, resultado: string | null) =>
    owner`insert into meetings (lead_id, closer_id, scheduled_at, origin, outcome, outcome_at, created_by)
      values (${leadId}, ${ids.sonia!}, now() + make_interval(mins => ${Math.round(horas * 60)}), ${origem},
        ${resultado}, ${resultado ? owner`now()` : null}, ${ids.ale!})`;
  await reuniao(lead.p0!, -2, 'DIRETO', 'DONE');
  await reuniao(lead.p0!, -0.5, 'DIRETO', 'DONE'); // a 2ª realizada do mesmo lead não conta (NPAC-83)
  await reuniao(lead.p1!, -3, 'FOLLOW', 'NO_SHOW');
  await reuniao(lead.p2!, -4, 'DIRETO', 'RESCHEDULED');
  await reuniao(lead.p1b!, 24, 'DIRETO', null); // pendente
  await owner`insert into meetings (lead_id, closer_id, scheduled_at, origin, created_by, canceled_at)
    values (${lead.p2!}, ${ids.sonia!}, now() + interval '2 hours', 'DIRETO', ${ids.ale!}, now())`;

  // Venda marcada pela Ale (renda extra) e registrada pelo closer com desconto.
  const [produto] = await owner<{ id: string; bonus: number }[]>`
    select id, sdr_bonus_cents as bonus from products
     where closer_id = ${ids.sonia!} and sdr_bonus_cents > 0 and mentoria is null and active order by name limit 1`;
  bonusCents = produto!.bonus;
  const versao = (await h.get(`/api/leads/${lead.p0!}`, ale)).body.version as number;
  const marca = await h.post(
    `/api/leads/${lead.p0!}/sale-mark`,
    { version: versao, productId: produto!.id, method: 'PIX' },
    ale,
  );
  expect(marca.status, JSON.stringify(marca.body)).toBe(201);
  const venda = (leadId: string, total: number, extra: object = {}) =>
    owner`insert into deals ${owner({
      lead_id: leadId,
      product_id: produto!.id,
      product_name: 'Produto',
      catalog_price_cents: 250000,
      closer_id: ids.sonia!,
      sdr_id: ids.ale!,
      total_cents: total,
      method: 'PIX',
      request_key: crypto.randomUUID(),
      created_by: ids.sonia!,
      ...extra,
    })}`;
  await venda(lead.p0!, 200000);
  // Venda registrada sem marcação do SDR: conta como venda, não gera renda extra.
  await venda(lead.p2!, 250000);
  // Venda estornada: não conta como venda; aparece no financeiro como estornada.
  await venda(lead.p1b!, 250000, { reversed_at: new Date(), reversed_by: ids.ronaldo! });
});
afterAll(async () => closeTestApp(app));

describe('relatório do SDR em Excel (liderança, um SDR)', () => {
  it('baixa um .xlsx com o relatório e a conferência dos ganhos', async () => {
    const r = await planilha(head, { ...periodo, sdrId: ids.ale });
    expect(r.status).toBe(200);
    expect(r.type).toContain('spreadsheetml');
    expect(Object.keys(r.abas)).toEqual(['Relatório', 'Conferência dos ganhos']);
    expect(temTexto(r.abas['Relatório']!, 'Relatório do SDR — Ale')).toBe(true);
  });

  it('os números são os mesmos da tela de Relatórios', async () => {
    const tela = (await h.post('/api/reports/search', { ...periodo, sdrId: ids.ale }, head)).body;
    const rel = (await planilha(head, { ...periodo, sdrId: ids.ale })).abas['Relatório']!;
    expect(linha(rel, 'Leads recebidos')[1]).toBe(tela.metrics.leads);
    expect(linha(rel, 'Agendamentos')[1]).toBe(tela.metrics.meetings);
    expect(linha(rel, 'Reuniões realizadas')[1]).toBe(tela.metrics.done);
    expect(linha(rel, 'No-shows')[1]).toBe(tela.metrics.noShow);
    expect(linha(rel, 'Remarcações')[1]).toBe(tela.metrics.rescheduled);
    expect(linha(rel, 'Comparecimento')[1]).toBe(tela.metrics.attendanceBps / 10000);
    expect(tela.metrics).toEqual(
      expect.objectContaining({ leads: 5, meetings: 5, done: 1, noShow: 1, rescheduled: 1 }),
    );
    expect(linha(rel, 'Cancelamentos')[1]).toBe(1);
    expect(linha(rel, 'Pendentes')[1]).toBe(1);
  });

  it('vendas do SDR = a marcada + a registrada sem marcação; a estornada fica de fora (3A)', async () => {
    const rel = (await planilha(head, { ...periodo, sdrId: ids.ale })).abas['Relatório']!;
    expect(linha(rel, 'Vendas')[1]).toBe(2);
    // Vendas por produto: as duas no mesmo produto, as duas já registradas pelo closer.
    const total = rel.filter((l) => l[0] === 'Total' && l[1] === 2);
    expect(total.length).toBeGreaterThan(0);
  });

  it('ganhos: reunião realizada pelo perfil + renda extra = total a receber, igual à conferência', async () => {
    const { abas } = await planilha(head, { ...periodo, sdrId: ids.ale });
    const rel = abas['Relatório']!;
    const tela = (await h.post('/api/reports/search', { ...periodo, sdrId: ids.ale }, head)).body;
    expect(linha(rel, 'Reuniões realizadas P0').slice(1, 4)).toEqual([1, 9, 9]);
    expect(linha(rel, 'Renda extra das vendas').slice(1, 2)).toEqual([1]);
    const totalReceber = linha(rel, 'Total a receber')[3];
    expect(totalReceber).toBe((tela.metrics.meetingValueCents + tela.saleBonus.cents) / 100);
    expect(totalReceber).toBe((900 + bonusCents) / 100);
    // Conferência: soma do que entrou no valor = total a receber.
    const conf = abas['Conferência dos ganhos']!;
    const entrou = conf.filter((l) => l.includes('Sim'));
    const soma = entrou.reduce((a, l) => a + Number(l[l.length - 1]), 0);
    expect(Math.round(soma * 100)).toBe(900 + bonusCents);
    expect(temTexto(conf, '2ª reunião realizada do mesmo lead')).toBe(true);
    expect(temTexto(conf, 'No-show')).toBe(true);
    expect(temTexto(conf, 'sem marcação do SDR')).toBe(true);
  });

  it('perfis com % e conversão de cada perfil (1A, 2A)', async () => {
    const rel = (await planilha(head, { ...periodo, sdrId: ids.ale })).abas['Relatório']!;
    expect(linha(rel, 'P1').slice(1, 3)).toEqual([2, 0.4]);
    expect(linha(rel, 'Descobrindo renda').slice(1, 3)).toEqual([1, 0.2]);
    // Conversão: P0 recebeu 1, agendou 1, fez a reunião 1, comprou 1.
    const conversao = rel.filter((l) => l[0] === 'P0' && l.length >= 8);
    expect(conversao[0]!.slice(1, 8)).toEqual([1, 1, 1, 1, 1, 1, 1]);
  });

  it('financeiro só para a liderança: desconto pelo preço de tabela e venda estornada', async () => {
    const rel = (await planilha(head, { ...periodo, sdrId: ids.ale })).abas['Relatório']!;
    expect(linha(rel, 'Faturamento contratado')[1]).toBe(4500);
    expect(linha(rel, 'Descontos concedidos')[1]).toBe(500);
    expect(linha(rel, 'Vendas estornadas')[1]).toBe(1);
  });
});

describe('relatório do SDR para o próprio SDR', () => {
  it('sai o dele, com os ganhos e sem nenhum valor de venda', async () => {
    const r = await planilha(ale, periodo);
    expect(r.status).toBe(200);
    const rel = r.abas['Relatório']!;
    expect(temTexto(rel, 'Relatório do SDR — Ale')).toBe(true);
    expect(linha(rel, 'Total a receber')[3]).toBe((900 + bonusCents) / 100);
    expect(temTexto(rel, 'Resumo financeiro')).toBe(false);
    expect(temTexto(rel, 'Faturamento')).toBe(false);
  });

  it('pedir o de outro SDR devolve o dele mesmo', async () => {
    const rel = (await planilha(ale, { ...periodo, sdrId: ids.murilo })).abas['Relatório']!;
    expect(temTexto(rel, 'Relatório do SDR — Ale')).toBe(true);
  });

  it('o closer não tira relatório de SDR', async () => {
    expect((await planilha(sonia, periodo)).status).toBe(403);
  });
});

describe('relatório da equipe (5B)', () => {
  it('aba Equipe, uma aba por SDR e a conferência com a coluna SDR', async () => {
    const r = await planilha(head, periodo);
    expect(r.status).toBe(200);
    const nomes = Object.keys(r.abas);
    expect(nomes[0]).toBe('Equipe');
    expect(nomes.at(-1)).toBe('Conferência dos ganhos');
    expect(nomes).toContain('Ale');
    const equipe = r.abas.Equipe!;
    const linhaAle = linha(equipe, 'Ale');
    expect(linhaAle.at(-1)).toBe((900 + bonusCents) / 100);
    expect(linha(r.abas['Conferência dos ganhos']!, 'SDR')).toBeDefined();
  });
});

// Por último: muda os números da Ale (outro lead com reunião realizada e venda).
describe('venda no boleto na conferência (NPAC-96)', () => {
  it('aparece como "Venda no boleto", não entra na renda extra', async () => {
    const r = await h.post(
      '/api/leads',
      { name: 'Relatório boleto', instagram: '@rel.boleto', incomeBand: 'R8_15K', source: 'BIO' },
      ale,
    );
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    await owner`insert into meetings (lead_id, closer_id, scheduled_at, origin, outcome, outcome_at, created_by)
      values (${r.body.id}, ${ids.sonia!}, now() - interval '1 hour', 'DIRETO', 'DONE', now(), ${ids.ale!})`;
    const [produto] = await owner<{ id: string }[]>`
      select id from products
       where closer_id = ${ids.sonia!} and sdr_bonus_cents > 0 and mentoria is null and active order by name limit 1`;
    const versao = (await h.get(`/api/leads/${r.body.id}`, ale)).body.version as number;
    const marca = await h.post(
      `/api/leads/${r.body.id}/sale-mark`,
      { version: versao, productId: produto!.id, method: 'BANK_SLIP' },
      ale,
    );
    expect(marca.status, JSON.stringify(marca.body)).toBe(201);

    const { abas } = await planilha(head, { ...periodo, sdrId: ids.ale });
    expect(linha(abas['Relatório']!, 'Renda extra das vendas').slice(1, 2)).toEqual([1]);
    const conf = abas['Conferência dos ganhos']!;
    const boleto = conf.find((l) => l.includes('Venda no boleto: não gera renda extra'));
    expect(boleto).toBeDefined();
    expect(boleto).toContain('Não');
    expect(Number(boleto!.at(-1))).toBe(0);
  });
});

describe('SDR que é o closer do próprio lead (NPAC-98)', () => {
  it('a reunião conta como realizada, sem valor; a venda aparece sem renda extra', async () => {
    // O Murilo: dois leads em que ele mesmo foi o closer e um com a Sônia de closer.
    const novo = async (instagram: string, closerId: string) => {
      const [l] = await owner<{ id: string }[]>`
        insert into leads (name, instagram, income_band, source, tier, stage_id, sdr_id, closer_id, created_by)
        values (${`Lead ${instagram}`}, ${instagram}, 'R8_15K', 'BIO', 'P1',
          (select id from pipeline_stages where key = 'VENDA'), ${ids.murilo!}, ${closerId}, ${ids.murilo!}) returning id`;
      const [m] = await owner<{ id: string }[]>`
        insert into meetings (lead_id, closer_id, scheduled_at, origin, outcome, outcome_at, created_by)
        values (${l!.id}, ${closerId}, now() - interval '1 hour', 'DIRETO', 'DONE', now(), ${ids.murilo!}) returning id`;
      return { lead: l!.id, reuniao: m!.id };
    };
    const marcada = await novo('proprio.marcada', ids.murilo!);
    const registrada = await novo('proprio.registrada', ids.murilo!);
    const outro = await novo('outro.closer', ids.sonia!);
    const [produto] = await owner<{ id: string }[]>`
      select id from products where sdr_bonus_cents > 0 and mentoria is null order by name limit 1`;
    for (const x of [marcada, outro])
      await owner`insert into sdr_sale_marks (lead_id, sdr_id, product_id, meeting_id, bonus_cents, method, marked_by)
        values (${x.lead}, ${ids.murilo!}, ${produto!.id}, ${x.reuniao}, 1000, 'PIX', ${ids.murilo!})`;
    await owner`insert into deals ${owner({
      lead_id: registrada.lead,
      product_id: produto!.id,
      product_name: 'Produto',
      catalog_price_cents: 250000,
      closer_id: ids.murilo!,
      sdr_id: ids.murilo!,
      total_cents: 250000,
      method: 'PIX',
      request_key: crypto.randomUUID(),
      created_by: ids.murilo!,
    })}`;

    const { abas } = await planilha(head, { ...periodo, sdrId: ids.murilo });
    const rel = abas['Relatório']!;
    const conf = abas['Conferência dos ganhos']!;
    // Nos números: as três realizadas e as três vendas.
    expect(linha(rel, 'Reuniões realizadas')[1]).toBe(3);
    expect(linha(rel, 'Vendas')[1]).toBe(3);
    // Nos ganhos: só a do lead com outro closer (quantidade × valor = total).
    expect(linha(rel, 'Reuniões realizadas P1').slice(1, 4)).toEqual([1, 7, 7]);
    const renda = linha(rel, 'Renda extra das vendas');
    expect([renda[1], renda[3]]).toEqual([1, 10]);
    expect(linha(rel, 'Total a receber')[3]).toBe(17);
    // Conferência: cada linha do próprio lead com o motivo, fora da soma.
    const doProprio = conf.filter((l) => l.some((c) => String(c).startsWith('Lead proprio.')));
    expect(doProprio).toHaveLength(4);
    for (const l of doProprio) {
      expect(l).toContain('Não');
      expect(l.some((c) => String(c).includes('O SDR foi o closer'))).toBe(true);
      expect(l.at(-1)).toBe(0);
    }
    const tela = (await h.post('/api/reports/search', { ...periodo, sdrId: ids.murilo }, head))
      .body;
    expect(tela.metrics.meetingValueCents + tela.saleBonus.cents).toBe(1700);
  });

  it('na conferência, a venda mostra o closer da venda e a reunião, o da reunião', async () => {
    // Lead do Murilo: a reunião foi com a Sônia e quem fechou e registrou a venda foi ele.
    const [l] = await owner<{ id: string }[]>`
      insert into leads (name, instagram, income_band, source, tier, stage_id, sdr_id, closer_id, created_by)
      values ('Lead fechado por ele', 'fechado.por.ele', 'R8_15K', 'BIO', 'P1',
        (select id from pipeline_stages where key = 'VENDA'), ${ids.murilo!}, ${ids.sonia!}, ${ids.murilo!}) returning id`;
    const [m] = await owner<{ id: string }[]>`
      insert into meetings (lead_id, closer_id, scheduled_at, origin, outcome, outcome_at, created_by)
      values (${l!.id}, ${ids.sonia!}, now() - interval '1 hour', 'DIRETO', 'DONE', now(), ${ids.murilo!}) returning id`;
    const [produto] = await owner<{ id: string }[]>`
      select id from products where sdr_bonus_cents > 0 and mentoria is null order by name limit 1`;
    await owner`insert into sdr_sale_marks (lead_id, sdr_id, product_id, meeting_id, bonus_cents, method, marked_by)
      values (${l!.id}, ${ids.murilo!}, ${produto!.id}, ${m!.id}, 1000, 'PIX', ${ids.murilo!})`;
    const linhas = async () => {
      const { abas } = await planilha(head, { ...periodo, sdrId: ids.murilo });
      const r = abas['Conferência dos ganhos']!.filter((x) => x.includes('Lead fechado por ele'));
      expect(r).toHaveLength(2);
      return { reuniao: r[0]!, venda: r[1]! };
    };
    const nome = async (id: string) =>
      (await owner<{ name: string }[]>`select name from "user" where id = ${id}`)[0]!.name;
    const [sonia, murilo] = [await nome(ids.sonia!), await nome(ids.murilo!)];

    // A registrar: o closer da venda é o do lead, a Sônia, e a renda vale.
    const antes = await linhas();
    expect(antes.reuniao).toContain(sonia);
    expect(antes.venda).toContain(sonia);
    expect([antes.reuniao.at(-1), antes.venda.at(-1)]).toEqual([7, 10]);

    await owner`insert into deals ${owner({
      lead_id: l!.id,
      product_id: produto!.id,
      product_name: 'Produto',
      catalog_price_cents: 250000,
      closer_id: ids.murilo!,
      sdr_id: ids.murilo!,
      total_cents: 250000,
      method: 'PIX',
      request_key: crypto.randomUUID(),
      created_by: ids.murilo!,
    })}`;
    const depois = await linhas();
    expect(depois.reuniao).toContain(sonia);
    expect(depois.reuniao.at(-1)).toBe(7);
    // O motivo "O SDR foi o closer" fica ao lado do nome dele, não do closer da reunião.
    expect(depois.venda.some((c) => String(c).includes('O SDR foi o closer'))).toBe(true);
    expect(depois.venda).toContain(murilo);
    expect(depois.venda).not.toContain(sonia);
    expect(depois.venda.at(-1)).toBe(0);
  });
});
