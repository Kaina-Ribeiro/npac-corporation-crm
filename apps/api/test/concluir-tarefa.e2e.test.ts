import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { api, closeTestApp, createTestApp, owner, resetAuthState } from './helpers.js';

/**
 * NPAC-67 (Igor, 23/11/2026): concluir a tarefa pede o que aconteceu (vira nota) e o próximo passo
 * (Agendou reunião, Novo follow-up ou Ligar para a pessoa), tudo numa transação.
 */
let app: NestFastifyApplication;
let h: ReturnType<typeof api>;
let ale: string, murilo: string, sonia: string;
let lead: string;
let users: Record<string, string>;
const ids = (name: string) => users[name]!;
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
  murilo = await h.signIn('murilo@npac.com.br');
  sonia = await h.signIn('sonia@npac.com.br');
  lead = (
    await h.post(
      '/api/leads',
      { name: 'Tarefa Ale', instagram: '@tarefa.ale', incomeBand: 'R5_8K', source: 'BIO' },
      ale,
    )
  ).body.id;
});

/** Tarefa vencida do lead, como no Atrasados do Hoje. */
async function overdueTask(leadId = lead, cookie = ale) {
  const res = await h.post(
    `/api/leads/${leadId}/tasks`,
    { title: 'Acompanhar', dueAt: new Date(Date.now() - 3_600_000).toISOString() },
    cookie,
  );
  expect(res.status).toBe(201);
  return res.body as { id: string; version: number };
}
const complete = (taskId: string, body: object, cookie = ale, leadId = lead) =>
  h.post(`/api/leads/${leadId}/tasks/${taskId}/complete`, body, cookie);
const kinds = async (leadId = lead) =>
  (
    await owner<{ kind: string; fields: string[] }[]>`
      select kind, fields from lead_timeline where lead_id = ${leadId}`
  )
    .map((t) => `${t.kind}:${t.fields.join(',')}`)
    .sort();
const stageOf = async (leadId = lead) =>
  (
    await owner<{ key: string }[]>`
      select s.key from leads l join pipeline_stages s on s.id = l.stage_id where l.id = ${leadId}`
  )[0]!.key;
const setStage = (key: string, leadId = lead) =>
  owner`update leads set stage_id = (select id from pipeline_stages where key = ${key}) where id = ${leadId}`;

