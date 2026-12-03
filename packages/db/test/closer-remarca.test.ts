import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { runMigrations } from '../src/migrate.js';
import { appDb, closeTestConnections, createEmptyTestDb, ownerSql } from '../src/testing.js';
import { withUser } from '../src/with-user.js';

// NPAC-108 (Igor, 03/12/2026, "1A"): no "Remarcado", o closer põe a nova data. O banco só deixa ele criar a
// reunião que substitui a que ele mesmo acabou de marcar como Remarcada, no nome dele e no futuro.
const BANCO = 'npac_test_closer_remarca';
const owner = ownerSql(BANCO);
const db = appDb(BANCO);

let lead: string;
const id = async (q: Promise<unknown>) => ((await q) as { id: string }[])[0]!.id;

async function codigo(p: Promise<unknown>): Promise<string | undefined> {
  try {
    await p;
    return undefined;
  } catch (e) {
    const c = e instanceof Error && e.cause instanceof Error ? e.cause : e;
    return (c as { code?: string }).code;
  }
}

beforeAll(async () => {
  const url = await createEmptyTestDb(BANCO);
  await runMigrations(url);
  await owner`
    insert into "user" (id, name, email, role, can_prospect, can_close) values
      ('u-ana', 'Ana', 'ana@x.test', 'HEAD', false, false),
      ('u-ale', 'Ale', 'ale@x.test', 'SDR', true, false),
      ('u-murilo', 'Murilo', 'murilo@x.test', 'CLOSER', true, true),
      ('u-sonia', 'Sônia', 'sonia@x.test', 'CLOSER', false, true)`;
  const etapa = await id(owner`
    insert into pipeline_stages (key, label, position) values ('SONDAGEM', 'Sondagem', 1) returning id`);
  lead = await id(owner`
    insert into leads (name, income_band, source, tier, stage_id, sdr_id, created_by, instagram)
    values ('lead', 'R8_15K', 'BIO', 'P1', ${etapa}, 'u-ale', 'u-ale', 'lead') returning id`);
});
afterAll(closeTestConnections);
beforeEach(() => owner`delete from meetings`);

/** Reunião a `horas` de agora (negativo = já passou). */
const reuniao = (
  horas: number,
  closer = 'u-sonia',
  outcome: string | null = null,
  cancelada = false,
) =>
  id(owner`
    insert into meetings (lead_id, closer_id, scheduled_at, origin, created_by, outcome, outcome_at, canceled_at)
    values (${lead}, ${closer}, now() + make_interval(hours => ${horas}), 'DIRETO', 'u-ale',
      ${outcome}::meeting_outcome, case when ${outcome}::text is null then null else now() end,
      case when ${cancelada} then now() end) returning id`);
const marca = (
  uid: string,
  { closer = uid, horas = 30, outcome = null as string | null, autor = uid } = {},
) =>
  codigo(
    withUser(db, uid, (t) =>
      t.execute(sql`
        insert into meetings (lead_id, closer_id, scheduled_at, origin, created_by, outcome, outcome_at)
        values (${lead}, ${closer}, now() + make_interval(hours => ${horas}), 'FOLLOW', ${autor},
          ${outcome}::meeting_outcome, case when ${outcome}::text is null then null else now() end)
        returning id`),
    ),
  );
const jaRemarcada = async (uid: string, m: string) =>
  (
    await withUser(db, uid, (t) =>
      t.execute<{ sim: boolean }>(sql`select reuniao_ja_remarcada(${m}::uuid) as sim`),
    )
  )[0]!.sim;

describe('0114: o closer marca a reunião que substitui a Remarcada dele', () => {
  it('depois do "Remarcado" dele, uma vez só', async () => {
    await reuniao(-2, 'u-sonia', 'RESCHEDULED');
    expect(await marca('u-sonia')).toBeUndefined();
    const [nova] = await owner<{ sdr_id: string }[]>`
      select sdr_id from meetings where outcome is null`;
    expect(nova!.sdr_id).toBe('u-ale');
    // A substituta já existe: não cria outra.
    expect(await marca('u-sonia', { horas: 50 })).toBe('42501');
  });

  it('com "Atua como SDR" e closer do lead de outro SDR, também', async () => {
    await reuniao(-2, 'u-murilo', 'RESCHEDULED');
    expect(await marca('u-murilo')).toBeUndefined();
  });

  it.each([
    ['sem resultado', null],
    ['realizada', 'DONE'],
    ['no-show', 'NO_SHOW'],
  ])('com a reunião %s, não', async (_nome, outcome) => {
    await reuniao(-2, 'u-sonia', outcome);
    expect(await marca('u-sonia')).toBe('42501');
  });

  it('a Remarcada de outro closer não abre para ele', async () => {
    await reuniao(-2, 'u-murilo', 'RESCHEDULED');
    await reuniao(-5, 'u-sonia', 'DONE');
    expect(await marca('u-sonia')).toBe('42501');
  });

  it('nem quando outro closer já tem a reunião seguinte', async () => {
    await reuniao(-5, 'u-sonia', 'RESCHEDULED');
    await reuniao(20, 'u-murilo');
    expect(await marca('u-sonia')).toBe('42501');
  });

  it('só no nome dele, no futuro, sem resultado e assinada por ele', async () => {
    await reuniao(-2, 'u-sonia', 'RESCHEDULED');
    expect(await marca('u-sonia', { closer: 'u-murilo' })).toBe('42501');
    expect(await marca('u-sonia', { horas: -1 })).toBe('42501');
    expect(await marca('u-sonia', { outcome: 'DONE' })).toBe('42501');
    expect(await marca('u-sonia', { autor: 'u-ale' })).toBe('42501');
  });

  it('SDR do lead e liderança agendam como antes', async () => {
    expect(await marca('u-ale', { closer: 'u-sonia' })).toBeUndefined();
    expect(await marca('u-ana', { closer: 'u-sonia', horas: 60 })).toBeUndefined();
  });
});

describe('reuniao_ja_remarcada: existe reunião do lead depois desta', () => {
  it('vê a de outro closer, ignora a cancelada e a anterior', async () => {
    const m = await reuniao(-5);
    await reuniao(-9, 'u-murilo', 'DONE');
    await reuniao(9, 'u-murilo', null, true);
    expect(await jaRemarcada('u-sonia', m)).toBe(false);
    await reuniao(20, 'u-murilo');
    expect(await jaRemarcada('u-sonia', m)).toBe(true);
  });

  it('sem ninguém logado não responde', async () => {
    const m = await reuniao(-5);
    await reuniao(20, 'u-murilo');
    const [r] = await owner<{ sim: boolean }[]>`select reuniao_ja_remarcada(${m}::uuid) as sim`;
    expect(r!.sim).toBe(false);
  });
});
