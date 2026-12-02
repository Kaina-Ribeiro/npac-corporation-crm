import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { withUser, type Db } from '@npac/db';
import { somarMes } from '@npac/shared/dashboard-mes';
import type { PainelDTO } from '@npac/shared/painel';
import { brasiliaDay } from '@npac/shared/screen-prefs';
import { sql } from 'drizzle-orm';
import ExcelJS from 'exceljs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DB } from '../src/common/db/db.module.js';
import { api, closeTestApp, createTestApp, owner, resetAuthState } from './helpers.js';

// NPAC-99 (Igor pelo Gabriel, 02/12/2026, "2B"): quando o lead muda de dono, as reuniões que já aconteceram e o valor
// delas continuam com o SDR da época, em Dashboard, Relatórios, CSV, Excel e Painel. A futura vai para o novo dono.
let app: NestFastifyApplication, h: ReturnType<typeof api>, db: Db;
const cookie: Record<string, string> = {};
const id: Record<string, string> = {};
const lead: Record<string, string> = {};
/** Nomes dos leads do Ale: nada deles chega a ele depois da troca. */
const NOME = 'Segredo99';
const atual = brasiliaDay().slice(0, 7);
/** Mês já fechado, com reuniões antes da troca. */
const MES = somarMes(atual, -2);
const mes = { period: 'MONTH', month: MES };

async function novoLead(chave: string, incomeBand: string, dono = 'ale') {
  const r = await h.post(
    '/api/leads',
    { name: `${NOME} ${chave}`, instagram: `@seg99.${chave}`, incomeBand, source: 'BIO' },
    cookie[dono]!,
  );
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  lead[chave] = (r.body as { id: string }).id;
  return lead[chave];
}
async function reuniao(
  chave: string,
  quando: string | Date,
  outcome: 'DONE' | 'NO_SHOW' | 'RESCHEDULED' | null,
  opts: { closer?: string; cancelada?: boolean } = {},
) {
  const at = typeof quando === 'string' ? new Date(`${quando}:00-03:00`) : quando;
  const criada = new Date(Math.min(at.getTime(), Date.now()) - 86_400_000);
  const [m] = await owner<{ id: string }[]>`
    insert into meetings (lead_id, closer_id, scheduled_at, origin, outcome, outcome_at, created_by, canceled_at, created_at)
    values (${lead[chave]!}, ${id[opts.closer ?? 'sonia']!}, ${at}, 'DIRETO', ${outcome}, ${outcome ? at : null},
      ${id.ale!}, ${opts.cancelada ? at : null}, ${criada}) returning id`;
  return m!.id;
}
const donoDaReuniao = async (m: string) =>
  (await owner<{ sdr_id: string }[]>`select sdr_id from meetings where id = ${m}`)[0]!.sdr_id;

async function excel(quem: string, body: object) {
  const res = await h
    .post('/api/reports/sdr-xlsx', body, cookie[quem]!)
    .buffer(true)
    .parse((r, cb) => {
      const partes: Buffer[] = [];
      r.on('data', (c: Buffer) => partes.push(c));
      r.on('end', () => cb(null, Buffer.concat(partes)));
    });
  expect(res.status).toBe(200);
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(res.body as unknown as ArrayBuffer);
  return Object.fromEntries(
    wb.worksheets.map((ws) => {
      const linhas: unknown[][] = [];
      ws.eachRow({ includeEmpty: false }, (row) =>
        linhas.push(Array.from(row.values as unknown[], (v) => v ?? null).slice(1)),
      );
      return [ws.name, linhas.filter((l) => !l.some((c) => /gerado/i.test(String(c))))];
    }),
  );
}
const busca = async (quem: string, body: object = {}) => {
  const r = await h.post('/api/reports/search', { ...mes, ...body }, cookie[quem]!);
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  return r.body as {
    metrics: Record<string, number>;
    asSdr?: { done: number; meetingValueCents: number };
  };
};
const csv = async (quem: string, body: object = {}) =>
  (await h.post('/api/reports/export', { ...mes, ...body }, cookie[quem]!)).text;
