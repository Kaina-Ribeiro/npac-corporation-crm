import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { api, closeTestApp, createTestApp, owner, resetAuthState } from './helpers.js';

/**
 * NPAC-107 (Igor, 03/12/2026: "1A, 2A, 3A, 4A"), os casos parecidos com o NPAC-105:
 * 1A cancelou a única reunião → Em follow-up; 2A "Remarcado" pede a nova data na hora; 3A mover para Sem
 * Perfil cancela a reunião marcada; 4A trocou o SDR → as tarefas abertas vão para o novo.
 * NPAC-108 (Igor, 03/12/2026, "1A"): no "Remarcado" do closer, ele mesmo põe a nova data.
 */
let app: NestFastifyApplication;
let h: ReturnType<typeof api>;
let ale: string, murilo: string, sonia: string, ronaldo: string;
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
  murilo = await h.signIn('murilo@npac.com.br');
  sonia = await h.signIn('sonia@npac.com.br');
  ronaldo = await h.signIn('ronaldo@npac.com.br');
  lead = (
    await h.post(
      '/api/leads',
      { name: 'Segue Ale', instagram: '@segue.ale', incomeBand: 'R8_15K', source: 'BIO' },
      ale,
    )
  ).body.id;
  await setStage('AGENDADO_DIRETO');
});

const setStage = (key: string) =>
  owner`update leads set stage_id = (select id from pipeline_stages where key = ${key}) where id = ${lead}`;
const state = async () =>
  (
    await owner<{ key: string; version: number; next: Date | null }[]>`
      select s.key, l.version, l.next_contact_at as next
      from leads l join pipeline_stages s on s.id = l.stage_id where l.id = ${lead}`
  )[0]!;
const stageOf = async () => (await state()).key;
const version = async () => (await state()).version;
/** Reunião do lead daqui a `hours` horas (negativo = já passou), da Sônia por padrão. */
async function meeting(hours: number, outcome: string | null = null, closer = 'sonia') {
  const [m] = await owner<{ id: string; version: number }[]>`
    insert into meetings (lead_id, closer_id, scheduled_at, origin, outcome, outcome_at, created_by)
    values (${lead}, ${ids(closer)},
      now() + make_interval(hours => ${hours}) + make_interval(mins => ${++minuto}), 'DIRETO',
      ${outcome}::meeting_outcome, case when ${outcome}::text is null then null else now() end,
      ${ids('ale')})
    returning id, version`;
  return m!;
}
const rows = () =>
  owner<{ id: string; origin: string; outcome: string | null; at: Date; canceled: boolean }[]>`
    select id, origin, outcome, scheduled_at as at, canceled_at is not null as canceled
    from meetings where lead_id = ${lead} order by scheduled_at`;
const canceled = async (id: string) => (await rows()).find((m) => m.id === id)!.canceled;
const kinds = async () =>
  (
    await owner<{ kind: string; fields: string[] }[]>`
      select kind, fields from lead_timeline where lead_id = ${lead}`
  )
    .map((t) => `${t.kind}:${t.fields.join(',')}`)
    .sort();
const cancel = (m: { id: string; version: number }, cookie = ale) =>
  h.post(`/api/meetings/${m.id}/cancel`, { version: m.version }, cookie);
const outcome = (m: { id: string; version: number }, body: object, cookie = ale) =>
  h.post(`/api/meetings/${m.id}/outcome`, { version: m.version, ...body }, cookie);

