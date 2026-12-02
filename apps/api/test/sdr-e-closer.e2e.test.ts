import { randomUUID } from 'node:crypto';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { api, closeTestApp, createTestApp, owner, resetAuthState } from './helpers.js';

// NPAC-90 (Igor, 30/11/2026, "1A, 2A"): uma pessoa é SDR e Closer ao mesmo tempo sem virar Head.
// Aqui a Sônia (Closer) atua também como SDR e o Murilo (SDR) atua também como Closer. No lead de
// que é o dono a pessoa age como SDR; nos leads dos outros SDRs, como closer.
let app: NestFastifyApplication, h: ReturnType<typeof api>;
let diretor: string, head: string, ale: string;
const ids: Record<string, string> = {};

const passado = (horas: number) => new Date(Date.now() - horas * 3_600_000).toISOString();
const futuro = (dias: number) => new Date(Date.now() + dias * 86_400_000).toISOString();
const dia = (d: Date) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(d);
/**
 * De ontem a hoje, em dias de Brasília. A realizada conta no dia da reunião (NPAC-83): entre 00:00 e
 * 03:00, uma reunião de "2 horas atrás" é de ontem e o período "Hoje" não a traz.
 */
const ontemAHoje = () => ({
  period: 'RANGE',
  from: dia(new Date(Date.now() - 86_400_000)),
  to: dia(new Date()),
});

async function caixas(email: string) {
  const [u] = await owner<{ p: boolean; c: boolean }[]>`
    select can_prospect as p, can_close as c from "user" where email = ${email}`;
  return u;
}

async function novoLead(cookie: string, instagram: string) {
  const r = await h.post(
    '/api/leads',
    { name: `Duas ${instagram}`, instagram, incomeBand: 'R8_15K', source: 'BIO' },
    cookie,
  );
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  return r.body.id as string;
}

const versao = async (id: string) =>
  (await owner<{ version: number }[]>`select version from leads where id = ${id}`)[0]!.version;

beforeAll(async () => {
  app = await createTestApp();
  h = api(app);
});
afterAll(async () => closeTestApp(app));
beforeEach(async () => {
  await resetAuthState();
  await owner`truncate lgpd_requests, chat_reads, chat_messages, chat_members, payments, deals, lead_notes, lead_tasks, notifications, lead_timeline, meeting_reminders_sent, meeting_confirmations, meetings, form_responses, sdr_sale_marks, leads`;
  diretor = await h.signIn('diretor@npac.com.br');
  head = await h.signIn('ronaldo@npac.com.br');
  ale = await h.signIn('ale@npac.com.br');
  for (const u of await owner<{ id: string; email: string }[]>`
    select id, email from "user" where email in
      ('sonia@npac.com.br', 'murilo@npac.com.br', 'ale@npac.com.br', 'ronaldo@npac.com.br')`)
    ids[u.email.split('@')[0]!] = u.id;
});
afterEach(async () => {
  await owner`update "user" set can_prospect = false where email = 'sonia@npac.com.br'`;
  await owner`update "user" set can_close = false where email = 'murilo@npac.com.br'`;
});

/** A Sônia (Closer) passa a atuar como SDR pelo Admin da Diretoria e entra de novo. */
async function soniaAtuaComoSdr() {
  const r = await h.patch(`/api/admin/users/${ids.sonia}`, { canProspect: true }, diretor);
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  return h.signIn('sonia@npac.com.br');
}

describe('Admin: a caixa da outra função', () => {
  it('a Diretoria e o Head marcam "Atua como SDR" no Closer e "Atua como Closer" no SDR', async () => {
    await soniaAtuaComoSdr();
    expect(await caixas('sonia@npac.com.br')).toEqual({ p: true, c: true });
    const r = await h.patch(`/api/admin/users/${ids.murilo}`, { canClose: true }, head);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(await caixas('murilo@npac.com.br')).toEqual({ p: true, c: true });
    // A função do próprio cargo não sai.
    const tira = await h.patch(`/api/admin/users/${ids.murilo}`, { canProspect: false }, head);
    expect(tira.status).toBe(400);
    // Desmarcar volta a ser só SDR; trocar de cargo volta ao padrão do cargo novo.
    await h.patch(`/api/admin/users/${ids.murilo}`, { canClose: false }, head);
    expect(await caixas('murilo@npac.com.br')).toEqual({ p: true, c: false });
    const troca = await h.patch(`/api/admin/users/${ids.sonia}`, { role: 'SDR' }, diretor);
    expect(troca.status, JSON.stringify(troca.body)).toBe(200);
    expect(await caixas('sonia@npac.com.br')).toEqual({ p: true, c: false });
    await h.patch(`/api/admin/users/${ids.sonia}`, { role: 'CLOSER' }, diretor);
    expect(await caixas('sonia@npac.com.br')).toEqual({ p: false, c: true });
  });

  it('aparece nas listas de SDR e de closer do cadastro', async () => {
    await soniaAtuaComoSdr();
    const r = await h.get('/api/leads/catalog', head);
    const sonia = r.body.team.find((m: { id: string }) => m.id === ids.sonia);
    expect(sonia).toMatchObject({ canProspect: true, canClose: true });
  });
});