const painel = async () => {
  const r = await h.post('/api/reports/painel', { month: MES }, cookie.diretor!);
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  return r.body as PainelDTO;
};
/** Os próprios números no cartão da Equipe (mês atual); "leads" segue o dono atual e fica de fora. */
const equipe = async (quem: string) => {
  const r = await h.get('/api/team', cookie[quem]!);
  expect(r.status).toBe(200);
  const eu = (r.body.members as { id: string; stats: Record<string, number> }[]).find(
    (x) => x.id === id[quem],
  )!;
  return { done: eu.stats.done, sales: eu.stats.sales };
};
/** O mês fechado em todas as telas e planilhas, como cada pessoa vê. */
async function foto() {
  const out: Record<string, unknown> = { painel: await painel() };
  for (const filtro of ['', 'ale', 'murilo', 'igor']) {
    const body = filtro ? { sdrId: id[filtro] } : {};
    out[`busca diretor ${filtro}`] = await busca('diretor', body);
    out[`csv diretor ${filtro}`] = await csv('diretor', body);
    if (filtro) out[`excel diretor ${filtro}`] = await excel('diretor', { ...mes, ...body });
  }
  for (const quem of ['ale', 'murilo', 'igor', 'sonia']) {
    out[`busca ${quem}`] = await busca(quem);
    out[`csv ${quem}`] = await csv(quem);
    out[`meses ${quem}`] = (await h.get('/api/reports/months', cookie[quem]!)).body;
  }
  for (const quem of ['ale', 'murilo', 'igor']) out[`equipe ${quem}`] = await equipe(quem);
  for (const quem of ['ale', 'murilo', 'igor']) out[`excel ${quem}`] = await excel(quem, mes);
  return out;
}
/**
 * As linhas por closer vêm na ordem do faturamento, que o SDR antigo não recebe nem de um lead que é dele: para ele a
 * ordem pode mudar, os números não.
 */
const semOrdem = (v: unknown): unknown =>
  typeof v === 'string'
    ? v.split(/\r?\n/).sort()
    : Array.isArray(v)
      ? v.map(semOrdem).sort((a, b) => (JSON.stringify(a) < JSON.stringify(b) ? -1 : 1))
      : v && typeof v === 'object'
        ? Object.fromEntries(
            Object.entries(v).map(([k, x]) => [k, k === 'daily' ? x : semOrdem(x)]),
          )
        : v;
/** O nome do lead sai da comparação do Excel do SDR antigo: o lead saiu do acesso dele. */
const semNomes = (v: unknown) =>
  JSON.parse(
    JSON.stringify(v)
      .replaceAll(new RegExp(`${NOME} \\w+`, 'g'), 'LEAD')
      .replaceAll('Lead fora do seu acesso', 'LEAD'),
  ) as unknown;

let antes: Record<string, unknown>, depois: Record<string, unknown>;
const m: Record<string, string> = {};