describe('1A: cancelar a única reunião devolve o lead para Em follow-up', () => {
  it.each(['AGENDADO_DIRETO', 'AGENDADO_FOLLOW'])('de %s, com o histórico', async (from) => {
    await setStage(from);
    const contato = inDays(3);
    await owner`update leads set next_contact_at = ${contato} where id = ${lead}`;
    const before = await state();
    const m = await meeting(24);
    const res = await cancel(m);
    expect(res.status, res.text).toBe(200);
    expect(await canceled(m.id)).toBe(true);
    const after = await state();
    expect(after.key).toBe('EM_FOLLOW');
    expect(after.version).toBe(before.version + 1);
    // A data de contato que o SDR já tinha continua.
    expect(after.next!.toISOString()).toBe(contato);
    expect(await kinds()).toEqual(
      ['lead.created:', 'lead.moved:stageKey', 'meeting.canceled:canceledAt'].sort(),
    );
  });

  it('a única que sobrou, depois de uma realizada, também', async () => {
    await setStage('AGENDADO_FOLLOW');
    await meeting(-48, 'DONE');
    expect((await cancel(await meeting(24))).status).toBe(200);
    expect(await stageOf()).toBe('EM_FOLLOW');
  });

  it.each([
    ['outra marcada', 48],
    ['outra que já passou sem resultado', -3],
  ])('com %s, o lead fica no Agendado', async (_nome, hours) => {
    await meeting(hours);
    expect((await cancel(await meeting(24))).status).toBe(200);
    expect(await stageOf()).toBe('AGENDADO_DIRETO');
  });

  it.each(['PERDIDO', 'AGENDOU_PAGAMENTO', 'SONDAGEM'])(
    'fora do Agendado (%s) o lead fica',
    async (key) => {
      await setStage(key);
      expect((await cancel(await meeting(24))).status).toBe(200);
      expect(await stageOf()).toBe(key);
    },
  );

  it('o closer cancela: o lead volta para Em follow-up e o closer deixa de vê-lo', async () => {
    const res = await cancel(await meeting(24), sonia);
    expect(res.status, res.text).toBe(200);
    expect(await stageOf()).toBe('EM_FOLLOW');
    expect((await h.get(`/api/leads/${lead}`, sonia)).status).toBe(404);
  });

  it('o closer cancela a dele e a reunião de outro closer segura o lead no Agendado', async () => {
    await meeting(48, null, 'ronaldo');
    expect((await cancel(await meeting(24), sonia)).status).toBe(200);
    expect(await stageOf()).toBe('AGENDADO_DIRETO');
  });
});