describe('concluir tarefa com o próximo passo', () => {
  it.each(['FOLLOW_UP', 'CALL'] as const)(
    '%s: conclui, grava a nota e vira o próximo contato do lead',
    async (next) => {
      const task = await overdueTask();
      const at = inDays(2);
      const res = await complete(task.id, {
        version: task.version,
        note: 'Pediu para falar depois do almoço',
        next,
        at,
      });
      expect(res.status).toBe(200);
      expect(res.body).toEqual({ id: task.id, version: task.version + 1 });
      const [t] = await owner<{ completed_at: Date | null }[]>`
        select completed_at from lead_tasks where id = ${task.id}`;
      expect(t!.completed_at).not.toBeNull();
      const [l] = await owner<{ next_contact_at: Date }[]>`
        select next_contact_at from leads where id = ${lead}`;
      expect(l!.next_contact_at.toISOString()).toBe(at);
      const notes = await owner<
        { body: string }[]
      >`select body from lead_notes where lead_id = ${lead}`;
      expect(notes.map((n) => n.body)).toEqual(['Pediu para falar depois do almoço']);
      // Timeline só com tipos e nomes de campos (nunca o texto da nota).
      expect(await kinds()).toEqual(
        [
          'lead.created:',
          'task.created:',
          'task.updated:completedAt',
          'note.created:',
          next === 'FOLLOW_UP'
            ? 'lead.moved:stageKey,nextContactAt'
            : 'lead.contact_rescheduled:nextContactAt',
        ].sort(),
      );
      const timeline = await owner`select * from lead_timeline where lead_id = ${lead}`;
      expect(JSON.stringify(timeline)).not.toContain('almoço');
      // Some do Atrasados do Hoje.
      const today = await h.post('/api/today/search', {}, ale);
      expect(today.body.overdueTasks).toEqual([]);
      // NPAC-86 (Igor, 30/11/2026, "9A"): "Novo follow-up" leva o lead para Em follow-up.
      expect(await stageOf()).toBe(next === 'FOLLOW_UP' ? 'EM_FOLLOW' : 'SONDAGEM');
    },
  );

  it('Novo follow-up (9A): sai de Sem Perfil sem o motivo; lead sem renda também vai', async () => {
    await owner`update leads set stage_id = (select id from pipeline_stages where key = 'PERDIDO'),
      lost_reason = 'NAO_RESPONDEU', income_band = 'DESCOBRINDO' where id = ${lead}`;
    const task = await overdueTask();
    const at = inDays(2);
    const res = await complete(task.id, {
      version: task.version,
      note: 'Voltou a responder',
      next: 'FOLLOW_UP',
      at,
    });
    expect(res.status).toBe(200);
    const [l] = await owner<{ key: string; lost_reason: string | null; next_contact_at: Date }[]>`
      select s.key, l.lost_reason, l.next_contact_at from leads l
      join pipeline_stages s on s.id = l.stage_id where l.id = ${lead}`;
    expect(l).toMatchObject({ key: 'EM_FOLLOW', lost_reason: null });
    expect(l!.next_contact_at.toISOString()).toBe(at);
  });

  it('Novo follow-up em Em follow-up só muda a data', async () => {
    await setStage('EM_FOLLOW');
    const task = await overdueTask();
    const res = await complete(task.id, {
      version: task.version,
      note: 'Sem resposta',
      next: 'FOLLOW_UP',
      at: inDays(1),
    });
    expect(res.status).toBe(200);
    expect(await stageOf()).toBe('EM_FOLLOW');
    expect((await kinds()).filter((k) => k.startsWith('lead.'))).toEqual([
      'lead.contact_rescheduled:nextContactAt',
      'lead.created:',
    ]);
  });

  it('Agendou reunião: cria a reunião e leva o lead de Criando Relacionamento para Agendado', async () => {
    const task = await overdueTask();
    const at = inDays(3);
    const res = await complete(task.id, {
      version: task.version,
      note: 'Topou conversar com o closer',
      next: 'MEETING',
      at,
      closerId: ids('sonia'),
    });
    expect(res.status).toBe(200);
    const meetings = await owner<{ closer_id: string; scheduled_at: Date; origin: string }[]>`
      select closer_id, scheduled_at, origin from meetings where lead_id = ${lead}`;
    expect(meetings).toHaveLength(1);
    expect(meetings[0]!.closer_id).toBe(ids('sonia'));
    expect(meetings[0]!.scheduled_at.toISOString()).toBe(at);
    expect(meetings[0]!.origin).toBe('DIRETO');
    expect(await stageOf()).toBe('AGENDADO_DIRETO');
    expect(await kinds()).toEqual(
      [
        'lead.created:',
        'task.created:',
        'task.updated:completedAt',
        'note.created:',
        'lead.moved:stageKey',
        'meeting.scheduled:',
      ].sort(),
    );
  });

  it('Agendou reunião de lead em follow-up vai para Agendado follow-up', async () => {
    await setStage('EM_FOLLOW');
    const task = await overdueTask();
    const res = await complete(task.id, {
      version: task.version,
      note: 'Voltou a responder',
      next: 'MEETING',
      at: inDays(1),
      closerId: ids('sonia'),
    });
    expect(res.status).toBe(200);
    expect(await stageOf()).toBe('AGENDADO_FOLLOW');
    const [m] = await owner<
      { origin: string }[]
    >`select origin from meetings where lead_id = ${lead}`;
    expect(m!.origin).toBe('FOLLOW');
  });

  it('versão antiga da tarefa dá 409 e não grava nada', async () => {
    const task = await overdueTask();
    await h.patch(
      `/api/leads/${lead}/tasks/${task.id}`,
      { version: task.version, title: 'Ligar' },
      ale,
    );
    const before = await kinds();
    const res = await complete(task.id, {
      version: task.version,
      note: 'Não deve gravar',
      next: 'FOLLOW_UP',
      at: inDays(1),
    });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('VERSION_CONFLICT');
    expect(await kinds()).toEqual(before);
    expect(await owner`select 1 from lead_notes where lead_id = ${lead}`).toHaveLength(0);
    const [t] = await owner<{ completed_at: Date | null }[]>`
      select completed_at from lead_tasks where id = ${task.id}`;
    expect(t!.completed_at).toBeNull();
  });

  it('tarefa já concluída dá 409', async () => {
    const task = await overdueTask();
    const body = { note: 'Ok', next: 'CALL', at: inDays(1) };
    expect((await complete(task.id, { version: task.version, ...body })).status).toBe(200);
    const again = await complete(task.id, { version: task.version + 1, ...body });
    expect(again.status).toBe(409);
    expect(again.body.code).toBe('TASK_DONE');
  });

  it('pede o que aconteceu, data futura e o closer da reunião', async () => {
    const task = await overdueTask();
    const base = { version: task.version, note: 'Algo', next: 'FOLLOW_UP', at: inDays(1) };
    expect((await complete(task.id, { ...base, note: '   ' })).status).toBe(400);
    expect((await complete(task.id, { ...base, at: inDays(-1) })).status).toBe(400);
    expect((await complete(task.id, { ...base, next: 'SEM_RESPOSTA' })).status).toBe(400);
    expect((await complete(task.id, { ...base, next: 'MEETING' })).status).toBe(400);
    const sem = await owner<{ completed_at: Date | null }[]>`
      select completed_at from lead_tasks where id = ${task.id}`;
    expect(sem[0]!.completed_at).toBeNull();
  });

  it('closer não usa (403) e lead de outro SDR não existe (404)', async () => {
    const task = await overdueTask();
    const body = { version: task.version, note: 'Ok', next: 'FOLLOW_UP', at: inDays(1) };
    expect((await complete(task.id, body, sonia)).status).toBe(403);
    expect((await complete(task.id, body, murilo)).status).toBe(404);
  });

  it('SDR não muda a data do pagamento combinado (403), mas agenda reunião', async () => {
    await setStage('AGENDOU_PAGAMENTO');
    const task = await overdueTask();
    const body = { version: task.version, note: 'Ok', next: 'FOLLOW_UP', at: inDays(1) };
    expect((await complete(task.id, body)).status).toBe(403);
    const meeting = await complete(task.id, {
      ...body,
      next: 'MEETING',
      closerId: ids('sonia'),
    });
    expect(meeting.status).toBe(200);
    // Fora das etapas antes da reunião, o lead fica onde está.
    expect(await stageOf()).toBe('AGENDOU_PAGAMENTO');
  });
});