beforeAll(async () => {
  app = await createTestApp();
  h = api(app);
  db = app.get(DB);
  await resetAuthState();
  await owner`truncate lgpd_requests, chat_reads, chat_messages, chat_members, payments, deals, lead_notes, lead_tasks, notifications, lead_timeline, meeting_reminders_sent, meeting_confirmations, meetings, form_responses, sdr_sale_marks, leads`;
  for (const u of await owner<{ id: string; username: string }[]>`select id, username from "user"`)
    id[u.username] = u.id;
  // O Murilo faz as duas (NPAC-90): é o closer de um lead que depois vira dele.
  await owner`update "user" set can_close = true where username = 'murilo'`;
  for (const u of ['ale', 'murilo', 'igor', 'sonia', 'diretor'])
    cookie[u] = await h.signIn(`${u}@npac.com.br`);

  await novoLead('p1', 'R8_15K');
  m.realizada = await reuniao('p1', `${MES}-05T10:00`, 'DONE');
  m.futura = await reuniao('p1', new Date(Date.now() + 2 * 86_400_000), null);
  await novoLead('p0', 'R15_50K');
  m.noShow = await reuniao('p0', `${MES}-06T10:00`, 'NO_SHOW');
  await novoLead('p2', 'R5_8K');
  m.remarcada = await reuniao('p2', `${MES}-07T10:00`, 'RESCHEDULED');
  await novoLead('semresultado', 'R8_15K');
  m.semResultado = await reuniao('semresultado', `${MES}-08T10:00`, null);
  await novoLead('cancelada', 'R8_15K');
  m.cancelada = await reuniao('cancelada', `${MES}-09T10:00`, null, { cancelada: true });
  // Achado P2 da auditoria: o closer da reunião vira o dono do lead e o valor sumia.
  await novoLead('docloser', 'R8_15K');
  m.doCloser = await reuniao('docloser', `${MES}-10T10:00`, 'DONE', { closer: 'murilo' });
  // Duas realizadas do mesmo lead (só a primeira conta) e a venda marcada e registrada.
  await novoLead('venda', 'R15_50K');
  m.venda = await reuniao('venda', `${MES}-11T10:00`, 'DONE');
  await reuniao('venda', `${MES}-12T10:00`, 'DONE');
  await novoLead('semmarca', 'R5_8K');
  await reuniao('semmarca', `${MES}-13T10:00`, 'DONE');
  // Troca num lead só (PATCH), para o Igor.
  await novoLead('um', 'R15_50K');
  m.um = await reuniao('um', `${MES}-14T10:00`, 'DONE');
  m.umFutura = await reuniao('um', new Date(Date.now() + 3 * 86_400_000), null);
  // Já eram de quem vai receber: o mês deles não muda.
  await novoLead('murilo', 'R15_50K', 'murilo');
  await reuniao('murilo', `${MES}-15T10:00`, 'DONE');
  await novoLead('igor', 'R5_8K', 'igor');
  await reuniao('igor', `${MES}-16T10:00`, 'DONE');

  // Deste mês, para o cartão da Equipe.
  await novoLead('equipe', 'R8_15K');
  await reuniao('equipe', new Date(Date.now() - 60_000), 'DONE');

  const [produto] = await owner<{ id: string; bonus: number }[]>`
    select id, sdr_bonus_cents as bonus from products
    where closer_id = ${id.sonia!} and sdr_bonus_cents > 0 and mentoria is null and active order by name limit 1`;
  const [etapa] = await owner<{ id: string }[]>`select id from pipeline_stages where key = 'VENDA'`;
  for (const chave of ['venda', 'semmarca', 'equipe']) {
    await owner`update leads set stage_id = ${etapa!.id}, closer_id = ${id.sonia!} where id = ${lead[chave]!}`;
    if (chave === 'venda')
      await owner`insert into sdr_sale_marks (lead_id, sdr_id, product_id, meeting_id, bonus_cents, method, marked_by, marked_at)
        values (${lead[chave]!}, ${id.ale!}, ${produto!.id}, ${m.venda}, ${produto!.bonus}, 'PIX', ${id.ale!}, ${`${MES}-11T11:00:00-03:00`})`;
    await owner`insert into deals ${owner({
      lead_id: lead[chave]!,
      product_id: produto!.id,
      product_name: 'Produto',
      catalog_price_cents: 250000,
      closer_id: id.sonia!,
      sdr_id: id.ale!,
      total_cents: 200000,
      method: 'PIX',
      request_key: crypto.randomUUID(),
      created_by: id.sonia!,
      closed_at: chave === 'equipe' ? new Date() : new Date(`${MES}-14T12:00:00-03:00`),
    })}`;
  }

  antes = await foto();
  const um = await h.get(`/api/leads/${lead.um!}`, cookie.diretor!);
  const troca = await h.patch(
    `/api/leads/${lead.um!}`,
    { version: um.body.version, sdrId: id.igor },
    cookie.diretor!,
  );
  expect(troca.status, JSON.stringify(troca.body)).toBe(200);
  const massa = await h.post(
    `/api/admin/users/${id.ale!}/transfer-leads`,
    { to: id.murilo },
    cookie.diretor!,
  );
  expect(massa.status, JSON.stringify(massa.body)).toBeLessThan(300);
  expect((massa.body as { moved: number }).moved).toBe(9);
  depois = await foto();
});
afterAll(async () => {
  await owner`update "user" set can_close = false where username = 'murilo'`;
  await owner`update "user" set active = true where username = 'ale'`;
  await closeTestApp(app);
});

describe('o cenário tem número para mudar', () => {
  it('o mês do Ale antes da troca: 5 realizadas que pagam', () => {
    const r = antes['busca ale'] as Awaited<ReturnType<typeof busca>>;
    // P1 + P1 (closer Murilo) + P0 (venda) + P2 + P0 = 7 + 7 + 9 + 5 + 9.
    expect(r.metrics).toMatchObject({ done: 5, meetingValueCents: 3700, noShow: 1, sales: 2 });
    const p = (antes.painel as PainelDTO).porSdr.find((s) => s.id === id.ale)!;
    expect(p.atual).toMatchObject({ feitas: 5, marcadas: 9, aPagarCents: 3700 });
  });
});

