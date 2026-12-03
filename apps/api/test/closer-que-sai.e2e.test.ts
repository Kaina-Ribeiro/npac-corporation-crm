import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { api, closeTestApp, createTestApp, owner, resetAuthState, type Cookie } from './helpers.js';

/**
 * NPAC-108 (Igor, 03/12/2026, 14:52, "2A"): um closer saiu da equipe e tinha reuniões marcadas, o
 * sistema pergunta qual closer assume. Vale para todo jeito de deixar de ser closer: desativar, trocar
 * de cargo, desmarcar "Atua como Closer" e sair do Comercial.
 */
let app: NestFastifyApplication;
let h: ReturnType<typeof api>;
const ids: Record<string, string> = {};
let head: Cookie, diretor: Cookie;
let lead: string;
let minuto = 0;

const restaurar = async () => {
  await owner`update "user" set active = true`;
  await owner`update "user" set role = 'CLOSER', can_prospect = false, can_close = true where username = 'sonia'`;
  await owner`update "user" set role = 'SDR', can_prospect = true, can_close = false where username = 'ale'`;
  await owner`delete from area_membros where user_id = ${ids.sonia!} and area = 'ACOMPANHAMENTO'`;
};

beforeAll(async () => {
  app = await createTestApp();
  h = api(app);
  for (const r of await owner<{ id: string; username: string }[]>`
    select id, username from "user" where username is not null`)
    ids[r.username] = r.id;
});
afterAll(async () => {
  await restaurar();
  await closeTestApp(app);
});
beforeEach(async () => {
  await resetAuthState();
  await owner`truncate lgpd_requests, chat_reads, chat_messages, chat_members, payments, deals, lead_notes, lead_tasks, notifications, lead_timeline, meeting_reminders_sent, meeting_confirmations, meetings, form_responses, sdr_sale_marks, leads`;
  await restaurar();
  head = await h.signIn('ronaldo@npac.com.br');
  diretor = await h.signIn('diretor@npac.com.br');
  lead = await novoLead('um');
});

async function novoLead(nome: string) {
  const ale = await h.signIn('ale@npac.com.br');
  const res = await h.post(
    '/api/leads',
    { name: `Sai ${nome}`, instagram: `@sai.${nome}`, incomeBand: 'R8_15K', source: 'BIO' },
    ale,
  );
  expect(res.status, res.text).toBe(201);
  return res.body.id as string;
}
async function reuniao(
  horas: number,
  o: { closer?: string; lead?: string; outcome?: string; cancelada?: boolean } = {},
) {
  const [m] = await owner<{ id: string }[]>`
    insert into meetings (lead_id, closer_id, scheduled_at, origin, outcome, outcome_at, canceled_at, created_by)
    values (${o.lead ?? lead}, ${ids[o.closer ?? 'sonia']!},
      now() + make_interval(hours => ${horas}) + make_interval(mins => ${++minuto}), 'DIRETO',
      ${o.outcome ?? null}::meeting_outcome, case when ${o.outcome ?? null}::text is null then null else now() end,
      case when ${o.cancelada ?? false} then now() end, ${ids.ale!})
    returning id`;
  return m!.id;
}
const closerDe = async (id: string) => {
  const [m] = await owner<{ username: string; version: number }[]>`
    select u.username, m.version from meetings m join "user" u on u.id = m.closer_id where m.id = ${id}`;
  return m!;
};
const ativa = async (username: string) =>
  (await owner<{ active: boolean }[]>`select active from "user" where username = ${username}`)[0]!
    .active;
const desativar = (body: object = {}, cookie = head, quem = 'sonia') =>
  h.patch(`/api/admin/users/${ids[quem]!}`, { active: false, ...body }, cookie);