/**
 * NPAC-81 (Igor, 27/11/2026): o lead já tinha reunião marcada e "Agendou reunião" criava outra igual.
 * A janelinha mostra a reunião em aberto e a usa (`meetingId`); a API não cria outra no mesmo horário.
 */
describe('Agendou reunião com reunião já marcada', () => {
  async function openMeeting(at = inDays(1)) {
    const res = await h.post(
      '/api/meetings',
      { leadId: lead, closerId: ids('sonia'), scheduledAt: at, origin: 'DIRETO' },
      ale,
    );
    expect(res.status).toBe(201);
    return { id: res.body.id as string, at };
  }
  const count = async () => (await owner`select 1 from meetings where lead_id = ${lead}`).length;

  it('usa a reunião que já existe: conclui, anota e não cria outra', async () => {
    const m = await openMeeting();
    const task = await overdueTask();
    const res = await complete(task.id, {
      version: task.version,
      note: 'Confirmou a reunião',
      next: 'MEETING',
      meetingId: m.id,
    });
    expect(res.status).toBe(200);
    expect(await count()).toBe(1);
    const [t] = await owner<{ completed_at: Date | null }[]>`
      select completed_at from lead_tasks where id = ${task.id}`;
    expect(t!.completed_at).not.toBeNull();
    const notes = await owner<
      { body: string }[]
    >`select body from lead_notes where lead_id = ${lead}`;
    expect(notes.map((n) => n.body)).toEqual(['Confirmou a reunião']);
    // Mesma regra de etapa do agendamento novo.
    expect(await stageOf()).toBe('AGENDADO_DIRETO');
  });

  it('reunião nova no mesmo horário de uma em aberto dá 409 e não grava nada', async () => {
    const m = await openMeeting();
    const task = await overdueTask();
    const before = await kinds();
    const res = await complete(task.id, {
      version: task.version,
      note: 'Agendou',
      next: 'MEETING',
      at: m.at,
      closerId: ids('sonia'),
    });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('MEETING_EXISTS');
    expect(await count()).toBe(1);
    expect(await kinds()).toEqual(before);
  });

  it('reunião cancelada ou de outro lead não serve (409)', async () => {
    const task = await overdueTask();
    const body = { version: task.version, note: 'Ok', next: 'MEETING' };
    const canceled = await openMeeting(inDays(2));
    await owner`update meetings set canceled_at = now() where id = ${canceled.id}`;
    expect((await complete(task.id, { ...body, meetingId: canceled.id })).status).toBe(409);
    const other = (
      await h.post(
        '/api/leads',
        { name: 'Outro', instagram: '@outro.lead', incomeBand: 'R5_8K', source: 'BIO' },
        ale,
      )
    ).body.id as string;
    const foreign = await h.post(
      '/api/meetings',
      { leadId: other, closerId: ids('sonia'), scheduledAt: inDays(3), origin: 'DIRETO' },
      ale,
    );
    const res = await complete(task.id, { ...body, meetingId: foreign.body.id });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('MEETING_GONE');
    const [t] = await owner<{ completed_at: Date | null }[]>`
      select completed_at from lead_tasks where id = ${task.id}`;
    expect(t!.completed_at).toBeNull();
  });

  it('NPAC-84 (3A): Agendou reunião aceita reunião que já começou; follow-up e ligação não', async () => {
    const task = await overdueTask();
    const at = inDays(-0.5);
    const res = await complete(task.id, {
      version: task.version,
      note: 'Já estava na reunião',
      next: 'MEETING',
      at,
      closerId: ids('sonia'),
    });
    expect(res.status).toBe(200);
    const rows = await owner<{ scheduled_at: Date; outcome: string | null }[]>`
      select scheduled_at, outcome from meetings where lead_id = ${lead}`;
    expect(rows.map((m) => [m.scheduled_at.toISOString(), m.outcome])).toEqual([[at, null]]);
    expect(await stageOf()).toBe('AGENDADO_DIRETO');
    const other = await overdueTask();
    for (const next of ['FOLLOW_UP', 'CALL'])
      expect(
        (await complete(other.id, { version: other.version, note: 'Ok', next, at })).status,
      ).toBe(400);
  });

  it('meetingId só com Agendou reunião e sem horário nem closer (400)', async () => {
    const m = await openMeeting();
    const task = await overdueTask();
    const base = { version: task.version, note: 'Ok', meetingId: m.id };
    expect((await complete(task.id, { ...base, next: 'FOLLOW_UP', at: inDays(1) })).status).toBe(
      400,
    );
    expect(
      (await complete(task.id, { ...base, next: 'MEETING', at: inDays(1), closerId: ids('sonia') }))
        .status,
    ).toBe(400);
  });
});

