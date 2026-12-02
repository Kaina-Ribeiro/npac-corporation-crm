import { readFileSync } from 'node:fs';
import { sql } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { appDb, closeTestConnections, ownerSql } from '../src/testing.js';
import { withUser } from '../src/with-user.js';

const DB = 'npac_test_db';
const owner = ownerSql(DB);
const db = appDb(DB);

let lead: string;
let meeting: string;
const at = new Date('2030-01-10T15:00:00Z');
const min = (n: number) => new Date(at.getTime() - n * 60_000);

function as<T extends Record<string, unknown>>(userId: string, q: ReturnType<typeof sql>) {
  return withUser(db, userId, (tx) => tx.execute<T>(q)).then((r) => [...r]);
}
const claim = (now: Date) =>
  db
    .execute<{
      meeting_id: string;
      step: string;
      sdr_id: string;
      lead_id: string;
      lead_name: string;
    }>(sql`select * from meeting_reminder_claim(${now.toISOString()}::timestamptz)`)
    .then((r) => [...r]);
const next = (now: Date) =>
  db
    .execute<{ at: Date | null }>(
      sql`select meeting_reminder_next(${now.toISOString()}::timestamptz) as at`,
    )
    .then((r) => (r[0]!.at ? new Date(r[0]!.at) : null));

async function pgError(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (e) {
    const err = e instanceof Error && e.cause instanceof Error ? e.cause : (e as Error);
    return err.message;
  }
  throw new Error('esperava erro');
}

beforeEach(async () => {
  await owner`truncate push_subscriptions, closer_agenda_sent, meeting_reminders_sent, meeting_confirmations, chat_reads, chat_messages, chat_members, playbook_scripts, meetings, form_responses, sdr_sale_marks, leads, pipeline_stages, "user" restart identity cascade`;
  await owner`
    insert into "user" (id, name, email, role, can_prospect, can_close, active) values
      ('u-ana', 'Ana', 'ana@npac.test', 'HEAD', true, false, true),
      ('u-ale', 'Ale', 'ale@npac.test', 'SDR', true, false, true),
      ('u-murilo', 'Murilo', 'murilo@npac.test', 'SDR', true, false, true),
      ('u-sonia', 'Sonia', 'sonia@npac.test', 'CLOSER', false, true, true)`;
  const [stage] = await owner<{ id: string }[]>`
    insert into pipeline_stages (key, label, position) values ('SONDAGEM', 'Sondagem', 1) returning id`;
  const [l] = await owner<{ id: string }[]>`
    insert into leads (name, income_band, source, tier, stage_id, sdr_id, created_by, instagram)
    values ('Lead do Ale', 'R8_15K', 'INSTAGRAM', 'P1', ${stage!.id}, 'u-ale', 'u-ale', 'lead_ale') returning id`;
  lead = l!.id;
  const [m] = await owner<{ id: string }[]>`
    insert into meetings (lead_id, closer_id, scheduled_at, origin, created_by)
    values (${lead}, 'u-sonia', ${at}, 'DIRETO', 'u-ale') returning id`;
  meeting = m!.id;
});

afterAll(closeTestConnections);

describe('despertador de lembretes', () => {
  it('próximo lembrete é 1 h antes; depois 15 min; depois 1 min', async () => {
    expect(await next(min(120))).toEqual(min(60));
    expect(await claim(min(61))).toEqual([]);
    const h1 = await claim(min(60));
    // NPAC-92: o lead vem junto, para o lembrete abrir a ficha dele.
    expect(h1).toMatchObject([{ meeting_id: meeting, step: 'H1', sdr_id: 'u-ale', lead_id: lead }]);
    expect(h1[0]!.lead_name).toBe('Lead do Ale');
    expect(await next(min(60))).toEqual(min(15));
    expect(await claim(min(15))).toMatchObject([{ step: 'M15' }]);
    expect(await claim(min(1))).toMatchObject([{ step: 'M1' }]);
    expect(await next(min(1))).toBeNull();
  });

  it('cada etapa sai uma vez só', async () => {
    expect(await claim(min(60))).toHaveLength(1);
    expect(await claim(min(60))).toHaveLength(0);
  });

  it('parado: envia só a etapa mais recente e marca as anteriores', async () => {
    expect(await claim(min(10))).toMatchObject([{ step: 'M15' }]);
    expect(await next(min(10))).toEqual(min(1));
  });

  it('reunião já começada, cancelada ou com resultado não gera lembrete', async () => {
    expect(await claim(new Date(at.getTime() + 1000))).toEqual([]);
    await owner`update meetings set canceled_at = now() where id = ${meeting}`;
    expect(await next(min(120))).toBeNull();
    await owner`update meetings set canceled_at = null, outcome = 'DONE' where id = ${meeting}`;
    expect(await next(min(120))).toBeNull();
  });

  it('remarcar recomeça as etapas para o novo horário', async () => {
    await claim(min(60));
    const later = new Date(at.getTime() + 3 * 3600_000);
    await owner`update meetings set scheduled_at = ${later} where id = ${meeting}`;
    expect(await next(min(60))).toEqual(new Date(later.getTime() - 3600_000));
  });

  it('segue o dono atual do lead', async () => {
    await owner`update leads set sdr_id = 'u-murilo' where id = ${lead}`;
    expect(await claim(min(60))).toMatchObject([{ sdr_id: 'u-murilo' }]);
  });

  it('npac_app não lê nem grava meeting_reminders_sent direto', async () => {
    expect(await pgError(db.execute(sql`select * from meeting_reminders_sent`))).toMatch(
      /permission denied/,
    );
  });
});