describe('2A: "Remarcado" pede a nova data na hora', () => {
  it('sem a nova data é recusado e nada muda (SDR e liderança)', async () => {
    const m = await meeting(-2);
    for (const cookie of [ale, ronaldo]) {
      const res = await outcome(m, { outcome: 'RESCHEDULED' }, cookie);
      expect(res.status, res.text).toBe(400);
      expect(res.body.message).toBe('Escolha a nova data da reunião.');
    }
    expect((await rows()).map((r) => r.outcome)).toEqual([null]);
  });

  it('com a data e o closer: Remarcada, reunião nova e Agendado do Follow', async () => {
    const m = await meeting(-2);
    const at = inDays(2);
    const res = await outcome(m, {
      outcome: 'RESCHEDULED',
      next: 'MEETING',
      at,
      closerId: ids('sonia'),
    });
    expect(res.status, res.text).toBe(200);
    expect((await rows()).map((r) => [r.outcome, r.origin])).toEqual([
      ['RESCHEDULED', 'DIRETO'],
      [null, 'FOLLOW'],
    ]);
    expect((await rows())[1]!.at.toISOString()).toBe(at);
    expect(await stageOf()).toBe('AGENDADO_FOLLOW');
    expect(await kinds()).toEqual(
      [
        'lead.created:',
        'lead.moved:stageKey',
        'meeting.outcome:outcome',
        'meeting.scheduled:',
      ].sort(),
    );
  });

  it('com a nova reunião já marcada pela ficha, não pede outra', async () => {
    const m = await meeting(-2);
    await meeting(48);
    const res = await outcome(m, { outcome: 'RESCHEDULED' });
    expect(res.status, res.text).toBe(200);
    expect((await rows()).map((r) => r.outcome)).toEqual(['RESCHEDULED', null]);
    expect(await stageOf()).toBe('AGENDADO_DIRETO');
  });

  it('só aceita a nova reunião como caminho, com data futura e closer', async () => {
    const m = await meeting(-2);
    for (const body of [
      { next: 'FOLLOW_UP', at: inDays(1) },
      { next: 'LOST' },
      { next: 'MEETING', at: inDays(-1), closerId: ids('sonia') },
      { next: 'MEETING', at: inDays(1) },
    ]) {
      const res = await outcome(m, { outcome: 'RESCHEDULED', ...body });
      expect(res.status, JSON.stringify(body)).toBe(400);
    }
    expect((await rows()).map((r) => r.outcome)).toEqual([null]);
    expect(await stageOf()).toBe('AGENDADO_DIRETO');
  });

  // NPAC-108 (Igor, 03/12/2026, 14:52, "1A"): quando é o closer que marca, ele mesmo põe a nova data.
  describe('o closer marca "Remarcado" e ele mesmo põe a nova data', () => {
    const nova = (at = inDays(2), closer = 'sonia') => ({
      outcome: 'RESCHEDULED',
      next: 'MEETING',
      at,
      closerId: ids(closer),
    });

    it('sem a nova data é recusado e nada muda', async () => {
      const m = await meeting(-2);
      const res = await outcome(m, { outcome: 'RESCHEDULED' }, sonia);
      expect(res.status, res.text).toBe(400);
      expect(res.body.message).toBe('Escolha a nova data da reunião.');
      expect((await rows()).map((r) => r.outcome)).toEqual([null]);
      expect(await stageOf()).toBe('AGENDADO_DIRETO');
    });

    it('com a data: reunião nova com ele, Agendado do Follow, histórico e aviso ao SDR', async () => {
      const m = await meeting(-2);
      const at = inDays(2);
      const res = await outcome(m, nova(at), sonia);
      expect(res.status, res.text).toBe(200);
      const novas = await owner<
        { closer_id: string; sdr_id: string; created_by: string; origin: string; at: Date }[]
      >`select closer_id, sdr_id, created_by, origin, scheduled_at as at
        from meetings where lead_id = ${lead} and outcome is null`;
      expect(novas).toEqual([
        {
          closer_id: ids('sonia'),
          sdr_id: ids('ale'),
          created_by: ids('sonia'),
          origin: 'FOLLOW',
          at: new Date(at),
        },
      ]);
      expect(await stageOf()).toBe('AGENDADO_FOLLOW');
      expect(await kinds()).toEqual(
        [
          'lead.created:',
          'lead.moved:stageKey',
          'meeting.outcome:outcome',
          'meeting.scheduled:',
        ].sort(),
      );
      const avisos = await owner<{ kind: string }[]>`
        select t.kind from notifications n join lead_timeline t on t.id = n.timeline_id
        where n.user_id = ${ids('ale')} order by t.kind`;
      expect(avisos.map((a) => a.kind)).toEqual(['meeting.outcome', 'meeting.scheduled']);
      // A nova é dele: continua vendo o lead e registra o resultado dela depois.
      expect((await h.get(`/api/leads/${lead}`, sonia)).status).toBe(200);
    });

    it('a nova reunião fica com quem remarcou: outro closer é recusado', async () => {
      const m = await meeting(-2);
      const res = await outcome(m, nova(inDays(2), 'ronaldo'), sonia);
      expect(res.status, res.text).toBe(403);
      expect((await rows()).map((r) => r.outcome)).toEqual([null]);
    });

    it.each([
      ['data que já passou', { next: 'MEETING', at: -1 }],
      ['outro caminho', { next: 'FOLLOW_UP', at: 1 }],
      ['Lead perdido', { next: 'LOST' }],
    ])('recusa %s', async (_nome, body) => {
      const m = await meeting(-2);
      const at = 'at' in body ? { at: inDays(body.at!) } : {};
      const closer = body.next === 'MEETING' ? { closerId: ids('sonia') } : {};
      const res = await outcome(
        m,
        { outcome: 'RESCHEDULED', next: body.next, ...at, ...closer },
        sonia,
      );
      expect(res.status, res.text).toBe(400);
      expect((await rows()).map((r) => r.outcome)).toEqual([null]);
    });

    it.each([
      ['marcada com outro closer', 48, null, 'ronaldo'],
      ['marcada com ele mesmo', 48, null, 'sonia'],
      ['que já aconteceu depois daquela', -1, 'DONE', 'ronaldo'],
    ])('com a nova reunião já existindo (%s), só registra o resultado', async (_n, hs, o, c) => {
      const m = await meeting(-5);
      await meeting(hs, o, c);
      // A ficha do closer sabe que não precisa pedir a data, mesmo sem ver a reunião do outro.
      const lista = await h.get(`/api/meetings?leadId=${lead}`, sonia);
      expect(lista.body.find((x: { id: string }) => x.id === m.id).replaced).toBe(true);
      const comData = await outcome(m, nova(), sonia);
      expect(comData.status, comData.text).toBe(409);
      const res = await outcome(m, { outcome: 'RESCHEDULED' }, sonia);
      expect(res.status, res.text).toBe(200);
      expect((await rows()).map((r) => r.outcome)).toEqual(['RESCHEDULED', o]);
      expect(await stageOf()).toBe('AGENDADO_DIRETO');
    });

    it('reunião cancelada depois daquela não conta como a nova', async () => {
      const m = await meeting(-5);
      const outra = await meeting(48, null, 'ronaldo');
      await owner`update meetings set canceled_at = now() where id = ${outra.id}`;
      const lista = await h.get(`/api/meetings?leadId=${lead}`, sonia);
      expect(lista.body.find((x: { id: string }) => x.id === m.id).replaced).toBe(false);
      expect((await outcome(m, nova(), sonia)).status).toBe(200);
    });

    it('continua sem agendar reunião por fora do "Remarcado"', async () => {
      await meeting(-5, 'RESCHEDULED');
      const res = await h.post(
        '/api/meetings',
        { leadId: lead, closerId: ids('sonia'), scheduledAt: inDays(1), origin: 'FOLLOW' },
        sonia,
      );
      expect(res.status).toBe(403);
    });
  });
});

