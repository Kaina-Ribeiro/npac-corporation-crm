import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { api, closeTestApp, createTestApp, owner, resetAuthState } from './helpers.js';

/**
 * NPAC-105 (Igor, 02/12/2026): "criei o lead, ele ficou em criando relacionamento e quando agendei a
 * reunião ele continuou na aba criando relacionamento". O "Agendar reunião" da ficha (POST /meetings)
 * leva o lead para o Agendado, como o "Agendou reunião" do Concluir tarefa (NPAC-67).
 */
let app: NestFastifyApplication;
let h: ReturnType<typeof api>;
let ale: string, head: string;
let users: Record<string, string>;
let lead: string;
const inDays = (d: number) => new Date(Date.now() + d * 86_400_000).toISOString();

beforeAll(async () => {
  app = await createTestApp();
  h = api(app);
  const rows = await owner<{ id: string; email: string }[]>`select id, email from "user"`;
  users = Object.fromEntries(rows.map((u) => [u.email.split('@')[0], u.id]));
});
afterAll(async () => closeTestApp(app));
beforeEach(async () => {
  await resetAuthState();
  await owner`truncate lgpd_requests, chat_reads, chat_messages, chat_members, payments, deals, lead_notes, lead_tasks, notifications, lead_timeline, meeting_reminders_sent, meeting_confirmations, meetings, form_responses, sdr_sale_marks, leads`;
  ale = await h.signIn('ale@npac.com.br');
  head = await h.signIn('ronaldo@npac.com.br');
  const res = await h.post(
    '/api/leads',
    { name: 'Ficha Ale', instagram: '@ficha.ale', incomeBand: 'R8_15K', source: 'BIO' },
    ale,
  );
  expect(res.status).toBe(201);
  lead = res.body.id;
});

const state = async () =>
  (
    await owner<{ key: string; version: number }[]>`
      select s.key, l.version from leads l join pipeline_stages s on s.id = l.stage_id
      where l.id = ${lead}`
  )[0]!;
const setStage = (key: string) =>
  owner`update leads set stage_id = (select id from pipeline_stages where key = ${key}) where id = ${lead}`;
const kinds = async () =>
  (
    await owner<{ kind: string; fields: string[] }[]>`
      select kind, fields from lead_timeline where lead_id = ${lead}`
  )
    .map((t) => `${t.kind}:${t.fields.join(',')}`)
    .sort();
const schedule = (extra: object = {}, cookie = ale) =>
  h.post(
    '/api/meetings',
    { leadId: lead, closerId: users.sonia, scheduledAt: inDays(1), origin: 'DIRETO', ...extra },
    cookie,
  );

describe('agendar a reunião pela ficha leva o lead para o Agendado', () => {
  it('de Criando Relacionamento vai para Agendado Direto, com a mudança no histórico', async () => {
    const before = await state();
    expect(before.key).toBe('SONDAGEM');
    expect((await schedule()).status).toBe(201);
    const after = await state();
    expect(after.key).toBe('AGENDADO_DIRETO');
    expect(after.version).toBe(before.version + 1);
    expect(await kinds()).toEqual(['lead.created:', 'lead.moved:stageKey', 'meeting.scheduled:']);
  });

  it('de Em follow-up vai para Agendado do Follow', async () => {
    await setStage('EM_FOLLOW');
    expect((await schedule({ origin: 'FOLLOW' })).status).toBe(201);
    expect((await state()).key).toBe('AGENDADO_FOLLOW');
  });

  it('a liderança agendando pela ficha também move', async () => {
    expect((await schedule({}, head)).status).toBe(201);
    expect((await state()).key).toBe('AGENDADO_DIRETO');
  });

  it.each(['AGENDADO_DIRETO', 'AGENDADO_FOLLOW', 'AGENDOU_PAGAMENTO', 'PERDIDO'])(
    'em %s o lead fica onde está',
    async (key) => {
      await setStage(key);
      const before = await state();
      expect((await schedule()).status).toBe(201);
      expect(await state()).toEqual(before);
      expect(await kinds()).toEqual(['lead.created:', 'meeting.scheduled:']);
    },
  );

  it('reunião recusada não muda a etapa', async () => {
    expect((await schedule({ closerId: users.ale })).status).toBe(400);
    expect((await state()).key).toBe('SONDAGEM');
    expect((await schedule()).status).toBe(201);
    await setStage('SONDAGEM');
    // Mesmo horário de uma reunião em aberto (NPAC-82).
    const [m] = await owner<{ scheduled_at: Date }[]>`
      select scheduled_at from meetings where lead_id = ${lead}`;
    const again = await schedule({ scheduledAt: m!.scheduled_at.toISOString() });
    expect(again.status).toBe(409);
    expect((await state()).key).toBe('SONDAGEM');
  });

  describe('da etapa do "Ligar para a pessoa" (NPAC-87)', () => {
    let ligacoes: string;
    beforeEach(async () => {
      const [s] = await owner<{ id: string }[]>`
        insert into pipeline_stages (key, label, position, call_target, unknown_income)
        values ('C_LIGA0105', 'Ligações', 99, true, true) returning id`;
      ligacoes = s!.id;
    });
    afterEach(async () => {
      await owner`update leads set stage_id = (select id from pipeline_stages where key = 'SONDAGEM')
        where stage_id = ${ligacoes}`;
      await owner`delete from pipeline_stages where id = ${ligacoes}`;
    });
    it('vai para Agendado do Follow', async () => {
      await setStage('C_LIGA0105');
      expect((await schedule({ origin: 'FOLLOW' })).status).toBe(201);
      expect((await state()).key).toBe('AGENDADO_FOLLOW');
    });
  });
});
