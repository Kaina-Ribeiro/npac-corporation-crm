import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { api, closeTestApp, createTestApp, owner, resetAuthState } from './helpers.js';

/**
 * NPAC-91 (Igor, 01/12/2026: "1A, 2A, 3A" e "1A, 2A, 3B"): no-show é resultado da reunião, não etapa.
 * Marcar No-show pede o próximo passo (Novo follow-up, Remarcar reunião ou Lead perdido) na mesma
 * transação; o closer só marca e o lead vai sozinho para Em follow-up, com aviso ao SDR. A etapa No-show
 * saiu do Pipeline. Realizada não muda a etapa: o lead mostra "Reunião realizada" enquanto está no
 * Agendado. O último no-show fica no lead para sempre (marca do card).
 */
let app: NestFastifyApplication;
let h: ReturnType<typeof api>;
let ale: string, sonia: string, ronaldo: string;
let lead: string;
let users: Record<string, string>;
const ids = (name: string) => users[name]!;
const inDays = (d: number) => new Date(Date.now() + d * 86_400_000).toISOString();
let minuto = 0;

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
  sonia = await h.signIn('sonia@npac.com.br');
  ronaldo = await h.signIn('ronaldo@npac.com.br');
  lead = (
    await h.post(
      '/api/leads',
      { name: 'Faltou Ale', instagram: '@faltou.ale', incomeBand: 'R8_15K', source: 'BIO' },
      ale,
    )
  ).body.id;
  await setStage('AGENDADO_DIRETO');
});

const setStage = (key: string, leadId = lead) =>
  owner`update leads set stage_id = (select id from pipeline_stages where key = ${key}) where id = ${leadId}`;
const stageOf = async (leadId = lead) =>
  (
    await owner<{ key: string }[]>`
      select s.key from leads l join pipeline_stages s on s.id = l.stage_id where l.id = ${leadId}`
  )[0]!.key;
/** Reunião da Sônia com o lead, horas atrás (ou no futuro, com horas negativas). */
async function meeting(hoursAgo = 2, outcome: string | null = null, leadId = lead) {
  const [m] = await owner<{ id: string; version: number; scheduled_at: Date }[]>`
    insert into meetings (lead_id, closer_id, scheduled_at, origin, outcome, outcome_at, created_by)
    values (${leadId}, ${ids('sonia')},
      now() - make_interval(hours => ${hoursAgo}) - make_interval(mins => ${++minuto}), 'DIRETO',
      ${outcome}::meeting_outcome, case when ${outcome}::text is null then null else now() end,
      ${ids('ale')})
    returning id, version, scheduled_at`;
  return m!;
}
const outcome = (id: string, body: object, cookie = ale) =>
  h.post(`/api/meetings/${id}/outcome`, body, cookie);
const kinds = async (leadId = lead) =>
  (
    await owner<{ kind: string; fields: string[] }[]>`
      select kind, fields from lead_timeline where lead_id = ${leadId}`
  )
    .map((t) => `${t.kind}:${t.fields.join(',')}`)
    .sort();
const outcomeOf = async (id: string) =>
  (await owner<{ outcome: string | null }[]>`select outcome from meetings where id = ${id}`)[0]!
    .outcome;