describe('3A: mover para Sem Perfil cancela a reunião marcada', () => {
  const perder = async (cookie = ale, body: object = { lostReason: 'SEM_INTERESSE' }) =>
    h.patch(
      `/api/leads/${lead}`,
      { version: await version(), stageKey: 'PERDIDO', ...body },
      cookie,
    );

  it('cancela a futura, com o histórico; a que já passou sem resultado fica', async () => {
    const passada = await meeting(-3);
    const futura = await meeting(24);
    const res = await perder();
    expect(res.status, res.text).toBe(200);
    expect(await stageOf()).toBe('PERDIDO');
    expect(await canceled(futura.id)).toBe(true);
    expect(await canceled(passada.id)).toBe(false);
    expect(await kinds()).toContain('meeting.canceled:canceledAt');
  });

  it('recusada (sem o motivo), a reunião continua marcada', async () => {
    const futura = await meeting(24);
    expect((await perder(ale, {})).status).toBe(409);
    expect(await canceled(futura.id)).toBe(false);
  });

  it('o closer move: a reunião dele sai da agenda', async () => {
    const futura = await meeting(24);
    const res = await perder(sonia);
    expect(res.status, res.text).toBe(200);
    expect(await stageOf()).toBe('PERDIDO');
    expect(await canceled(futura.id)).toBe(true);
  });

  it('editar quem já está em Sem Perfil não cancela a reunião marcada depois', async () => {
    await perder();
    const futura = await meeting(24);
    const res = await h.patch(
      `/api/leads/${lead}`,
      { version: await version(), summary: 'Voltou a falar' },
      ale,
    );
    expect(res.status, res.text).toBe(200);
    expect(await canceled(futura.id)).toBe(false);
  });

  it('mover para outra etapa não mexe na reunião', async () => {
    const futura = await meeting(24);
    const res = await h.patch(
      `/api/leads/${lead}`,
      { version: await version(), stageKey: 'EM_FOLLOW' },
      ale,
    );
    expect(res.status, res.text).toBe(200);
    expect(await canceled(futura.id)).toBe(false);
  });
});

describe('4A: as tarefas abertas seguem o lead para o novo SDR', () => {
  const task = async (title: string, cookie = ale, extra: object = {}) =>
    (await h.post(`/api/leads/${lead}/tasks`, { title, dueAt: inDays(0.01), ...extra }, cookie))
      .body as { id: string; version: number };
  const donos = async () =>
    Object.fromEntries(
      (
        await owner<{ title: string; email: string }[]>`
          select t.title, u.email from lead_tasks t join "user" u on u.id = t.assignee_id
          where t.lead_id = ${lead}`
      ).map((t) => [t.title, t.email.split('@')[0]]),
    );
  const hoje = async (cookie: string) => {
    const r = await h.post('/api/today/search', {}, cookie);
    return JSON.stringify([r.body.tasks, r.body.overdueTasks]);
  };

  beforeEach(async () => {
    await task('Aberta');
    const feita = await task('Feita');
    await h.patch(
      `/api/leads/${lead}/tasks/${feita.id}`,
      { version: feita.version, completed: true },
      ale,
    );
    await task('Da liderança', ronaldo, { assigneeId: ids('ronaldo') });
  });
  const esperado = { Aberta: 'murilo', Feita: 'ale', 'Da liderança': 'ronaldo' };

  it('na troca do SDR do lead: só a aberta dele; a feita e a da liderança ficam', async () => {
    expect(await hoje(murilo)).not.toContain('Aberta');
    const res = await h.patch(
      `/api/leads/${lead}`,
      { version: await version(), sdrId: ids('murilo') },
      ronaldo,
    );
    expect(res.status, res.text).toBe(200);
    expect(await donos()).toEqual(esperado);
    expect(await hoje(murilo)).toContain('Aberta');
  });

  it('na transferência de todos os leads de um SDR (Admin)', async () => {
    const res = await h.post(
      `/api/admin/users/${ids('ale')}/transfer-leads`,
      { to: ids('murilo') },
      ronaldo,
    );
    expect(res.status, res.text).toBeLessThan(300);
    expect(res.body.moved).toBe(1);
    expect(await donos()).toEqual(esperado);
  });

  it('salvar o lead sem trocar o SDR não mexe nas tarefas', async () => {
    const res = await h.patch(
      `/api/leads/${lead}`,
      { version: await version(), sdrId: ids('ale'), summary: 'Igual' },
      ronaldo,
    );
    expect(res.status, res.text).toBe(200);
    expect((await donos()).Aberta).toBe('ale');
  });
});