describe('mês fechado igual antes e depois da troca de dono', () => {
  it('Painel comercial', () => expect(depois.painel).toEqual(antes.painel));

  for (const filtro of ['', 'ale', 'murilo', 'igor'])
    it(`liderança, ${filtro ? `filtro no ${filtro}` : 'sem filtro'}: Relatórios, CSV e Excel`, () => {
      for (const tela of ['busca', 'csv', ...(filtro ? ['excel'] : [])])
        expect(depois[`${tela} diretor ${filtro}`], tela).toEqual(
          antes[`${tela} diretor ${filtro}`],
        );
    });

  for (const quem of ['murilo', 'igor', 'sonia'])
    it(`como o ${quem} vê: Dashboard, CSV e Excel`, () => {
      expect(depois[`busca ${quem}`]).toEqual(antes[`busca ${quem}`]);
      expect(depois[`csv ${quem}`]).toEqual(antes[`csv ${quem}`]);
      expect(depois[`excel ${quem}`]).toEqual(antes[`excel ${quem}`]);
    });

  it('como o SDR antigo vê: os mesmos números, sem o nome nem o contato do lead', () => {
    expect(semOrdem(depois['busca ale'])).toEqual(semOrdem(antes['busca ale']));
    expect(semOrdem(depois['csv ale'])).toEqual(semOrdem(antes['csv ale']));
    expect(depois['meses ale']).toEqual(antes['meses ale']);
    expect(semOrdem(semNomes(depois['excel ale']))).toEqual(semOrdem(semNomes(antes['excel ale'])));
    const tudo = JSON.stringify([depois['busca ale'], depois['csv ale'], depois['excel ale']]);
    expect(tudo).not.toContain(NOME);
    expect(tudo).not.toContain('seg99');
    for (const l of Object.values(lead)) expect(tudo).not.toContain(l);
  });

  it('cartão da Equipe (mês atual): a reunião e a venda de cada um não mudam de pessoa', () => {
    expect(antes['equipe ale']).toEqual({ done: 1, sales: 1 });
    for (const quem of ['ale', 'murilo', 'igor'])
      expect(depois[`equipe ${quem}`], quem).toEqual(antes[`equipe ${quem}`]);
  });

  it('o SDR antigo não abre o lead nem as reuniões dele', async () => {
    expect((await h.get(`/api/leads/${lead.p1!}`, cookie.ale!)).status).toBe(404);
    expect((await h.get(`/api/meetings?leadId=${lead.p1!}`, cookie.ale!)).status).toBe(404);
    const [r] = await withUser(db, id.ale!, (tx) =>
      tx.execute<{ reunioes: number; leads: number }>(
        sql`select (select count(*)::int from meetings) as reunioes, (select count(*)::int from leads) as leads`,
      ),
    );
    expect(r).toEqual({ reunioes: 0, leads: 0 });
  });

  it('o filtro por origem, etapa ou perfil não conta nada de um lead fora do acesso', async () => {
    for (const f of [{ source: 'BIO' }, { tier: 'P1' }, { stage: 'VENDA' }])
      expect((await busca('ale', f)).metrics).toMatchObject({ done: 0, sales: 0 });
    // A liderança vê os leads: o filtro dela segue valendo.
    expect((await busca('diretor', { sdrId: id.ale, tier: 'P1' })).metrics.done).toBe(2);
  });
});

describe('de quem é cada reunião depois da troca', () => {
  it('a que já passou ou tem resultado fica com o Ale; a futura vai para o novo dono', async () => {
    for (const k of [
      'realizada',
      'noShow',
      'remarcada',
      'semResultado',
      'cancelada',
      'doCloser',
      'um',
    ])
      expect(await donoDaReuniao(m[k]!), k).toBe(id.ale);
    expect(await donoDaReuniao(m.futura!)).toBe(id.murilo);
    expect(await donoDaReuniao(m.umFutura!)).toBe(id.igor);
  });

  it('a antiga sem resultado, marcada realizada depois pela liderança, paga o Ale (R2)', async () => {
    const lista = await h.get(`/api/meetings?leadId=${lead.semresultado!}`, cookie.diretor!);
    const r = await h.post(
      `/api/meetings/${m.semResultado!}/outcome`,
      { version: lista.body[0].version, outcome: 'DONE' },
      cookie.diretor!,
    );
    expect(r.status, JSON.stringify(r.body)).toBeLessThan(300);
    expect((await busca('ale')).metrics).toMatchObject({ done: 6, meetingValueCents: 4400 });
    expect((await busca('murilo')).asSdr).toMatchObject({ done: 1, meetingValueCents: 900 });
  });

  it('a lista de reuniões da ficha não ganha campo novo', async () => {
    const lista = await h.get(`/api/meetings?leadId=${lead.p1!}`, cookie.murilo!);
    expect(lista.status).toBe(200);
    expect(lista.body[0]).not.toHaveProperty('sdrId');
  });
});

describe('SDR da época que saiu da equipe', () => {
  it('desativado, o mês dele continua nas contas da liderança', async () => {
    const p = await painel();
    const b = await busca('diretor', { sdrId: id.ale });
    await owner`update "user" set active = false where username = 'ale'`;
    expect(await painel()).toEqual(p);
    expect(await busca('diretor', { sdrId: id.ale })).toEqual(b);
    const equipe = await excel('diretor', mes);
    expect(Object.keys(equipe).some((aba) => aba.startsWith('Ale'))).toBe(true);
  });
});
