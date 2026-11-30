import { randomUUID } from 'node:crypto';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { somarMes } from '@npac/shared/dashboard-mes';
import { brasiliaDay } from '@npac/shared/screen-prefs';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { api, closeTestApp, createTestApp, owner, resetAuthState } from './helpers.js';

// NPAC-88 (Igor, 30/11/2026, "1A, 2A"): o Dashboard escolhe um mês já fechado. A busca recebe
// `month` com o período do mês: o mês inteiro, comparado com o mês anterior inteiro. A lista de
// meses vai até o primeiro mês com dado que a pessoa enxerga.
let app: NestFastifyApplication, h: ReturnType<typeof api>;
let ale: string, head: string, igor: string;
const atual = brasiliaDay().slice(0, 7);
const escolhido = somarMes(atual, -2);
const anterior = somarMes(atual, -3);
const diasNoMes = (mes: string) =>
  new Date(Date.UTC(Number(mes.slice(0, 4)), Number(mes.slice(5, 7)), 0)).getUTCDate();
/** Início do dia 1º do mês em Brasília (UTC−3), como o servidor calcula. */
const inicio = (mes: string) => new Date(`${mes}-01T03:00:00.000Z`).toISOString();

beforeAll(async () => {
  app = await createTestApp();
  h = api(app);
});
afterAll(async () => closeTestApp(app));
beforeEach(async () => {
  await resetAuthState();
  await owner`truncate lgpd_requests, chat_reads, chat_messages, chat_members, payments, deals, lead_notes, lead_tasks, notifications, lead_timeline, meeting_reminders_sent, meeting_confirmations, meetings, form_responses, sdr_sale_marks, leads`;
  ale = await h.signIn('ale@npac.com.br');
  head = await h.signIn('ronaldo@npac.com.br');
  igor = await h.signIn('igor@npac.com.br');
  const murilo = await h.signIn('murilo@npac.com.br');
  const create = async (cookie: string, instagram: string) => {
    const r = await h.post(
      '/api/leads',
      { name: `Mês ${instagram}`, instagram, incomeBand: 'R8_15K', source: 'BIO' },
      cookie,
    );
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    return r.body as { id: string };
  };
  // Lead da ale no mês escolhido; do murilo, no mês anterior, com uma venda no último dia dele.
  const daAle = await create(ale, '@mes.ale');
  const doMurilo = await create(murilo, '@mes.murilo');
  const [p] = await owner<{ id: string; closer_id: string }[]>`
    select id, closer_id from products where code='NACAO_PROMO'`;
  const deal = await h.post(
    '/api/finance/deals',
    {
      leadId: doMurilo.id,
      productId: p!.id,
      closerId: p!.closer_id,
      version: 1,
      totalCents: 100000,
      method: 'PIX',
      requestKey: randomUUID(),
    },
    head,
  );
  expect(deal.status, JSON.stringify(deal.body)).toBe(201);
  const ultimo = `${anterior}-${diasNoMes(anterior)}T15:00:00-03:00`;
  await owner`update leads set created_at = ${`${escolhido}-15T12:00:00-03:00`} where id = ${daAle.id}`;
  await owner`update leads set created_at = ${`${anterior}-10T12:00:00-03:00`} where id = ${doMurilo.id}`;
  await owner`update deals set closed_at = ${ultimo} where id = ${deal.body.id}`;
  await owner`update payments set paid_at = ${ultimo} where deal_id = ${deal.body.id}`;
});

describe('busca de um mês fechado', () => {
  it('traz o mês inteiro e compara com o mês anterior inteiro', async () => {
    const r = await h.post('/api/reports/search', { period: 'MONTH', month: escolhido }, head);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.metrics.leads).toBe(1);
    expect(r.body.from).toBe(inicio(escolhido));
    expect(r.body.to).toBe(inicio(somarMes(escolhido, 1)));
    expect(r.body.daily).toHaveLength(diasNoMes(escolhido));
    expect(r.body.daily[0].date).toBe(`${escolhido}-01`);
    // A venda do último dia do mês anterior entra na comparação, mesmo com meses de tamanhos diferentes.
    expect(r.body.previousDaily).toHaveLength(diasNoMes(anterior));
    expect(r.body.previousDaily[0].date).toBe(`${anterior}-01`);
    const prev = r.body.previousDaily.reduce(
      (a: number, d: { soldCents: number }) => a + d.soldCents,
      0,
    );
    expect(prev).toBe(100000);
  });

  it('o mês anterior conta a venda como mês escolhido', async () => {
    const r = await h.post('/api/reports/search', { period: 'MONTH', month: anterior }, head);
    expect(r.status).toBe(200);
    expect(r.body.metrics.sales).toBe(1);
    expect(r.body.metrics.soldCents).toBe(100000);
    expect(r.body.metrics.leads).toBe(1);
  });

  it('o mês atual é o mesmo que o período do mês', async () => {
    const mes = await h.post('/api/reports/search', { period: 'MONTH', month: atual }, head);
    const padrao = await h.post('/api/reports/search', { period: 'MONTH' }, head);
    expect(mes.status).toBe(200);
    expect(mes.body.metrics).toEqual(padrao.body.metrics);
    expect(mes.body.daily).toEqual(padrao.body.daily);
    expect(mes.body.previousDaily).toEqual(padrao.body.previousDaily);
  });

  it('recusa mês futuro, mês inválido e mês fora do período do mês', async () => {
    const futuro = await h.post(
      '/api/reports/search',
      { period: 'MONTH', month: somarMes(atual, 1) },
      head,
    );
    expect(futuro.status).toBe(400);
    expect(
      (await h.post('/api/reports/search', { period: 'MONTH', month: '2026-13' }, head)).status,
    ).toBe(400);
    expect(
      (await h.post('/api/reports/search', { period: 'TODAY', month: escolhido }, head)).status,
    ).toBe(400);
  });

  it('o SDR vê o mês escolhido no escopo dele, sem a comparação de venda', async () => {
    const r = await h.post('/api/reports/search', { period: 'MONTH', month: escolhido }, ale);
    expect(r.status).toBe(200);
    expect(r.body.metrics.leads).toBe(1);
    expect(r.body.daily).toHaveLength(diasNoMes(escolhido));
    expect(r.body.previousDaily).toEqual([]);
  });

  it('o resumo e o relatório do período aceitam o mês', async () => {
    expect(
      (await h.post('/api/reports/summary', { period: 'MONTH', month: escolhido }, head)).status,
    ).toBe(200);
    expect(
      (await h.post('/api/reports/export', { period: 'MONTH', month: escolhido }, head)).status,
    ).toBe(200);
  });
});

describe('primeiro mês com dado (1A)', () => {
  it('a liderança vê o primeiro mês do CRM; o SDR, o primeiro dele', async () => {
    expect((await h.get('/api/reports/months', head)).body).toEqual({ first: anterior });
    expect((await h.get('/api/reports/months', ale)).body).toEqual({ first: escolhido });
  });

  it('sem nenhum dado visível, nenhum mês', async () => {
    expect((await h.get('/api/reports/months', igor)).body).toEqual({ first: null });
  });
});