describe('No-show pede o próximo passo (SDR e liderança)', () => {
  it('sem o próximo passo é recusado e nada muda', async () => {
    const m = await meeting();
    const res = await outcome(m.id, { version: m.version, outcome: 'NO_SHOW' });
    expect(res.status, res.text).toBe(400);
    expect(res.body.message).toBe('Escolha o próximo passo.');
    expect(await outcomeOf(m.id)).toBeNull();
    expect(await stageOf()).toBe('AGENDADO_DIRETO');
  });

  it('Novo follow-up: Em follow-up com a data, tudo numa transação', async () => {
    const m = await meeting();
    const at = inDays(1);
    const res = await outcome(m.id, {
      version: m.version,
      outcome: 'NO_SHOW',
      next: 'FOLLOW_UP',
      at,
    });
    expect(res.status, res.text).toBe(200);
    expect(await outcomeOf(m.id)).toBe('NO_SHOW');
    expect(await stageOf()).toBe('EM_FOLLOW');
    const [l] = await owner<{ next_contact_at: Date }[]>`
      select next_contact_at from leads where id = ${lead}`;
    expect(l!.next_contact_at.toISOString()).toBe(at);
    expect(await kinds()).toEqual(
      ['lead.created:', 'meeting.no_show:outcome', 'lead.moved:stageKey,nextContactAt'].sort(),
    );
    // A marca do card: o último no-show, pelo horário da reunião.
    const dto = (await h.get(`/api/leads/${lead}`, ale)).body;
    expect(dto.ultimoNoShow).toBe(m.scheduled_at.toISOString());
  });

  it('Remarcar reunião: reunião nova de follow-up e Agendado do Follow', async () => {
    const m = await meeting();
    const at = inDays(2);
    const res = await outcome(m.id, {
      version: m.version,
      outcome: 'NO_SHOW',
      next: 'MEETING',
      at,
      closerId: ids('sonia'),
    });
    expect(res.status, res.text).toBe(200);
    expect(await stageOf()).toBe('AGENDADO_FOLLOW');
    const rows = await owner<{ scheduled_at: Date; origin: string; outcome: string | null }[]>`
      select scheduled_at, origin, outcome from meetings where lead_id = ${lead} order by scheduled_at`;
    expect(rows.map((r) => [r.scheduled_at.toISOString(), r.origin, r.outcome])).toEqual([
      [m.scheduled_at.toISOString(), 'DIRETO', 'NO_SHOW'],
      [at, 'FOLLOW', null],
    ]);
    expect(await kinds()).toEqual(
      [
        'lead.created:',
        'meeting.no_show:outcome',
        'lead.moved:stageKey',
        'meeting.scheduled:',
      ].sort(),
    );
    // Remarcar pede o closer.
    const m2 = await meeting(5);
    const semCloser = await outcome(m2.id, {
      version: m2.version,
      outcome: 'NO_SHOW',
      next: 'MEETING',
      at: inDays(3),
    });
    expect(semCloser.status).toBe(400);
  });

  it('Lead perdido: Sem Perfil sem motivo e a reunião futura é cancelada', async () => {
    const m = await meeting();
    const futura = await meeting(-48);
    const res = await outcome(m.id, { version: m.version, outcome: 'NO_SHOW', next: 'LOST' });
    expect(res.status, res.text).toBe(200);
    expect(await stageOf()).toBe('PERDIDO');
    const [l] = await owner<{ lost_reason: string | null }[]>`
      select lost_reason from leads where id = ${lead}`;
    expect(l!.lost_reason).toBeNull();
    const [f] = await owner<{ canceled_at: Date | null }[]>`
      select canceled_at from meetings where id = ${futura.id}`;
    expect(f!.canceled_at).not.toBeNull();
  });

  it('data no passado, próximo passo fora do No-show e Lead perdido com data são recusados', async () => {
    const m = await meeting();
    for (const body of [
      { version: m.version, outcome: 'NO_SHOW', next: 'FOLLOW_UP', at: inDays(-1) },
      { version: m.version, outcome: 'NO_SHOW', next: 'FOLLOW_UP' },
      { version: m.version, outcome: 'DONE', next: 'FOLLOW_UP', at: inDays(1) },
      { version: m.version, outcome: 'NO_SHOW', next: 'LOST', at: inDays(1) },
    ]) {
      const res = await outcome(m.id, body);
      expect(res.status, JSON.stringify(body)).toBe(400);
    }
    expect(await outcomeOf(m.id)).toBeNull();
  });

  it('a liderança, ao corrigir Realizada para No-show, também escolhe o caminho (3A)', async () => {
    const m = await meeting(2, 'DONE');
    const sem = await outcome(m.id, { version: m.version, outcome: 'NO_SHOW' }, ronaldo);
    expect(sem.status, sem.text).toBe(400);
    const res = await outcome(
      m.id,
      { version: m.version, outcome: 'NO_SHOW', next: 'FOLLOW_UP', at: inDays(1) },
      ronaldo,
    );
    expect(res.status, res.text).toBe(200);
    expect(await stageOf()).toBe('EM_FOLLOW');
  });
});