// NPAC-103 (Igor, 02/12/2026): "tem como avisar o closer de todas as reuniões do dia, as 09h da manhã?"
describe('agenda do dia do closer, às 9h', () => {
  /** 10/01/2030 no horário de Brasília (a reunião do beforeEach é às 12:00). */
  const dia = (hora: string, d = '2030-01-10') => new Date(`${d}T${hora}:00-03:00`);
  const agenda = (now: Date) =>
    db
      .execute<{ closer_id: string; scheduled_at: Date | string; lead_name: string }>(
        sql`select * from closer_agenda_claim(${now.toISOString()}::timestamptz)`,
      )
      .then((r) => [...r].map((x) => [x.closer_id, new Date(x.scheduled_at), x.lead_name]));
  const marcar = (closer: string, quando: Date) =>
    owner`insert into meetings (lead_id, closer_id, scheduled_at, origin, created_by)
      values (${lead}, ${closer}, ${quando}, 'DIRETO', 'u-ale')`;

  it('devolve todas as reuniões do dia de cada closer, em ordem, uma vez por dia', async () => {
    await marcar('u-sonia', dia('09:00'));
    await marcar('u-ana', dia('23:30'));
    await marcar('u-sonia', dia('00:00', '2030-01-12'));
    expect(await agenda(dia('08:59'))).toEqual([]);
    expect(await agenda(dia('09:00'))).toEqual([
      ['u-ana', dia('23:30'), 'Lead do Ale'],
      ['u-sonia', dia('09:00'), 'Lead do Ale'],
      ['u-sonia', dia('12:00'), 'Lead do Ale'],
    ]);
    expect(await agenda(dia('09:01'))).toEqual([]);
    // À meia-noite já é o dia seguinte: a reunião das 00:00 do dia 12 não entra no dia 11.
    expect(await agenda(dia('09:00', '2030-01-11'))).toEqual([]);
  });

  it('às 9h sem reunião, a marcada depois não gera a agenda do dia', async () => {
    await owner`update meetings set canceled_at = now() where id = ${meeting}`;
    expect(await agenda(dia('09:00'))).toEqual([]);
    await marcar('u-sonia', dia('16:00'));
    expect(await agenda(dia('10:00'))).toEqual([]);
  });

  it('API parada às 9h: manda ao voltar só o que ainda falta, até o meio-dia', async () => {
    await marcar('u-sonia', dia('10:00'));
    expect(await agenda(dia('11:30'))).toEqual([['u-sonia', dia('12:00'), 'Lead do Ale']]);
    await owner`truncate closer_agenda_sent`;
    await marcar('u-sonia', dia('18:00'));
    expect(await agenda(dia('12:00'))).toEqual([]);
  });

  it('fica de fora: reunião com resultado, lead excluído e closer desativado', async () => {
    await marcar('u-ana', dia('15:00'));
    await owner`update "user" set active = false where id = 'u-ana'`;
    await owner`update meetings set outcome = 'DONE' where id = ${meeting}`;
    expect(await agenda(dia('09:00'))).toEqual([]);
    await owner`truncate closer_agenda_sent`;
    await owner`update meetings set outcome = null where id = ${meeting}`;
    await owner`update leads set deleted_at = now() where id = ${lead}`;
    expect(await agenda(dia('09:00'))).toEqual([]);
  });

  it('npac_app não lê nem grava closer_agenda_sent direto', async () => {
    expect(await pgError(db.execute(sql`select * from closer_agenda_sent`))).toMatch(
      /permission denied/,
    );
  });
});

