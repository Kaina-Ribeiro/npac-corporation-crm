import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import type { Db } from '@npac/db';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { DB } from '../src/common/db/db.module.js';
import { AgendaCloser } from '../src/push/agenda-closer.js';
import { PUSH_SENDER, PushService } from '../src/push/push.service.js';
import {
  api,
  closeTestApp,
  createTestApp,
  FakeClock,
  type MemoryPushSender,
  owner,
  resetAuthState,
} from './helpers.js';

/** NPAC-103 (Igor, 02/12/2026): o closer recebe às 9h todas as reuniões do dia. */
let app: NestFastifyApplication;
let h: ReturnType<typeof api>;
let ids: Record<string, string>;
let push: MemoryPushSender;
let clock: FakeClock;
let agenda: AgendaCloser;

const DIA = '2030-01-10';
/** Instante no horário de Brasília. */
const as = (hora: string, dia = DIA) => new Date(`${dia}T${hora}:00-03:00`);
const device = (who: string) => `https://push.test/${who}`;

beforeAll(async () => {
  app = await createTestApp();
  h = api(app);
  push = app.get(PUSH_SENDER);
  const users = await owner<{ id: string; email: string }[]>`select id, email from "user"`;
  ids = Object.fromEntries(users.map((u) => [u.email.split('@')[0], u.id]));
});
afterAll(async () => closeTestApp(app));

beforeEach(async () => {
  await resetAuthState();
  await owner`truncate push_subscriptions, closer_agenda_sent, lgpd_requests, chat_reads, chat_messages, chat_members, payments, deals, lead_notes, lead_tasks, notifications, lead_timeline, meeting_reminders_sent, meeting_confirmations, meetings, form_responses, sdr_sale_marks, leads`;
  for (const who of ['ale', 'sonia', 'ronaldo']) {
    const cookie = await h.signIn(`${who}@npac.com.br`);
    const res = await h.post(
      '/api/push/subscriptions',
      { endpoint: device(who), keys: { p256dh: `p-${who}`, auth: `a-${who}` } },
      cookie,
    );
    expect(res.status).toBe(200);
  }
  push.sent = [];
  clock = new FakeClock();
  clock.set(as('08:00').getTime());
  agenda = new AgendaCloser(app.get<Db>(DB), app.get(PushService), clock);
  agenda.onApplicationBootstrap();
  await agenda.settled();
  return () => agenda.onModuleDestroy();
});

async function reuniao(name: string, closer: string, at: Date) {
  const [l] = await owner<{ id: string }[]>`
    insert into leads (name, income_band, source, tier, stage_id, sdr_id, created_by, instagram)
    values (${name}, 'R8_15K', 'BIO', 'P1',
      (select id from pipeline_stages order by position limit 1), ${ids.ale!}, ${ids.ale!},
      ${name.toLowerCase().replace(/\W/g, '_')}) returning id`;
  await owner`insert into meetings (lead_id, closer_id, scheduled_at, origin, created_by)
    values (${l!.id}, ${ids[closer]!}, ${at}, 'DIRETO', ${ids.ale!})`;
}
async function advance(at: Date) {
  clock.advanceTo(at.getTime());
  await agenda.settled();
}

describe('agenda do dia do closer', () => {
  it('às 9h manda um aviso só, com a hora e o nome de cada reunião do dia', async () => {
    await reuniao('Bruno Teste', 'sonia', as('14:30'));
    await reuniao('Alice Teste', 'sonia', as('10:00'));
    await reuniao('Do dia seguinte', 'sonia', as('10:00', '2030-01-11'));
    await reuniao('Do Ronaldo', 'ronaldo', as('16:00'));
    expect(agenda.armedAt).toBe(as('09:00').getTime());
    await advance(as('08:59'));
    expect(push.sent).toEqual([]);
    await advance(as('09:00'));
    const de = (who: string) =>
      push.sent.filter((s) => s.endpoint === device(who)).map((s) => s.payload);
    expect(de('sonia')).toEqual([
      {
        title: 'Você tem 2 reuniões hoje',
        body: '10:00 Alice Teste\n14:30 Bruno Teste',
        url: '/hoje',
        tag: `agenda-${DIA}`,
      },
    ]);
    expect(de('ronaldo')).toEqual([
      {
        title: 'Você tem 1 reunião hoje',
        body: '16:00 Do Ronaldo',
        url: '/hoje',
        tag: `agenda-${DIA}`,
      },
    ]);
    // O SDR não recebe a agenda do closer.
    expect(de('ale')).toEqual([]);
    // Arma o dia seguinte sozinho.
    expect(agenda.armedAt).toBe(as('09:00', '2030-01-11').getTime());
    await advance(as('09:00', '2030-01-11'));
    expect(de('sonia')).toHaveLength(2);
    expect(de('sonia')[1]!.body).toBe('10:00 Do dia seguinte');
  });

  it('dia sem reunião não avisa; a reunião marcada depois das 9h também não', async () => {
    await advance(as('09:00'));
    await reuniao('Marcada tarde', 'sonia', as('16:00'));
    await agenda.fire();
    expect(push.sent).toEqual([]);
  });

  it('duas instâncias e o reinício da API não repetem o aviso', async () => {
    await reuniao('Alice Teste', 'sonia', as('10:00'));
    const outra = new AgendaCloser(app.get<Db>(DB), app.get(PushService), clock);
    clock.set(as('09:00').getTime());
    await Promise.all([agenda.fire(), outra.fire()]);
    await outra.fire();
    outra.onModuleDestroy();
    expect(push.sent).toHaveLength(1);
  });

  it('dia muito cheio: lista as 15 primeiras e diz quantas faltam', async () => {
    for (let i = 0; i < 17; i++)
      await reuniao(`Lead ${i}`, 'sonia', new Date(as('10:00').getTime() + i * 30 * 60_000));
    await advance(as('09:00'));
    const linhas = push.sent[0]!.payload.body!.split('\n');
    expect(push.sent[0]!.payload.title).toBe('Você tem 17 reuniões hoje');
    expect(linhas).toHaveLength(16);
    expect(linhas[15]).toBe('e mais 2');
  });

  it('o banco falhou às 9h: tenta de novo em 1 minuto', async () => {
    await reuniao('Alice Teste', 'sonia', as('10:00'));
    const db = app.get<Db>(DB);
    let falhas = 1;
    const instavel = {
      execute: (q: Parameters<Db['execute']>[0]) =>
        falhas-- > 0 ? Promise.reject(new Error('sem banco')) : db.execute(q),
    } as unknown as Db;
    const relogio = new FakeClock();
    relogio.set(as('09:00').getTime());
    const a = new AgendaCloser(instavel, app.get(PushService), relogio);
    await a.fire();
    expect(push.sent).toEqual([]);
    expect(a.armedAt).toBe(as('09:01').getTime());
    relogio.advanceTo(as('09:01').getTime());
    await a.settled();
    a.onModuleDestroy();
    expect(push.sent).toHaveLength(1);
  });
});
