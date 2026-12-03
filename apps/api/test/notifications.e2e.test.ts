import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { api, closeTestApp, createTestApp, owner, resetAuthState } from './helpers.js';

let app: NestFastifyApplication;
let h: ReturnType<typeof api>;
let ids: Record<string, string>;
let ale: string, sonia: string, murilo: string, head: string, leadId: string;
beforeAll(async () => {
  app = await createTestApp();
  h = api(app);
  const users = await owner<{ id: string; email: string }[]>`select id, email from "user"`;
  ids = Object.fromEntries(users.map((u) => [u.email.split('@')[0], u.id]));
});
afterAll(async () => closeTestApp(app));
beforeEach(async () => {
  await resetAuthState();
  await owner`truncate lgpd_requests, chat_reads, chat_messages, chat_members, payments, deals, lead_notes, lead_tasks, notifications, lead_timeline, meeting_reminders_sent, meeting_confirmations, meetings, form_responses, sdr_sale_marks, leads`;
  ale = await h.signIn('ale@npac.com.br');
  sonia = await h.signIn('sonia@npac.com.br');
  murilo = await h.signIn('murilo@npac.com.br');
  head = await h.signIn('ronaldo@npac.com.br');
  await owner`update "user" set two_factor_enabled = true where email = 'ronaldo@npac.com.br'`;
  // O Head cadastra para o Ale: o Ale é avisado de que recebeu um lead.
  const res = await h.post(
    '/api/leads',
    {
      name: 'Lead avisado',
      instagram: '@lead.avisado',
      incomeBand: 'R5_8K',
      source: 'BIO',
      tier: 'P1',
      sdrId: ids.ale,
    },
    head,
  );
  expect(res.status).toBe(201);
  leadId = res.body.id;
});

it('avisa o SDR e o closer do lead, nunca quem fez nem quem está fora', async () => {
  const mine = await h.get('/api/notifications', ale);
  expect(mine.status).toBe(200);
  expect(mine.body.unread).toBe(1);
  expect(mine.body.items[0]).toMatchObject({
    kind: 'lead.created',
    actorName: expect.any(String),
    leadId,
    leadName: 'Lead avisado',
    read: false,
  });
  expect((await h.get('/api/notifications', head)).body.unread).toBe(0);

  // Ale agenda com a Sônia: a Sônia é avisada, o Ale (autor) não ganha aviso novo.
  const m = await h.post(
    '/api/meetings',
    {
      leadId,
      closerId: ids.sonia,
      scheduledAt: new Date(Date.now() + 60 * 60_000).toISOString(),
      origin: 'DIRETO',
    },
    ale,
  );
  expect(m.status).toBe(201);
  const s = await h.get('/api/notifications', sonia);
  expect(s.body.items.map((i: { kind: string }) => i.kind)).toEqual(['meeting.scheduled']);
  // A reunião em menos de 2h aparece em "Agora" para a closer.
  expect(s.body.soon).toHaveLength(1);
  expect(s.body.soon[0]).toMatchObject({ leadId, leadName: 'Lead avisado' });
  expect((await h.get('/api/notifications', ale)).body.unread).toBe(1);
  expect((await h.get('/api/notifications', murilo)).body).toMatchObject({ unread: 0, items: [] });
});

it('marcar como lido vale só para quem lê', async () => {
  expect((await h.post('/api/notifications/read', {}, ale)).status).toBe(200);
  const mine = await h.get('/api/notifications', ale);
  expect(mine.body.unread).toBe(0);
  expect(mine.body.items[0].read).toBe(true);
  // Ninguém consegue ler ou marcar aviso de outra pessoa (RLS).
  const [n] = await owner<{ read_at: Date | null }[]>`select read_at from notifications`;
  expect(n!.read_at).not.toBeNull();
  await owner`update notifications set read_at = null`;
  await h.post('/api/notifications/read', {}, murilo);
  expect((await h.get('/api/notifications', ale)).body.unread).toBe(1);
});

it('conta follow-ups atrasados do próprio SDR', async () => {
  await owner`update leads set next_contact_at = now() - interval '3 days' where id = ${leadId}`;
  expect((await h.get('/api/notifications', ale)).body.overdue).toBe(1);
  expect((await h.get('/api/notifications', murilo)).body.overdue).toBe(0);
});

// NPAC-101 (Igor, 02/12/2026, "1A"): o SDR é avisado quando o closer do lead muda a etapa.
describe('troca de etapa pelo closer', () => {
  const avisos = async (who: string) =>
    (await h.get('/api/notifications', who)).body.items.map((i: { kind: string }) => i.kind);
  const mover = async (stageKey: string, who: string) => {
    const [l] = await owner<{ version: number }[]>`select version from leads where id = ${leadId}`;
    return h.patch(`/api/leads/${leadId}`, { version: l!.version, stageKey }, who);
  };
  const reuniao = async (closerId: string, horas = 1) => {
    const m = await h.post(
      '/api/meetings',
      {
        leadId,
        closerId,
        scheduledAt: new Date(Date.now() + horas * 3600_000).toISOString(),
        origin: 'DIRETO',
      },
      ale,
    );
    expect(m.status).toBe(201);
    return m.body as { id: string };
  };

  it('avisa o dono do lead e só ele', async () => {
    await reuniao(ids.sonia!);
    expect((await mover('EM_FOLLOW', sonia)).status).toBe(200);
    expect(await avisos(ale)).toEqual(['lead.moved', 'lead.created']);
    expect(await avisos(sonia)).toEqual(['meeting.scheduled']);
  });

  it('o dono mudando a própria etapa não avisa ninguém', async () => {
    await reuniao(ids.sonia!);
    expect((await mover('EM_FOLLOW', ale)).status).toBe(200);
    expect(await avisos(ale)).toEqual(['lead.created']);
    expect(await avisos(sonia)).toEqual(['meeting.scheduled']);
  });

  it('liderança só avisa quando é o closer daquele lead', async () => {
    expect((await mover('EM_FOLLOW', head)).status).toBe(200);
    expect(await avisos(ale)).toEqual(['lead.created']);
    await reuniao(ids.ronaldo!);
    expect((await mover('SONDAGEM', head)).status).toBe(200);
    expect(await avisos(ale)).toEqual(['lead.moved', 'lead.created']);
  });

  it('no-show do closer dá um aviso só, mesmo mudando a etapa junto', async () => {
    const m = await reuniao(ids.sonia!);
    await owner`update meetings set scheduled_at = now() - interval '1 hour' where id = ${m.id}`;
    const [v] = await owner<{ version: number }[]>`select version from meetings where id = ${m.id}`;
    await owner`update leads set stage_id = (select id from pipeline_stages where key = 'AGENDADO_DIRETO') where id = ${leadId}`;
    const r = await h.post(
      `/api/meetings/${m.id}/outcome`,
      { version: v!.version, outcome: 'NO_SHOW' },
      sonia,
    );
    expect(r.status).toBeLessThan(300);
    const [t] = await owner<
      { n: number }[]
    >`select count(*)::int as n from lead_timeline
      where lead_id = ${leadId} and kind = 'lead.moved' and actor_id = ${ids.sonia!}`;
    // A troca do SDR ao agendar (NPAC-105) fica fora da conta: aqui vale a do closer.
    expect(t!.n).toBe(1);
    expect(await avisos(ale)).toEqual(['meeting.no_show', 'lead.created']);
  });
});