describe('closer marca No-show (1A)', () => {
  it('o lead vai sozinho para Em follow-up e o SDR recebe o aviso', async () => {
    const m = await meeting();
    const res = await outcome(m.id, { version: m.version, outcome: 'NO_SHOW' }, sonia);
    expect(res.status, res.text).toBe(200);
    expect(await outcomeOf(m.id)).toBe('NO_SHOW');
    expect(await stageOf()).toBe('EM_FOLLOW');
    const avisos = await owner<{ user_id: string; kind: string }[]>`
      select n.user_id, t.kind from notifications n join lead_timeline t on t.id = n.timeline_id`;
    expect(avisos).toContainEqual({ user_id: ids('ale'), kind: 'meeting.no_show' });
    const inbox = await h.get('/api/notifications', ale);
    expect(JSON.stringify(inbox.body)).toContain('meeting.no_show');
  });

  it('com outra reunião marcada, o lead fica onde está', async () => {
    const m = await meeting();
    await meeting(-24);
    const res = await outcome(m.id, { version: m.version, outcome: 'NO_SHOW' }, sonia);
    expect(res.status, res.text).toBe(200);
    expect(await stageOf()).toBe('AGENDADO_DIRETO');
  });

  it('o closer não escolhe o próximo passo', async () => {
    const m = await meeting();
    const res = await outcome(
      m.id,
      { version: m.version, outcome: 'NO_SHOW', next: 'FOLLOW_UP', at: inDays(1) },
      sonia,
    );
    expect(res.status, res.text).toBe(403);
    expect(await outcomeOf(m.id)).toBeNull();
  });
});

describe('Realizada e as marcas do lead', () => {
  it('Realizada não muda a etapa; o lead mostra a reunião realizada só no Agendado (2A)', async () => {
    const m = await meeting();
    const res = await outcome(m.id, { version: m.version, outcome: 'DONE' }, sonia);
    expect(res.status, res.text).toBe(200);
    expect(await stageOf()).toBe('AGENDADO_DIRETO');
    const dto = (await h.get(`/api/leads/${lead}`, ale)).body;
    expect(dto.reuniaoRealizada).toBe(m.scheduled_at.toISOString());
    expect(dto.ultimoNoShow).toBeNull();
    const pipeline = (await h.post('/api/leads/pipeline/search', {}, ale)).body as {
      stage: { key: string };
      items: { id: string; reuniaoRealizada: string | null }[];
    }[];
    const card = pipeline.flatMap((c) => c.items).find((i) => i.id === lead);
    expect(card?.reuniaoRealizada).toBe(m.scheduled_at.toISOString());
    // Fora do Agendado, o aviso some.
    await setStage('EM_FOLLOW');
    expect((await h.get(`/api/leads/${lead}`, ale)).body.reuniaoRealizada).toBeNull();
  });

  it('a marca do No-show fica mesmo depois de outra reunião (3B)', async () => {
    const faltou = await meeting(48, 'NO_SHOW');
    await meeting(2, 'DONE');
    await setStage('AGENDADO_FOLLOW');
    const dto = (await h.get(`/api/leads/${lead}`, ale)).body;
    expect(dto.ultimoNoShow).toBe(faltou.scheduled_at.toISOString());
    expect(dto.reuniaoRealizada).not.toBeNull();
    const pipeline = (await h.post('/api/leads/pipeline/search', {}, ale)).body as {
      items: { id: string; ultimoNoShow: string | null }[];
    }[];
    const card = pipeline.flatMap((c) => c.items).find((i) => i.id === lead);
    expect(card?.ultimoNoShow).toBe(faltou.scheduled_at.toISOString());
  });
});

describe('a etapa No-show saiu do Pipeline (2A)', () => {
  it('não aparece no catálogo nem no Pipeline, e ninguém move para ela', async () => {
    const catalog = (await h.get('/api/leads/catalog', ale)).body as { stages: { key: string }[] };
    expect(catalog.stages.map((s) => s.key)).not.toContain('NO_SHOW');
    const pipeline = (await h.post('/api/leads/pipeline/search', {}, ronaldo)).body as {
      stage: { key: string };
    }[];
    expect(pipeline.map((c) => c.stage.key)).not.toContain('NO_SHOW');
    const res = await h.patch(`/api/leads/${lead}`, { version: 1, stageKey: 'NO_SHOW' }, ale);
    expect(res.status).toBe(400);
  });
});
