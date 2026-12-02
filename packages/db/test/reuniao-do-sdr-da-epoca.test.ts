import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { drizzle } from 'drizzle-orm/postgres-js';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import { sql } from 'drizzle-orm';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runMigrations } from '../src/migrate.js';
import { appDb, closeTestConnections, createEmptyTestDb, ownerSql } from '../src/testing.js';
import { withUser } from '../src/with-user.js';

// NPAC-99: a reunião guarda o SDR dela (`meetings.sdr_id`), gravado só pelo banco. Na troca de dono do lead, a que já
// passou ou tem resultado fica com o SDR antigo; a futura em aberto vai para o novo.
const BANCO = 'npac_test_reuniao_sdr';
const owner = ownerSql(BANCO);
const app = appDb(BANCO);
const MIGRATION = 'reuniao_do_sdr_da_epoca';

/** Aplica as migrations anteriores à desta mudança, numa cópia da pasta `drizzle`. */
async function migrarAteAntes(url: string) {
  const pasta = mkdtempSync(join(tmpdir(), 'npac-migrations-'));
  try {
    cpSync(fileURLToPath(new URL('../drizzle', import.meta.url)), pasta, { recursive: true });
    const arquivo = join(pasta, 'meta', '_journal.json');
    const journal = JSON.parse(readFileSync(arquivo, 'utf8')) as { entries: { tag: string }[] };
    const i = journal.entries.findIndex((e) => e.tag.includes(MIGRATION));
    expect(i).toBeGreaterThan(0);
    journal.entries = journal.entries.slice(0, i);
    writeFileSync(arquivo, JSON.stringify(journal));
    const conexao = postgres(url, { max: 1, onnotice: () => {} });
    try {
      await migrate(drizzle(conexao), { migrationsFolder: pasta });
    } finally {
      await conexao.end({ timeout: 5 });
    }
  } finally {
    rmSync(pasta, { recursive: true, force: true });
  }
}

const id = async (q: Promise<unknown>) => ((await q) as { id: string }[])[0]!.id;
let etapa: string;
let n = 0;
async function novoLead(sdr: string) {
  n += 1;
  return id(owner`
    insert into leads (name, income_band, source, tier, stage_id, sdr_id, created_by, instagram)
    values (${`lead${n}`}, 'R8_15K', 'BIO', 'P1', ${etapa}, ${sdr}, ${sdr}, ${`lead${n}`}) returning id`);
}
/** Reunião `horas` a partir de agora (negativo = já passou). */
async function reuniao(
  lead: string,
  horas: number,
  outcome: string | null = null,
  opts: { closer?: string; cancelada?: boolean } = {},
) {
  n += 1;
  const at = new Date(Date.now() + horas * 3_600_000 + n * 60_000);
  return id(owner`
    insert into meetings (lead_id, closer_id, scheduled_at, origin, created_by, outcome, outcome_at, canceled_at)
    values (${lead}, ${opts.closer ?? 'u-sonia'}, ${at}, 'DIRETO', 'u-ana', ${outcome}, ${outcome ? at : null},
      ${opts.cancelada ? at : null}) returning id`);
}
const dono = async (m: string) =>
  (await owner<{ sdr_id: string }[]>`select sdr_id from meetings where id = ${m}`)[0]!.sdr_id;
const trocar = (l: string, sdr: string) => owner`update leads set sdr_id = ${sdr} where id = ${l}`;
const semLead = async (quem: string) =>
  withUser(app, quem, async (tx) => [
    ...(await tx.execute<{ id: string; repetida: boolean }>(
      sql`select id, repetida from sdr_reunioes_sem_lead() order by scheduled_at`,
    )),
  ]);

let antiga: string;

beforeAll(async () => {
  const url = await createEmptyTestDb(BANCO);
  await migrarAteAntes(url);
  await owner`
    insert into "user" (id, name, email, role, can_prospect, can_close) values
      ('u-ana', 'Ana', 'ana@npac.test', 'HEAD', true, false),
      ('u-ale', 'Ale', 'ale@npac.test', 'SDR', true, false),
      ('u-igor', 'Igor', 'igor@npac.test', 'SDR', true, false),
      ('u-murilo', 'Murilo', 'murilo@npac.test', 'SDR', true, true),
      ('u-sonia', 'Sônia', 'sonia@npac.test', 'CLOSER', false, true)`;
  etapa = await id(
    owner`insert into pipeline_stages (key, label, position) values ('VENDA', 'Venda Fechada', 1) returning id`,
  );
  const l = await novoLead('u-ale');
  antiga = await reuniao(l, -48, 'DONE');
  await trocar(l, 'u-igor');
  await runMigrations(url);
});
afterAll(closeTestConnections);

