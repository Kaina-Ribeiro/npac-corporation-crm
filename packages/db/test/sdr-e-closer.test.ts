import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runMigrations } from '../src/migrate.js';
import { appDb, closeTestConnections, createEmptyTestDb, ownerSql } from '../src/testing.js';
import { withUser } from '../src/with-user.js';

// NPAC-90 (Igor, 30/11/2026, "1A, 2A"): o Murilo é Closer e também prospecta ("Atua como SDR"), sem
// virar Head. A 0097 troca o nome do cargo pelas caixas e pela relação com a linha.
const BANCO = 'npac_test_sdr_closer';
const owner = ownerSql(BANCO);
const db = appDb(BANCO);

let sondagem: string;
let doAle: string;
let doMurilo: string;
let daSonia: string;
let reuniaoDoAle: string;

const id = async (q: Promise<unknown>) => ((await q) as { id: string }[])[0]!.id;

/** O drizzle embrulha o erro do Postgres; devolve o código do original. */
async function codigo(p: Promise<unknown>): Promise<string | undefined> {
  try {
    await p;
    return undefined;
  } catch (e) {
    const c = e instanceof Error && e.cause instanceof Error ? e.cause : e;
    return (c as { code?: string }).code;
  }
}

const como = <T>(uid: string, fn: Parameters<typeof withUser<T>>[2]) => withUser(db, uid, fn);

const caixas = async (uid: string) =>
  (
    await owner<{ role: string; p: boolean; c: boolean }[]>`
      select role::text, can_prospect as p, can_close as c from "user" where id = ${uid}`
  )[0];

beforeAll(async () => {
  const url = await createEmptyTestDb(BANCO);
  await runMigrations(url);
  await owner`
    insert into "user" (id, name, email, role, can_prospect, can_close) values
      ('u-ana', 'Ana', 'ana@x.test', 'HEAD', false, false),
      ('u-dir', 'Dir', 'dir@x.test', 'DIRETOR', false, false),
      ('u-ale', 'Ale', 'ale@x.test', 'SDR', true, false),
      ('u-murilo', 'Murilo', 'murilo@x.test', 'CLOSER', true, true),
      ('u-bia', 'Bia', 'bia@x.test', 'SDR', true, true),
      ('u-sonia', 'Sônia', 'sonia@x.test', 'CLOSER', false, true)`;
  sondagem = await id(owner`
    insert into pipeline_stages (key, label, position) values ('SONDAGEM', 'Sondagem', 1) returning id`);
  const lead = (nome: string, sdr: string) =>
    id(owner`
      insert into leads (name, income_band, source, tier, stage_id, sdr_id, created_by, instagram)
      values (${nome}, 'R8_15K', 'BIO', 'P1', ${sondagem}, ${sdr}, ${sdr}, ${nome}) returning id`);
  doAle = await lead('lead_do_ale', 'u-ale');
  doMurilo = await lead('lead_do_murilo', 'u-murilo');
  // Ex-SDR que hoje é só Closer e ficou dono de um lead antigo.
  daSonia = await lead('lead_da_sonia', 'u-sonia');
  // O Murilo é o closer da reunião do lead do Ale.
  reuniaoDoAle = await id(owner`
    insert into meetings (lead_id, closer_id, scheduled_at, origin, created_by)
    values (${doAle}, 'u-murilo', now() + interval '1 day', 'DIRETO', 'u-ale') returning id`);
});

afterAll(closeTestConnections);

describe('caixas por cargo (CHECK user_cargo_caixas)', () => {
  it('SDR pode marcar "Atua como Closer" e Closer "Atua como SDR"', async () => {
    expect(await caixas('u-bia')).toEqual({ role: 'SDR', p: true, c: true });
    expect(await caixas('u-murilo')).toEqual({ role: 'CLOSER', p: true, c: true });
  });

  it('a função do próprio cargo não sai; Acompanhamento continua sem caixa', async () => {
    expect(await codigo(owner`update "user" set can_prospect = false where id = 'u-bia'`)).toBe(
      '23514',
    );
    expect(await codigo(owner`update "user" set can_close = false where id = 'u-murilo'`)).toBe(
      '23514',
    );
    await owner`insert into "user" (id, name, email, role) values ('u-ac', 'Ac', 'ac@x.test', 'ACOMPANHAMENTO')`;
    expect(await codigo(owner`update "user" set can_close = true where id = 'u-ac'`)).toBe('23514');
  });
});