/**
 * NPAC-85 (Igor, 30/11/2026, "5A, 6B, 7A"): "Lead perdido" no próximo passo. O lead vai para Sem Perfil
 * sem pedir o motivo (o "O que aconteceu" basta) e a reunião marcada dele é cancelada.
 */
describe('Lead perdido', () => {
  const lost = (task: { id: string; version: number }, note = 'Não tem condições agora') =>
    complete(task.id, { version: task.version, note, next: 'LOST' });
  const leadRow = async () =>
    (
      await owner<{ key: string; lost_reason: string | null; next_contact_at: Date | null }[]>`
        select s.key, l.lost_reason, l.next_contact_at from leads l
        join pipeline_stages s on s.id = l.stage_id where l.id = ${lead}`
    )[0]!;

  it('conclui, grava a nota e leva o lead para Sem Perfil sem motivo e sem próximo contato', async () => {
    await owner`update leads set next_contact_at = now() + interval '1 day' where id = ${lead}`;
    const task = await overdueTask();
    const res = await lost(task);
    expect(res.status).toBe(200);
    expect(await leadRow()).toEqual({ key: 'PERDIDO', lost_reason: null, next_contact_at: null });
    const [t] = await owner<{ completed_at: Date | null }[]>`
      select completed_at from lead_tasks where id = ${task.id}`;
    expect(t!.completed_at).not.toBeNull();
    const notes = await owner<
      { body: string }[]
    >`select body from lead_notes where lead_id = ${lead}`;
    expect(notes.map((n) => n.body)).toEqual(['Não tem condições agora']);
    expect(await kinds()).toContain('lead.moved:stageKey,nextContactAt');
  });

  it('cancela a reunião marcada (7A); a que já passou sem resultado fica', async () => {
    const future = await h.post(
      '/api/meetings',
      { leadId: lead, closerId: ids('sonia'), scheduledAt: inDays(2), origin: 'DIRETO' },
      ale,
    );
    expect(future.status).toBe(201);
    await owner`insert into meetings (lead_id, closer_id, scheduled_at, origin, created_by)
      values (${lead}, ${ids('sonia')}, now() - interval '2 days', 'DIRETO', ${ids('ale')})`;
    const task = await overdueTask();
    expect((await lost(task)).status).toBe(200);
    const rows = await owner<{ id: string; canceled_at: Date | null }[]>`
      select id, canceled_at from meetings where lead_id = ${lead} order by scheduled_at`;
    expect(rows[0]!.canceled_at).toBeNull();
    expect(rows[1]!.id).toBe(future.body.id);
    expect(rows[1]!.canceled_at).not.toBeNull();
    expect(await kinds()).toContain('meeting.canceled:canceledAt');
    expect((await leadRow()).key).toBe('PERDIDO');
  });

  it('sai de Agendou Pagamento apagando o pagamento combinado; o SDR também marca', async () => {
    const [p] = await owner<{ id: string }[]>`select id from products where code = 'RDV'`;
    await owner`update leads set stage_id = (select id from pipeline_stages where key = 'AGENDOU_PAGAMENTO'),
      payment_product_id = ${p!.id}, closer_id = ${ids('sonia')} where id = ${lead}`;
    const task = await overdueTask();
    expect((await lost(task)).status).toBe(200);
    const [l] = await owner<{ key: string; payment_product_id: string | null }[]>`
      select s.key, l.payment_product_id from leads l
      join pipeline_stages s on s.id = l.stage_id where l.id = ${lead}`;
    expect(l).toEqual({ key: 'PERDIDO', payment_product_id: null });
  });

  it('lead sem renda também vai (NPAC-86)', async () => {
    await owner`update leads set income_band = 'DESCOBRINDO' where id = ${lead}`;
    const task = await overdueTask();
    expect((await lost(task)).status).toBe(200);
    expect((await leadRow()).key).toBe('PERDIDO');
  });

  it('lead já em Sem Perfil só conclui a tarefa e mantém o motivo', async () => {
    await owner`update leads set stage_id = (select id from pipeline_stages where key = 'PERDIDO'),
      lost_reason = 'SEM_RENDA' where id = ${lead}`;
    const task = await overdueTask();
    expect((await lost(task)).status).toBe(200);
    expect(await leadRow()).toMatchObject({ key: 'PERDIDO', lost_reason: 'SEM_RENDA' });
  });

  it('em Venda Fechada recusa (409) e não grava nada', async () => {
    await setStage('VENDA');
    const task = await overdueTask();
    const before = await kinds();
    const res = await lost(task);
    expect(res.status).toBe(409);
    expect(res.body.message).toMatch(/Mover para/);
    expect(await kinds()).toEqual(before);
    expect((await leadRow()).key).toBe('VENDA');
  });

  it('Lead perdido não leva data, closer nem reunião (400)', async () => {
    const task = await overdueTask();
    const base = { version: task.version, note: 'Ok', next: 'LOST' };
    expect((await complete(task.id, { ...base, at: inDays(1) })).status).toBe(400);
    expect((await complete(task.id, { ...base, closerId: ids('sonia') })).status).toBe(400);
  });
});