describe('desativar um closer com reuniões marcadas', () => {
  it('sem dizer quem assume é recusado e nada muda', async () => {
    const a = await reuniao(24);
    const b = await reuniao(48);
    const res = await desativar();
    expect(res.status, res.text).toBe(409);
    expect(res.body.code).toBe('MEETINGS_TO_PASS');
    expect(res.body.message).toBe('Sônia tem 2 reuniões marcadas. Escolha o closer que assume.');
    expect(await ativa('sonia')).toBe(true);
    for (const id of [a, b]) expect((await closerDe(id)).username).toBe('sonia');
  });

  it('com quem assume: passa só as marcadas, com histórico, aviso e auditoria', async () => {
    const outroLead = await novoLead('dois');
    const a = await reuniao(24);
    const b = await reuniao(48, { lead: outroLead });
    const passada = await reuniao(-3);
    const feita = await reuniao(-30, { outcome: 'DONE' });
    const cancelada = await reuniao(30, { cancelada: true });
    const deOutro = await reuniao(60, { closer: 'diretor' });

    const lista = await h.get('/api/admin/users', head);
    expect(lista.body.find((u: { id: string }) => u.id === ids.sonia).meetings).toBe(2);
    expect(lista.body.find((u: { id: string }) => u.id === ids.ale).meetings).toBe(0);

    const res = await desativar({ meetingsTo: ids.ronaldo });
    expect(res.status, res.text).toBe(200);
    expect(await ativa('sonia')).toBe(false);
    expect(await closerDe(a)).toEqual({ username: 'ronaldo', version: 2 });
    expect(await closerDe(b)).toEqual({ username: 'ronaldo', version: 2 });
    for (const id of [passada, feita, cancelada])
      expect(await closerDe(id)).toEqual({ username: 'sonia', version: 1 });
    expect(await closerDe(deOutro)).toEqual({ username: 'diretor', version: 1 });

    const eventos = await owner<{ lead_id: string; entity_id: string; fields: string[] }[]>`
      select lead_id, entity_id, fields from lead_timeline
      where kind = 'meeting.rescheduled' order by at, entity_id`;
    expect(eventos).toHaveLength(2);
    expect(new Set(eventos.map((e) => e.entity_id))).toEqual(new Set([a, b]));
    expect(eventos.every((e) => e.fields.join() === 'closerId')).toBe(true);
    // O SDR do lead é avisado; quem passou, não.
    const avisos = await owner<{ username: string; n: number }[]>`
      select u.username, count(*)::int as n from notifications n join "user" u on u.id = n.user_id
      join lead_timeline t on t.id = n.timeline_id where t.kind = 'meeting.rescheduled'
      group by u.username order by u.username`;
    expect(avisos).toEqual([{ username: 'ale', n: 2 }]);
    const [log] = await owner<{ data: { to: string; moved: number } }[]>`
      select data from audit_log where action = 'admin.user.transfer_meetings'
      order by id desc limit 1`;
    expect(log!.data).toEqual({ to: ids.ronaldo, moved: 2 });
  });

  it('o closer que assume é avisado e vê o lead', async () => {
    const m = await reuniao(24);
    const murilo = await h.signIn('murilo@npac.com.br');
    await owner`update "user" set can_close = true where username = 'murilo'`;
    expect((await h.get(`/api/leads/${lead}`, murilo)).status).toBe(404);
    const res = await desativar({ meetingsTo: ids.murilo }, diretor);
    expect(res.status, res.text).toBe(200);
    expect((await closerDe(m)).username).toBe('murilo');
    expect((await h.get(`/api/leads/${lead}`, murilo)).status).toBe(200);
    const [aviso] = await owner<{ n: number }[]>`
      select count(*)::int as n from notifications where user_id = ${ids.murilo!}`;
    expect(aviso!.n).toBe(1);
    await owner`update "user" set can_close = false where username = 'murilo'`;
  });

  it('só aceita closer ativo que não seja a própria pessoa', async () => {
    const m = await reuniao(24);
    for (const to of [ids.sonia, ids.murilo, 'nao-existe']) {
      const res = await desativar({ meetingsTo: to });
      expect(res.status, String(to)).toBe(400);
      expect(res.body.message).toBe('Escolha um closer ativo');
    }
    expect(await ativa('sonia')).toBe(true);
    expect((await closerDe(m)).username).toBe('sonia');
  });

  it('sem reunião marcada, desativa direto, como antes', async () => {
    await reuniao(-3);
    await reuniao(24, { cancelada: true });
    expect((await desativar()).status).toBe(200);
    expect(await ativa('sonia')).toBe(false);
  });

  it('reunião de lead excluído não conta', async () => {
    await reuniao(24);
    await owner`update leads set deleted_at = now() where id = ${lead}`;
    expect((await desativar()).status).toBe(200);
  });

  it('SDR que sai continua igual: as reuniões são do closer', async () => {
    const m = await reuniao(24);
    expect((await desativar({}, head, 'ale')).status).toBe(200);
    expect((await closerDe(m)).username).toBe('sonia');
  });
});

describe('outros jeitos de deixar de ser closer', () => {
  it('trocar o cargo de Closer para SDR', async () => {
    const m = await reuniao(24);
    const url = `/api/admin/users/${ids.sonia!}`;
    const res = await h.patch(url, { role: 'SDR' }, head);
    expect(res.status, res.text).toBe(409);
    expect(res.body.code).toBe('MEETINGS_TO_PASS');
    expect(res.body.message).toBe('Sônia tem 1 reunião marcada. Escolha o closer que assume.');
    const ok = await h.patch(url, { role: 'SDR', meetingsTo: ids.ronaldo }, head);
    expect(ok.status, ok.text).toBe(200);
    expect((await closerDe(m)).username).toBe('ronaldo');
  });

  it('desmarcar "Atua como Closer" de um SDR', async () => {
    const url = `/api/admin/users/${ids.ale!}`;
    expect((await h.patch(url, { canClose: true }, head)).status).toBe(200);
    const m = await reuniao(24, { closer: 'ale' });
    expect((await h.patch(url, { canClose: false }, head)).status).toBe(409);
    const ok = await h.patch(url, { canClose: false, meetingsTo: ids.sonia }, head);
    expect(ok.status, ok.text).toBe(200);
    expect((await closerDe(m)).username).toBe('sonia');
  });

  it('sair do Comercial e trocar o cargo por área (só a Diretoria)', async () => {
    const base = `/api/admin/users/${ids.sonia!}/areas`;
    expect((await h.put(`${base}/ACOMPANHAMENTO`, { cargo: 'ESPECIALISTA' }, diretor)).status).toBe(
      200,
    );
    const m = await reuniao(24);
    expect((await h.put(`${base}/COMERCIAL`, { cargo: 'SDR' }, diretor)).status).toBe(409);
    expect((await h.del(`${base}/COMERCIAL`, {}, diretor)).status).toBe(409);
    expect((await closerDe(m)).username).toBe('sonia');
    const ok = await h.del(`${base}/COMERCIAL`, { meetingsTo: ids.ronaldo }, diretor);
    expect(ok.status, ok.text).toBe(200);
    expect((await closerDe(m)).username).toBe('ronaldo');
  });

  it('mudança que não tira a pessoa do lugar de closer não pergunta nada', async () => {
    const m = await reuniao(24);
    const url = `/api/admin/users/${ids.sonia!}`;
    expect((await h.patch(url, { canProspect: true }, head)).status).toBe(200);
    expect((await h.patch(url, { name: 'Sônia' }, head)).status).toBe(200);
    expect((await closerDe(m)).username).toBe('sonia');
  });
});