describe('confirmações', () => {
  const confirm = (u: string, step = 'H1', when = at) =>
    as(
      u,
      sql`insert into meeting_confirmations (meeting_id, step, scheduled_at, user_id)
        values (${meeting}, ${step}, ${when.toISOString()}::timestamptz, ${u})`,
    );

  it('só o dono do lead confirma, e para o horário atual', async () => {
    await confirm('u-ale');
    expect(await pgError(confirm('u-murilo'))).toMatch(/row-level security/);
    expect(await pgError(confirm('u-ana', 'M15'))).toMatch(/row-level security/);
    expect(await pgError(confirm('u-ale', 'M15', min(5)))).toMatch(/row-level security/);
  });

  it('liderança e closer veem; outro SDR não', async () => {
    await confirm('u-ale');
    for (const u of ['u-ale', 'u-ana', 'u-sonia'])
      expect(await as(u, sql`select step from meeting_confirmations`)).toHaveLength(1);
    expect(await as('u-murilo', sql`select step from meeting_confirmations`)).toHaveLength(0);
  });
});

describe('inscrições de push', () => {
  const subscribe = (u: string, endpoint: string) =>
    as(u, sql`select push_subscribe(${endpoint}, '\\x01'::bytea, '\\x02'::bytea, 'Chrome')`);

  it('cada um vê e apaga só as suas; o aparelho passa para quem logou por último', async () => {
    await subscribe('u-ale', 'https://push.test/a');
    await subscribe('u-murilo', 'https://push.test/m');
    expect(await as('u-ale', sql`select endpoint from push_subscriptions`)).toEqual([
      { endpoint: 'https://push.test/a' },
    ]);
    await as('u-ale', sql`delete from push_subscriptions`);
    const [row] = await owner<{ n: number }[]>`select count(*)::int as n from push_subscriptions`;
    expect(row!.n).toBe(1);
    await subscribe('u-ale', 'https://push.test/m');
    expect(await as('u-murilo', sql`select endpoint from push_subscriptions`)).toEqual([]);
  });

  it('só a liderança apaga as inscrições de outra pessoa', async () => {
    await subscribe('u-ale', 'https://push.test/a');
    expect(await pgError(as('u-murilo', sql`select push_purge_user('u-ale')`))).toMatch(
      /sem permissão/,
    );
    await as('u-ana', sql`select push_purge_user('u-ale')`);
    expect(await as('u-ale', sql`select endpoint from push_subscriptions`)).toEqual([]);
  });

  // NPAC-71 (0082): em produção uma pessoa tinha 6 inscrições, 5 de iPhone, e cada aviso ia para todas.
  const APPLE = 'https://web.push.apple.com/';
  const ativar = (u: string, endpoint: string, aparelho: string) =>
    as(u, sql`select push_subscribe(${endpoint}, '\\x01'::bytea, '\\x02'::bytea, ${aparelho})`);
  const de = async (u: string) =>
    (
      await as<{ endpoint: string }>(
        u,
        sql`select endpoint from push_subscriptions order by endpoint`,
      )
    ).map((r) => r.endpoint);

  // NPAC-93 (Gabriel, 01/12/2026: "deve funcionar em todos os celulares e PCs conectados na conta"; o
  // Igor tem 2 celulares): a 0098 desfaz a regra de um iPhone por pessoa da 0082.
  it('dois iPhones da mesma pessoa ficam os dois, junto com o computador', async () => {
    await ativar('u-ale', 'https://fcm.googleapis.com/computador', 'Chrome · Windows');
    await ativar('u-ale', `${APPLE}iphone-1`, 'Safari · iOS');
    await ativar('u-murilo', `${APPLE}do-murilo`, 'Safari · iOS');
    await ativar('u-ale', `${APPLE}iphone-2`, 'Safari · iOS');
    expect(await de('u-ale')).toEqual([
      'https://fcm.googleapis.com/computador',
      `${APPLE}iphone-1`,
      `${APPLE}iphone-2`,
    ]);
    expect(await de('u-murilo')).toEqual([`${APPLE}do-murilo`]);
  });

  const visto = (u: string, endpoint: string) =>
    as<{ ok: boolean }>(u, sql`select push_visto(${endpoint}) as ok`).then((r) => r[0]!.ok);

  it('conferir o aparelho marca o visto só na inscrição da própria pessoa', async () => {
    await ativar('u-ale', `${APPLE}iphone-1`, 'Safari · iOS');
    await owner`update push_subscriptions set visto_em = now() - interval '10 days'`;
    expect(await visto('u-murilo', `${APPLE}iphone-1`)).toBe(false);
    expect(await visto('u-ale', `${APPLE}nunca-ativado`)).toBe(false);
    const [antes] = await owner<{ dias: number }[]>`
      select extract(day from now() - visto_em)::int as dias from push_subscriptions`;
    expect(antes!.dias).toBe(10);
    expect(await visto('u-ale', `${APPLE}iphone-1`)).toBe(true);
    const [depois] = await owner<{ dias: number }[]>`
      select extract(day from now() - visto_em)::int as dias from push_subscriptions`;
    expect(depois!.dias).toBe(0);
  });

  it('iPhone sem abrir o CRM há mais de 30 dias sai quando outro aparelho da pessoa aparece', async () => {
    await owner`insert into push_subscriptions (user_id, endpoint, p256dh, auth, user_agent, visto_em) values
      ('u-ale', ${`${APPLE}morto`}, '\\x01', '\\x02', 'Safari · iOS', now() - interval '31 days'),
      ('u-ale', ${`${APPLE}vivo`}, '\\x01', '\\x02', 'Safari · iOS', now() - interval '29 days'),
      ('u-ale', ${`${APPLE}hoje`}, '\\x01', '\\x02', 'Safari · iOS', now()),
      ('u-ale', 'https://fcm.googleapis.com/pc', '\\x01', '\\x02', 'Chrome · Windows', now() - interval '90 days'),
      ('u-murilo', ${`${APPLE}do-murilo`}, '\\x01', '\\x02', 'Safari · iOS', now() - interval '90 days')`;
    // Conferir um aparelho (o CRM aberto nele) limpa os iPhones mortos da mesma pessoa.
    expect(await visto('u-ale', `${APPLE}hoje`)).toBe(true);
    expect(await de('u-ale')).toEqual([
      'https://fcm.googleapis.com/pc',
      `${APPLE}hoje`,
      `${APPLE}vivo`,
    ]);
    expect(await de('u-murilo')).toEqual([`${APPLE}do-murilo`]);
    // Ativar outro aparelho também.
    await owner`update push_subscriptions set visto_em = now() - interval '40 days'
      where endpoint = ${`${APPLE}vivo`}`;
    await ativar('u-ale', `${APPLE}novo`, 'Safari · iOS');
    expect(await de('u-ale')).toEqual([
      'https://fcm.googleapis.com/pc',
      `${APPLE}hoje`,
      `${APPLE}novo`,
    ]);
  });

  it('computador, Android e Safari do Mac não perdem a inscrição anterior', async () => {
    await ativar('u-ale', 'https://fcm.googleapis.com/trabalho', 'Chrome · Windows');
    await ativar('u-ale', 'https://fcm.googleapis.com/casa', 'Chrome · Windows');
    await ativar('u-ale', 'https://fcm.googleapis.com/celular-1', 'Chrome · Android');
    await ativar('u-ale', 'https://fcm.googleapis.com/celular-2', 'Chrome · Android');
    await ativar('u-ale', `${APPLE}mac-1`, 'Safari · macOS');
    await ativar('u-ale', `${APPLE}mac-2`, 'Safari · macOS');
    expect(await de('u-ale')).toHaveLength(6);
  });

  it('a limpeza da 0082 deixa só a inscrição de iPhone mais nova de cada pessoa', async () => {
    await owner`insert into push_subscriptions (user_id, endpoint, p256dh, auth, user_agent, created_at) values
      ('u-ale', ${`${APPLE}a1`}, '\\x01', '\\x02', 'Safari · iOS', now() - interval '9 days'),
      ('u-ale', ${`${APPLE}a2`}, '\\x01', '\\x02', 'Safari · iOS', now() - interval '4 days'),
      ('u-ale', ${`${APPLE}a3`}, '\\x01', '\\x02', 'Safari · iOS', now() - interval '1 day'),
      ('u-ale', 'https://fcm.googleapis.com/pc', '\\x01', '\\x02', 'Chrome · Windows', now() - interval '9 days'),
      ('u-murilo', ${`${APPLE}m1`}, '\\x01', '\\x02', 'Safari · iOS', now() - interval '9 days')`;
    const limpeza = readFileSync(
      new URL('../drizzle/0082_push_uma_inscricao_por_iphone.sql', import.meta.url),
      'utf8',
    )
      .split('--> statement-breakpoint')
      .find((s) => /^\s*(--.*\n)*DELETE FROM push_subscriptions s USING/m.test(s));
    await owner.unsafe(limpeza!);
    expect(await de('u-ale')).toEqual(['https://fcm.googleapis.com/pc', `${APPLE}a3`]);
    expect(await de('u-murilo')).toEqual([`${APPLE}m1`]);
  });
});