/**
 * NPAC-87 (Igor, 30/11/2026, "11C, 12A, 13A, 14B"): "Ligar para a pessoa" leva para a etapa que a liderança
 * marcou (a "Ligações"), de qualquer etapa menos Agendou Pagamento e Venda; a ligação é antes de agendar,
 * então lead com reunião marcada fica onde está (o mesmo vale para "Novo follow-up"). De Ligações,
 * "Agendou reunião" vai para Agendado do Follow.
 */
describe('Ligar para a pessoa e a etapa da liderança', () => {
  let ligacoes: string;
  beforeEach(async () => {
    const [s] = await owner<{ id: string }[]>`
      insert into pipeline_stages (key, label, position, call_target, unknown_income)
      values ('C_LIGA0001', 'Ligações', 99, true, true) returning id`;
    ligacoes = s!.id;
  });
  afterEach(async () => {
    await owner`update leads set stage_id = (select id from pipeline_stages where key = 'SONDAGEM')
      where stage_id = ${ligacoes}`;
    await owner`delete from pipeline_stages where id = ${ligacoes}`;
  });
  const call = (task: { id: string; version: number }, at = inDays(1)) =>
    complete(task.id, { version: task.version, note: 'Vou ligar amanhã', next: 'CALL', at });
  const marcada = () =>
    h.post(
      '/api/meetings',
      { leadId: lead, closerId: ids('sonia'), scheduledAt: inDays(2), origin: 'DIRETO' },
      ale,
    );

  it('leva o lead para Ligações com a hora da ligação como próximo contato', async () => {
    const task = await overdueTask();
    const at = inDays(1);
    expect((await call(task, at)).status).toBe(200);
    expect(await stageOf()).toBe('C_LIGA0001');
    const [l] = await owner<{ next_contact_at: Date }[]>`
      select next_contact_at from leads where id = ${lead}`;
    expect(l!.next_contact_at.toISOString()).toBe(at);
    expect(await kinds()).toContain('lead.moved:stageKey,nextContactAt');
  });

  it('lead sem renda também vai (12A)', async () => {
    await owner`update leads set income_band = 'DESCOBRINDO' where id = ${lead}`;
    expect((await call(await overdueTask())).status).toBe(200);
    expect(await stageOf()).toBe('C_LIGA0001');
  });

  it('com reunião marcada, "Ligar para a pessoa" e "Novo follow-up" só mudam a data', async () => {
    // Agendar pela ficha já leva o lead para o Agendado (NPAC-105); dali ele não sai.
    expect((await marcada()).status).toBe(201);
    expect(await stageOf()).toBe('AGENDADO_DIRETO');
    expect((await call(await overdueTask())).status).toBe(200);
    expect(await stageOf()).toBe('AGENDADO_DIRETO');
    const task = await overdueTask();
    const res = await complete(task.id, {
      version: task.version,
      note: 'Falei com ela',
      next: 'FOLLOW_UP',
      at: inDays(3),
    });
    expect(res.status).toBe(200);
    expect(await stageOf()).toBe('AGENDADO_DIRETO');
  });

  it('sem etapa marcada, "Ligar para a pessoa" só muda a data', async () => {
    await owner`update pipeline_stages set call_target = false where id = ${ligacoes}`;
    expect((await call(await overdueTask())).status).toBe(200);
    expect(await stageOf()).toBe('SONDAGEM');
  });

  it('de Ligações, "Agendou reunião" vai para Agendado do Follow (14B)', async () => {
    await owner`update leads set stage_id = ${ligacoes} where id = ${lead}`;
    const task = await overdueTask();
    const res = await complete(task.id, {
      version: task.version,
      note: 'Marcou com o closer',
      next: 'MEETING',
      at: inDays(2),
      closerId: ids('sonia'),
    });
    expect(res.status).toBe(200);
    expect(await stageOf()).toBe('AGENDADO_FOLLOW');
    const [m] = await owner<
      { origin: string }[]
    >`select origin from meetings where lead_id = ${lead}`;
    expect(m!.origin).toBe('FOLLOW');
  });
});