describe('meetings.sdr_id', () => {
  it('as reuniões de antes ficam com o dono de hoje do lead', async () => {
    expect(await dono(antiga)).toBe('u-igor');
  });

  it('nasce com o dono do lead e ignora o valor enviado, no INSERT e no UPDATE', async () => {
    const l = await novoLead('u-ale');
    const m = await id(owner`
      insert into meetings (lead_id, closer_id, sdr_id, scheduled_at, origin, created_by, outcome, outcome_at)
      values (${l}, 'u-sonia', 'u-igor', now() - interval '1 day', 'DIRETO', 'u-ana', 'DONE', now()) returning id`);
    expect(await dono(m)).toBe('u-ale');
    await withUser(app, 'u-ana', (tx) =>
      tx.execute(sql`update meetings set sdr_id = 'u-igor' where id = ${m}`),
    );
    expect(await dono(m)).toBe('u-ale');
  });

  it('na troca de dono, só a futura em aberto vai para o novo', async () => {
    const l = await novoLead('u-ale');
    const passadas = [
      await reuniao(l, -72, 'DONE'),
      await reuniao(l, -71, 'NO_SHOW'),
      await reuniao(l, -70, 'RESCHEDULED'),
      await reuniao(l, -69),
      await reuniao(l, 48, null, { cancelada: true }),
      await reuniao(l, 49, 'RESCHEDULED'),
    ];
    const futura = await reuniao(l, 50);
    await trocar(l, 'u-igor');
    for (const m of passadas) expect(await dono(m)).toBe('u-ale');
    expect(await dono(futura)).toBe('u-igor');
    // Voltou para o Ale: a dele continua dele e a futura volta.
    await trocar(l, 'u-ale');
    expect(await dono(futura)).toBe('u-ale');
  });

  it('a antiga sem resultado: com resultado depois da troca fica; remarcada para o futuro vai (R3)', async () => {
    const l = await novoLead('u-ale');
    const fica = await reuniao(l, -30);
    const vai = await reuniao(l, -29);
    await trocar(l, 'u-igor');
    await owner`update meetings set outcome = 'DONE', outcome_at = now() where id = ${fica}`;
    await owner`update meetings set scheduled_at = now() + interval '1 day' where id = ${vai}`;
    expect(await dono(fica)).toBe('u-ale');
    expect(await dono(vai)).toBe('u-igor');
    // Corrigir o resultado ou o horário no passado não muda o SDR.
    await owner`update meetings set outcome = 'NO_SHOW' where id = ${fica}`;
    expect(await dono(fica)).toBe('u-ale');
  });
});

