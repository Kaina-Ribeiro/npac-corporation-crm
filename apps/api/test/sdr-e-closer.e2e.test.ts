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
/** Dia de Brasília (AAAA-MM-DD). */
const dia = (d: Date) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(d);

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
      { version, productId: p!.id, method: 'PIX' },
      sonia,
    );
    expect(marca.status).toBe(403);
  });

  it('reunião do próprio lead com ela de closer conta como feita e vale R$ 0 (NPAC-98)', async () => {
    const sonia = await soniaAtuaComoSdr();
    const dela = await novoLead(sonia, '@ganho.sonia');
    const doAle = await novoLead(ale, '@ganho.ale');
    const comRonaldo = await novoLead(sonia, '@ganho.ronaldo');
    const feita = (cookie: string, leadId: string, closerId: string, horas: number) =>
      h.post(
        '/api/meetings/done',
        { leadId, closerId, scheduledAt: passado(horas), origin: 'DIRETO' },
        cookie,
      );
    // Lead dela com ela de closer; lead do Ale com ela de closer.
    expect((await feita(sonia, dela, ids.sonia!, 2)).status).toBe(201);
    expect((await feita(ale, doAle, ids.sonia!, 3)).status).toBe(201);
    // Do dia da reunião mais antiga até hoje: entre 0h e 3h de Brasília, "3 horas atrás" ainda é ontem.
    const periodo = { period: 'RANGE', from: dia(new Date(passado(3))), to: dia(new Date()) };
    const busca = async (cookie: string, extra = {}) => {
      const r = await h.post('/api/reports/search', { ...periodo, ...extra }, cookie);
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      return r.body;
    };
    const r = await busca(sonia);
    // Tela do closer: as duas reuniões e o R$ de venda (não é cortado como o do SDR).
    expect(r.metrics.done).toBe(2);
    expect(r.metrics).toHaveProperty('soldCents');
    // Como SDR: a reunião do lead dela conta, mas não paga, no total e no dia.
    expect(r.asSdr).toMatchObject({ done: 1, meetingValueCents: 0 });
    expect(r.asSdr.daily.every((d: { meetingValueCents: number }) => !d.meetingValueCents)).toBe(
      true,
    );
    expect(r.saleBonus).toMatchObject({ cents: 0 });
    // O Ale, SDR comum, ganha igual (P1 = R$ 7), e a liderança vê o mesmo de cada um.
    expect((await busca(ale)).metrics).toMatchObject({ done: 1, meetingValueCents: 700 });
    expect((await busca(head, { sdrId: ids.sonia })).metrics).toMatchObject({
      done: 1,
      meetingValueCents: 0,
    });
    expect((await busca(head)).metrics).toMatchObject({ done: 2, meetingValueCents: 700 });
    // Lead dela com outro closer: ela ganha como qualquer SDR.
    expect((await feita(sonia, comRonaldo, ids.ronaldo!, 1)).status).toBe(201);
    expect((await busca(sonia)).asSdr).toMatchObject({ done: 2, meetingValueCents: 700 });
  });

  it('a venda que ela registra num lead dela conta como venda, sem renda extra (NPAC-98)', async () => {
    const sonia = await soniaAtuaComoSdr();
    const direta = await novoLead(sonia, '@renda.direta');
    const marcada = await novoLead(sonia, '@renda.marcada');
    for (const leadId of [direta, marcada]) {
      const r = await h.post(
        '/api/meetings/done',
        { leadId, closerId: ids.sonia, scheduledAt: passado(2), origin: 'DIRETO' },
        sonia,
      );
      expect(r.status, JSON.stringify(r.body)).toBe(201);
    }
    const [p] = await owner<{ id: string; bonus: number }[]>`
      select id, sdr_bonus_cents as bonus from products
       where closer_id = ${ids.sonia!} and sdr_bonus_cents > 0 and mentoria is null and active
       order by name limit 1`;
    const registrar = async (leadId: string) => {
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
    };
    // Venda registrada direto: nenhuma marcação é criada.
    await registrar(direta);
    expect(await owner`select 1 from sdr_sale_marks where lead_id = ${direta}`).toHaveLength(0);
    // "Marcar venda" no lead dela, com ela de closer: a venda conta e a renda vale R$ 0, antes e
    // depois de registrar.
    const marca = await h.post(
      `/api/leads/${marcada}/sale-mark`,
      { version: await versao(marcada), productId: p!.id, method: 'PIX' },
      sonia,
    );
    expect(marca.status, JSON.stringify(marca.body)).toBe(201);
    const renda = () =>
      owner<{ bonus_cents: number }[]>`
        select bonus_cents from sdr_sale_marks where lead_id = ${marcada} and canceled_at is null`;
    expect(await renda()).toEqual([{ bonus_cents: 0 }]);
    const painel = async () =>
      (await h.post('/api/reports/search', { period: 'TODAY' }, sonia)).body;
    expect((await painel()).saleBonus).toMatchObject({ cents: 0, count: 0, semValor: true });
    await registrar(marcada);
    expect(await renda()).toEqual([{ bonus_cents: 0 }]);
    const r = await h.post('/api/reports/search', { period: 'TODAY' }, sonia);
    expect(r.body.saleBonus).toMatchObject({ cents: 0, count: 0, byProduct: [] });
    expect(r.body.metrics.sales).toBe(2);
  });

  it('o CSV do período leva o mesmo valor por reuniões que a tela dela (NPAC-98)', async () => {
    const sonia = await soniaAtuaComoSdr();
    const doAle = await novoLead(ale, '@csv.ale');
    const dela = await novoLead(sonia, '@csv.sonia');
    const feita = async (cookie: string, leadId: string, closerId: string) => {
      const r = await h.post(
        '/api/meetings/done',
        { leadId, closerId, scheduledAt: passado(2), origin: 'DIRETO' },
        cookie,
      );
      expect(r.status, JSON.stringify(r.body)).toBe(201);
    };
    const periodo = { period: 'RANGE', from: dia(new Date(passado(3))), to: dia(new Date()) };
    const csv = async (cookie: string) => {
      const r = await h.post('/api/reports/export', periodo, cookie);
      expect(r.status).toBe(200);
      return r.text;
    };
    const conferir = async (valor: string, realizadas: number) => {
      const tela = (await h.post('/api/reports/search', periodo, sonia)).body;
      expect((tela.asSdr.meetingValueCents / 100).toFixed(2).replace('.', ',')).toBe(valor);
      expect(tela.metrics.done).toBe(realizadas);
      const texto = await csv(sonia);
      expect(texto).toContain(`"Valor por reuniões realizadas (R$)";"${valor}"`);
      // As contagens seguem as da tela, que cobre também as reuniões em que ela é a closer.
      expect(texto).toContain(`"Realizadas";"${realizadas}"`);
    };
    // Ela é a closer do lead do Ale: a reunião conta na tela dela, o ganho é do Ale.
    await feita(ale, doAle, ids.sonia!);
    await conferir('0,00', 1);
    // Lead dela com outro closer: o ganho é dela (P1 = R$ 7).
    await feita(sonia, dela, ids.ronaldo!);
    await conferir('7,00', 2);
    // O SDR comum e a liderança seguem com o valor das reuniões do próprio escopo.
    expect(await csv(ale)).toContain('"Valor por reuniões realizadas (R$)";"7,00"');
    expect(await csv(head)).toContain('"Valor por reuniões realizadas (R$)";"14,00"');
  });

  it('a liderança troca o closer do lead com a venda a registrar e a renda acompanha (NPAC-98)', async () => {
    const sonia = await soniaAtuaComoSdr();
    const produto = async (code: string) =>
      (
        await owner<{ id: string; bonus: number }[]>`
          select id, sdr_bonus_cents as bonus from products where code = ${code}`
      )[0]!;
    const [doRonaldo, daSonia] = [await produto('RDV'), await produto('NACAO_PADRAO')];
    const marcada = async (instagram: string, closerId: string, productId: string) => {
      const leadId = await novoLead(sonia, instagram);
      const r = await h.post(
        '/api/meetings/done',
        { leadId, closerId, scheduledAt: passado(2), origin: 'DIRETO' },
        sonia,
      );
      expect(r.status, JSON.stringify(r.body)).toBe(201);
      const m = await h.post(
        `/api/leads/${leadId}/sale-mark`,
        { version: await versao(leadId), productId, method: 'PIX' },
        sonia,
      );
      expect(m.status, JSON.stringify(m.body)).toBe(201);
      return leadId;
    };
    const trocar = async (leadId: string, closerId: string, cookie: string) => {
      const r = await h.patch(
        `/api/leads/${leadId}`,
        { version: await versao(leadId), closerId },
        cookie,
      );
      expect(r.status, JSON.stringify(r.body)).toBe(200);
    };
    const renda = async () =>
      (await h.post('/api/reports/search', { period: 'TODAY' }, sonia)).body.saleBonus.cents;

    // Lead dela, venda do Ronaldo: paga. O Head passa a venda para ela mesma: deixa de pagar.
    const a = await marcada('@troca.a', ids.ronaldo!, doRonaldo.id);
    expect(await renda()).toBe(doRonaldo.bonus);
    await trocar(a, ids.sonia!, head);
    expect(await renda()).toBe(0);
    // O inverso, pela Diretoria: a venda era dela e passa ao Ronaldo.
    const b = await marcada('@troca.b', ids.sonia!, daSonia.id);
    expect(await renda()).toBe(0);
    await trocar(b, ids.ronaldo!, diretor);
    expect(await renda()).toBe(daSonia.bonus);
    // Registrada a venda, vale o closer dela: trocar o do lead não mexe na renda.
    const c = await marcada('@troca.c', ids.sonia!, daSonia.id);
    const r = await h.post(
      '/api/finance/deals',
      {
        leadId: c,
        productId: daSonia.id,
        closerId: ids.sonia,
        version: await versao(c),
        totalCents: 250000,
        method: 'PIX',
        requestKey: randomUUID(),
      },
      sonia,
    );
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    await trocar(c, ids.ronaldo!, head);
    expect(await renda()).toBe(daSonia.bonus);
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