describe('a Sônia, Closer que atua como SDR', () => {
  it('cadastra lead, agenda no lead dela e registra a venda dela', async () => {
    const sonia = await soniaAtuaComoSdr();
    const lead = await novoLead(sonia, '@duas.sonia');
    const reuniao = await h.post(
      '/api/meetings',
      { leadId: lead, closerId: ids.sonia, scheduledAt: futuro(1), origin: 'DIRETO' },
      sonia,
    );
    expect(reuniao.status, JSON.stringify(reuniao.body)).toBe(201);
    const [p] = await owner<{ id: string }[]>`select id from products where code = 'NACAO_PROMO'`;
    const venda = (closerId: string) =>
      versao(lead).then((version) =>
        h.post(
          '/api/finance/deals',
          {
            leadId: lead,
            productId: p!.id,
            closerId,
            version,
            totalCents: 250000,
            method: 'PIX',
            requestKey: randomUUID(),
          },
          sonia,
        ),
      );
    // Venda só em nome dela.
    expect((await venda(ids.ronaldo!)).status).toBe(403);
    const ok = await venda(ids.sonia!);
    expect(ok.status, JSON.stringify(ok.body)).toBe(201);
  });

  it('no lead do Ale, onde é o closer, não age como SDR', async () => {
    const sonia = await soniaAtuaComoSdr();
    const lead = await novoLead(ale, '@duas.ale');
    const r = await h.post(
      '/api/meetings',
      { leadId: lead, closerId: ids.sonia, scheduledAt: futuro(1), origin: 'DIRETO' },
      ale,
    );
    expect(r.status).toBe(201);
    const version = await versao(lead);
    // Vê o lead (é a closer da reunião), mas não edita como SDR, nem agenda, nem usa a ação rápida.
    expect((await h.get(`/api/leads/${lead}`, sonia)).body.comoCloser).toBe(true);
    const lista = await h.get('/api/leads', sonia);
    expect(lista.body.items.find((l: { id: string }) => l.id === lead).comoCloser).toBe(true);
    // Para quem não faz as duas a marca não sai.
    expect((await h.get(`/api/leads/${lead}`, ale)).body).not.toHaveProperty('comoCloser');
    const edita = await h.patch(`/api/leads/${lead}`, { version, summary: 'anotado' }, sonia);
    expect(edita.status).toBe(403);
    const agenda = await h.post(
      '/api/meetings',
      { leadId: lead, closerId: ids.sonia, scheduledAt: futuro(2), origin: 'DIRETO' },
      sonia,
    );
    expect(agenda.status).toBe(403);
    const rapida = await h.post(
      `/api/leads/${lead}/quick-action`,
      { version, action: 'RESCHEDULED', at: futuro(3) },
      sonia,
    );
    expect(rapida.status).toBe(403);
    const [p] = await owner<{ id: string }[]>`select id from products where code = 'NACAO_PROMO'`;
    const marca = await h.post(
      `/api/leads/${lead}/sale-mark`,
      { version, productId: p!.id },
      sonia,
    );
    expect(marca.status).toBe(403);
  });

  it('vê o relatório do closer, com o que ganha como SDR só nos leads dela ("2A")', async () => {
    const sonia = await soniaAtuaComoSdr();
    const dela = await novoLead(sonia, '@ganho.sonia');
    const doAle = await novoLead(ale, '@ganho.ale');
    // Reunião realizada no lead dela (ela mesma é a closer) e no lead do Ale (ela é a closer).
    const feita = (cookie: string, leadId: string, horas: number) =>
      h.post(
        '/api/meetings/done',
        { leadId, closerId: ids.sonia, scheduledAt: passado(horas), origin: 'DIRETO' },
        cookie,
      );
    expect((await feita(sonia, dela, 2)).status).toBe(201);
    expect((await feita(ale, doAle, 3)).status).toBe(201);
    const r = await h.post('/api/reports/search', ontemAHoje(), sonia);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    // Tela do closer: as duas reuniões e o R$ de venda (não é cortado como o do SDR).
    expect(r.body.metrics.done).toBe(2);
    expect(r.body.metrics).toHaveProperty('soldCents');
    // Ganho como SDR: só a reunião do lead dela (P1 = R$ 7).
    expect(r.body.asSdr).toMatchObject({ done: 1, meetingValueCents: 700 });
    expect(r.body.saleBonus).toMatchObject({ cents: 0 });
  });

  it('a venda que ela registra num lead dela dá a renda extra de SDR, sem "Marcar venda" (Igor, "A")', async () => {
    const sonia = await soniaAtuaComoSdr();
    const dela = await novoLead(sonia, '@renda.sonia');
    const doAle = await novoLead(ale, '@renda.ale');
    for (const [cookie, leadId] of [
      [sonia, dela],
      [ale, doAle],
    ] as const) {
      const r = await h.post(
        '/api/meetings/done',
        { leadId, closerId: ids.sonia, scheduledAt: passado(2), origin: 'DIRETO' },
        cookie,
      );
      expect(r.status, JSON.stringify(r.body)).toBe(201);
    }
    const [p] = await owner<{ id: string; bonus: number }[]>`
      select id, sdr_bonus_cents as bonus from products where code = 'NACAO_PROMO'`;
    expect(p!.bonus).toBeGreaterThan(0);
    for (const leadId of [dela, doAle]) {
      const r = await h.post(
        '/api/finance/deals',
        {
          leadId,
          productId: p!.id,
          closerId: ids.sonia,
          version: await versao(leadId),
          totalCents: 250000,
          method: 'PIX',
          requestKey: randomUUID(),
        },
        sonia,
      );
      expect(r.status, JSON.stringify(r.body)).toBe(201);
    }
    // Só o lead dela: no do Ale a venda registrada direto segue sem renda (NPAC-48, "2B").
    const marcas = await owner<{ lead_id: string; sdr_id: string; bonus_cents: number }[]>`
      select lead_id, sdr_id, bonus_cents from sdr_sale_marks where canceled_at is null`;
    expect(marcas).toEqual([{ lead_id: dela, sdr_id: ids.sonia, bonus_cents: p!.bonus }]);
    const r = await h.post('/api/reports/search', { period: 'TODAY' }, sonia);
    expect(r.body.saleBonus).toMatchObject({ cents: p!.bonus, count: 1 });
  });

  it('quem é só Closer não ganha renda de SDR, mesmo dono de um lead antigo', async () => {
    const lead = await novoLead(ale, '@antigo.sonia');
    // Lead que ficou com ela de quando era SDR.
    await owner`update leads set sdr_id = ${ids.sonia!} where id = ${lead}`;
    const sonia = await h.signIn('sonia@npac.com.br');
    const [p] = await owner<{ id: string }[]>`select id from products where code = 'NACAO_PROMO'`;
    const r = await h.post(
      '/api/finance/deals',
      {
        leadId: lead,
        productId: p!.id,
        closerId: ids.sonia,
        version: await versao(lead),
        totalCents: 250000,
        method: 'PIX',
        requestKey: randomUUID(),
      },
      sonia,
    );
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(await owner`select 1 from sdr_sale_marks where canceled_at is null`).toHaveLength(0);
  });
});