describe('troca de cargo (area_sincronizar)', () => {
  it('no mesmo cargo a caixa extra fica; trocando de cargo volta ao padrão do cargo novo', async () => {
    await como('u-dir', (t) =>
      t.execute(sql`select area_definir_membro('u-bia', 'COMERCIAL', 'SDR', false)`),
    );
    expect(await caixas('u-bia')).toEqual({ role: 'SDR', p: true, c: true });
    await como('u-dir', (t) =>
      t.execute(sql`select area_definir_membro('u-bia', 'COMERCIAL', 'CLOSER', false)`),
    );
    expect(await caixas('u-bia')).toEqual({ role: 'CLOSER', p: false, c: true });
    await como('u-dir', (t) =>
      t.execute(sql`select area_definir_membro('u-bia', 'COMERCIAL', 'SDR', false)`),
    );
    expect(await caixas('u-bia')).toEqual({ role: 'SDR', p: true, c: false });
    await owner`update "user" set can_close = true where id = 'u-bia'`;
  });
});

describe('o Murilo (Closer que atua como SDR) no banco', () => {
  it('cadastra lead só em nome próprio; o só Closer não cadastra', async () => {
    const novo = (uid: string, sdr: string) =>
      como(uid, (t) =>
        t.execute(sql`
          insert into leads (name, income_band, source, tier, stage_id, sdr_id, created_by, instagram)
          values ('novo', 'R8_15K', 'BIO', 'P1', ${sondagem}, ${sdr}, ${uid}, ${`n_${uid}_${sdr}`})`),
      );
    expect(await codigo(novo('u-murilo', 'u-murilo'))).toBeUndefined();
    expect(await codigo(novo('u-murilo', 'u-ale'))).toBe('42501');
    expect(await codigo(novo('u-sonia', 'u-sonia'))).toBe('42501');
    expect(await codigo(novo('u-ale', 'u-ale'))).toBeUndefined();
  });

  it('agenda só nos leads de que é o dono; no lead do Ale (onde é o closer) não', async () => {
    const agenda = (uid: string, lead: string) =>
      como(uid, (t) =>
        t.execute(sql`
          insert into meetings (lead_id, closer_id, scheduled_at, origin, created_by)
          values (${lead}, 'u-sonia', now() + interval '2 days' + random() * interval '1 day', 'DIRETO', ${uid})`),
      );
    expect(await codigo(agenda('u-murilo', doMurilo))).toBeUndefined();
    expect(await codigo(agenda('u-murilo', doAle))).toBe('42501');
    expect(await codigo(agenda('u-sonia', daSonia))).toBe('42501');
  });

  it('vê as reuniões dos leads dele e as que conduz; cancela a que conduz', async () => {
    const vistas = await como('u-murilo', (t) =>
      t.execute<{ lead_id: string }>(sql`select lead_id from meetings`),
    );
    expect(new Set(vistas.map((r) => r.lead_id))).toEqual(new Set([doMurilo, doAle]));
    const [r] = await owner<
      { version: number }[]
    >`select version from meetings where id = ${reuniaoDoAle}`;
    const [c] = await como('u-murilo', (t) =>
      t.execute<{ ok: boolean }>(
        sql`select cancel_meeting(${reuniaoDoAle}::uuid, ${r!.version}) as ok`,
      ),
    );
    expect(c!.ok).toBe(true);
  });

  it('edita o próprio lead como SDR; no lead do Ale só mexe na etapa, como closer', async () => {
    // Reunião ativa de novo para ele ver o lead do Ale.
    await owner`update meetings set canceled_at = null where id = ${reuniaoDoAle}`;
    const renomeia = (uid: string, lead: string) =>
      como(uid, (t) => t.execute(sql`update leads set summary = 'anotado' where id = ${lead}`));
    expect(await codigo(renomeia('u-murilo', doMurilo))).toBeUndefined();
    expect(await codigo(renomeia('u-murilo', doAle))).toBe('42501');
    // Só Closer dono de lead antigo continua só mexendo na etapa.
    expect(await codigo(renomeia('u-sonia', daSonia))).toBe('42501');
    expect(await codigo(renomeia('u-ale', doAle))).toBeUndefined();
  });

  it('as caixas de quem está logado: app_atua_sdr() e app_atua_closer()', async () => {
    const caixa = (uid: string) =>
      como(uid, (t) =>
        t.execute<{ s: boolean; c: boolean }>(
          sql`select app_atua_sdr() as s, app_atua_closer() as c`,
        ),
      );
    expect((await caixa('u-murilo'))[0]).toEqual({ s: true, c: true });
    expect((await caixa('u-ale'))[0]).toEqual({ s: true, c: false });
    expect((await caixa('u-sonia'))[0]).toEqual({ s: false, c: true });
    await owner`update "user" set active = false where id = 'u-murilo'`;
    expect((await caixa('u-murilo'))[0]).toEqual({ s: false, c: false });
    await owner`update "user" set active = true where id = 'u-murilo'`;
  });
});