describe('reuniões e vendas do SDR que perdeu o lead', () => {
  it('cada um recebe só as suas que a RLS já não mostra, com a repetida marcada', async () => {
    await owner`truncate meetings cascade`;
    const l = await novoLead('u-ale');
    const [a, b] = [await reuniao(l, -80, 'DONE'), await reuniao(l, -79, 'DONE')];
    await reuniao(l, 24);
    expect(await semLead('u-ale')).toEqual([]); // ainda é dele: a RLS mostra
    await trocar(l, 'u-murilo');
    const daSonia = await reuniao(l, -2, 'DONE');
    expect(await semLead('u-ale')).toEqual([
      { id: a, repetida: false },
      { id: b, repetida: true },
    ]);
    for (const outro of ['u-igor', 'u-murilo', 'u-sonia', 'u-ana'])
      expect(await semLead(outro)).toEqual([]);
    // Trocou de novo: as do Murilo entram para ele, repetidas (a primeira foi do Ale).
    await trocar(l, 'u-igor');
    expect(await semLead('u-murilo')).toEqual([{ id: daSonia, repetida: true }]);
    // A linha da reunião e a do lead seguem fechadas para o SDR antigo.
    const [r] = await withUser(app, 'u-ale', (tx) =>
      tx.execute<{ n: number }>(
        sql`select (select count(*)::int from meetings) + (select count(*)::int from leads where id = ${l}) as n`,
      ),
    );
    expect(r!.n).toBe(0);
  });

  it('quem foi o closer da reunião continua vendo pela RLS, e ela não vem em dobro', async () => {
    const l = await novoLead('u-murilo');
    const dele = await reuniao(l, -60, 'DONE', { closer: 'u-murilo' });
    const daSonia = await reuniao(l, -59, 'DONE');
    await trocar(l, 'u-igor');
    const ids = (await semLead('u-murilo')).map((r) => r.id);
    expect(ids).toContain(daSonia);
    expect(ids).not.toContain(dele);
  });

  it('lead excluído sai; conta desativada, closer e liderança não recebem nada', async () => {
    const l = await novoLead('u-ale');
    const x = await reuniao(l, -50, 'DONE');
    await trocar(l, 'u-igor');
    expect((await semLead('u-ale')).map((r) => r.id)).toContain(x);
    await owner`update leads set deleted_at = now() where id = ${l}`;
    expect((await semLead('u-ale')).map((r) => r.id)).not.toContain(x);
    await owner`update "user" set active = false where id = 'u-ale'`;
    expect(await semLead('u-ale')).toEqual([]);
    await owner`update "user" set active = true where id = 'u-ale'`;
  });

  it('a venda do SDR da época, sem valor e sem a do lead que ele ainda vê', async () => {
    const produto = await id(owner`
      insert into products (code, name, closer_id, price_cents) values ('N', 'Nação', 'u-sonia', 1000) returning id`);
    const l = await novoLead('u-ale');
    const d = await id(owner`
      insert into deals (lead_id, product_id, product_name, catalog_price_cents, closer_id, sdr_id, total_cents,
        method, request_key, request_hash, created_by, previous_stage_id)
      values (${l}, ${produto}, 'Nação', 1000, 'u-sonia', 'u-ale', 1000, 'PIX', gen_random_uuid(), 'h', 'u-ana', ${etapa})
      returning id`);
    const vendas = (quem: string) =>
      withUser(app, quem, async (tx) => [
        ...(await tx.execute<Record<string, unknown>>(sql`select * from sdr_vendas_sem_lead()`)),
      ]);
    expect(await vendas('u-ale')).toEqual([]);
    await trocar(l, 'u-igor');
    const [v] = await vendas('u-ale');
    expect(v).toMatchObject({ id: d, closer_id: 'u-sonia', sdr_id: 'u-ale' });
    expect(Object.keys(v!).some((k) => k.includes('cents'))).toBe(false);
    for (const outro of ['u-igor', 'u-sonia', 'u-ana']) expect(await vendas(outro)).toEqual([]);
    await owner`update deals set reversed_at = now(), reversed_by = 'u-ana' where id = ${d}`;
    expect(await vendas('u-ale')).toEqual([]);
  });

  it('as funções são do dono do banco, estáveis e fechadas ao PUBLIC; os gatilhos, nem ao npac_app', async () => {
    const rows = await owner<
      { proname: string; secdef: boolean; publico: boolean; app: boolean }[]
    >`
      select p.proname, p.prosecdef as secdef, has_function_privilege('public', p.oid, 'execute') as publico,
        has_function_privilege('npac_app', p.oid, 'execute') as app
      from pg_proc p join pg_namespace s on s.oid = p.pronamespace
      where s.nspname = 'public' and p.proname in
        ('sdr_reunioes_sem_lead', 'sdr_vendas_sem_lead', 'meetings_sdr', 'leads_meetings_sdr') order by 1`;
    expect(rows).toEqual([
      { proname: 'leads_meetings_sdr', secdef: true, publico: false, app: false },
      { proname: 'meetings_sdr', secdef: true, publico: false, app: false },
      { proname: 'sdr_reunioes_sem_lead', secdef: true, publico: false, app: true },
      { proname: 'sdr_vendas_sem_lead', secdef: true, publico: false, app: true },
    ]);
  });
});