describe('o Murilo, SDR que atua como Closer', () => {
  it('vê preço e venda como closer, e o filtro de SDR não fica preso nele', async () => {
    const r = await h.patch(`/api/admin/users/${ids.murilo}`, { canClose: true }, head);
    expect(r.status).toBe(200);
    const murilo = await h.signIn('murilo@npac.com.br');
    const produtos = await h.get('/api/finance/products', murilo);
    expect(produtos.body[0]).toHaveProperty('priceCents');
    const catalogo = await h.get('/api/leads/catalog', murilo);
    expect(catalogo.body.sdrFixo).toBeUndefined();
  });

  it('quem é só SDR ou só Closer continua como antes', async () => {
    const igor = await h.signIn('igor@npac.com.br');
    const produtos = await h.get('/api/finance/products', igor);
    expect(produtos.body[0]).not.toHaveProperty('priceCents');
    const sonia = await h.signIn('sonia@npac.com.br');
    const cadastro = await h.post(
      '/api/leads',
      { name: 'Só closer', instagram: '@so.closer', incomeBand: 'R8_15K', source: 'BIO' },
      sonia,
    );
    expect(cadastro.status).toBe(403);
    const lead = await novoLead(ale, '@so.ale');
    const rapida = await h.post(
      `/api/leads/${lead}/quick-action`,
      { version: 1, action: 'CALLED' },
      ale,
    );
    expect(rapida.status, JSON.stringify(rapida.body)).toBe(201);
  });
});
