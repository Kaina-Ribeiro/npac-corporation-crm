import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { drizzle } from 'drizzle-orm/postgres-js';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runMigrations } from '../src/migrate.js';
import { closeTestConnections, createEmptyTestDb, ownerSql } from '../src/testing.js';

// NPAC-98 (Igor, 02/12/2026, "1B, 1C, 2B"): quando o SDR dono do lead é o closer da venda, ele não
// ganha a renda extra. O closer é o da venda registrada ou, ainda a registrar, o do lead. Vale também
// para as marcações que já existiam (a 0103 corrige), sem data de corte.
const BANCO = 'npac_test_closer_proprio';
const owner = ownerSql(BANCO);
const MIGRATION = 'closer_proprio_lead';

/** Aplica as migrations anteriores à da correção, numa cópia da pasta `drizzle`. */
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
    const sql = postgres(url, { max: 1, onnotice: () => {} });
    try {
      await migrate(drizzle(sql), { migrationsFolder: pasta });
    } finally {
      await sql.end({ timeout: 5 });
    }
  } finally {
    rmSync(pasta, { recursive: true, force: true });
  }
}

const id = async (q: Promise<unknown>) => ((await q) as { id: string }[])[0]!.id;

let completo: string;
let venda: string;
let follow: string;
let n = 0;

/** Lead do Murilo (SDR e Closer) em Venda; `closer` = o do lead (nulo: só o da reunião). */
async function lead(closer: string | null) {
  n += 1;
  return id(owner`
    insert into leads (name, income_band, source, tier, stage_id, sdr_id, closer_id, created_by, instagram)
    values (${`lead${n}`}, 'R8_15K', 'BIO', 'P1', ${venda}, 'u-murilo', ${closer}, 'u-murilo', ${`lead${n}`})
    returning id`);
}
const reuniao = (l: string, closer: string) =>
  id(owner`
    insert into meetings (lead_id, closer_id, scheduled_at, origin, created_by, outcome, outcome_at)
    values (${l}, ${closer}, '2026-11-20T14:00:00Z', 'DIRETO', 'u-murilo', 'DONE', '2026-11-20T14:00:00Z')
    returning id`);
const registrar = (l: string, closer: string, { estornada = false, method = 'PIX' } = {}) =>
  id(owner`
    insert into deals (lead_id, product_id, product_name, catalog_price_cents, closer_id, sdr_id,
      total_cents, method, request_key, request_hash, created_by, previous_stage_id, reversed_at, reversed_by)
    values (${l}, ${completo}, 'Nação Completo', 350000, ${closer}, 'u-murilo', 350000, ${method},
      gen_random_uuid(), 'h', 'u-ana', ${follow}, ${estornada ? new Date() : null},
      ${estornada ? 'u-ana' : null}) returning id`);
const marcar = (l: string, reuniaoId: string | null = null) =>
  id(owner`
    insert into sdr_sale_marks (lead_id, sdr_id, product_id, meeting_id, bonus_cents, catalog_bonus_cents, method, marked_by)
    values (${l}, 'u-murilo', ${completo}, ${reuniaoId}, 2000, 2000, 'PIX', 'u-murilo') returning id`);
const marcacao = async (l: string) =>
  (
    await owner<{ cents: number; catalogo: number; closer: string | null }[]>`
      select bonus_cents as cents, catalog_bonus_cents as catalogo, closer_id as closer
      from sdr_sale_marks where lead_id = ${l} order by marked_at desc limit 1`
  )[0]!;

const antes: Record<string, string> = {};

beforeAll(async () => {
  const url = await createEmptyTestDb(BANCO);
  await migrarAteAntes(url);
  await owner`
    insert into "user" (id, name, email, role, can_prospect, can_close) values
      ('u-ana', 'Ana', 'ana@npac.test', 'HEAD', true, false),
      ('u-murilo', 'Murilo', 'murilo@npac.test', 'SDR', true, true),
      ('u-sonia', 'Sônia', 'sonia@npac.test', 'CLOSER', false, true)`;
  [venda, follow] = (await Promise.all(
    [
      ['VENDA', 'Venda Fechada', 1],
      ['EM_FOLLOW', 'Em follow', 2],
    ].map(([key, label, position]) =>
      id(owner`insert into pipeline_stages (key, label, position)
        values (${key as string}, ${label as string}, ${position as number}) returning id`),
    ),
  )) as [string, string];
  completo = await id(owner`
    insert into products (code, name, closer_id, price_cents, sdr_bonus_cents)
    values ('NACAO_COMPLETO', 'Nação Completo', 'u-sonia', 350000, 2000) returning id`);

  // Antes da 0103: todas com a renda cheia.
  antes.proprioRegistrada = await lead('u-murilo');
  antes.outroCloser = await lead('u-sonia');
  antes.proprioARegistrar = await lead('u-murilo');
  antes.soReuniao = await lead(null);
  antes.registradaPorOutro = await lead('u-murilo');
  antes.cancelada = await lead('u-murilo');
  for (const [nome, l] of Object.entries(antes))
    await marcar(l, nome === 'soReuniao' ? await reuniao(l, 'u-murilo') : null);
  await registrar(antes.proprioRegistrada, 'u-murilo');
  await registrar(antes.outroCloser, 'u-sonia');
  await registrar(antes.registradaPorOutro, 'u-sonia');
  await owner`update sdr_sale_marks set canceled_at = now() where lead_id = ${antes.cancelada}`;

  await runMigrations(url);
});

afterAll(closeTestConnections);

describe('marcações de antes da 0103 (sem data de corte)', () => {
  it('SDR que é o closer da venda registrada perde a renda; o valor do catálogo fica guardado', async () => {
    expect(await marcacao(antes.proprioRegistrada!)).toEqual({
      cents: 0,
      catalogo: 2000,
      closer: 'u-murilo',
    });
  });

  it('ainda a registrar vale o closer do lead; sem ele, o da reunião', async () => {
    expect(await marcacao(antes.proprioARegistrar!)).toMatchObject({
      cents: 0,
      closer: 'u-murilo',
    });
    expect(await marcacao(antes.soReuniao!)).toMatchObject({ cents: 0, closer: 'u-murilo' });
  });

  it('venda com outro closer segue com a renda, mesmo com o lead no nome dele', async () => {
    expect(await marcacao(antes.outroCloser!)).toMatchObject({ cents: 2000, closer: 'u-sonia' });
    expect(await marcacao(antes.registradaPorOutro!)).toMatchObject({
      cents: 2000,
      closer: 'u-sonia',
    });
  });

  it('a marcação cancelada não muda', async () => {
    expect(await marcacao(antes.cancelada!)).toEqual({ cents: 2000, catalogo: 2000, closer: null });
  });
});

describe('marcações novas', () => {
  it('no próprio lead com ele de closer: R$ 0; com outro closer, o valor do catálogo', async () => {
    const proprio = await lead('u-murilo');
    await marcar(proprio);
    expect(await marcacao(proprio)).toEqual({ cents: 0, catalogo: 2000, closer: 'u-murilo' });
    const outro = await lead('u-sonia');
    await marcar(outro);
    expect(await marcacao(outro)).toEqual({ cents: 2000, catalogo: 2000, closer: 'u-sonia' });
  });

  it('registrada a venda, vale o closer do registro: ele mesmo zera, outro devolve', async () => {
    const zera = await lead('u-sonia');
    await marcar(zera);
    await registrar(zera, 'u-murilo');
    expect(await marcacao(zera)).toMatchObject({ cents: 0, closer: 'u-murilo' });
    const devolve = await lead('u-murilo');
    await marcar(devolve);
    await registrar(devolve, 'u-sonia');
    expect(await marcacao(devolve)).toMatchObject({ cents: 2000, closer: 'u-sonia' });
  });

  it('marcação de uma venda já registrada leva o closer do registro; a estornada não manda', async () => {
    const l = await lead('u-sonia');
    await registrar(l, 'u-murilo');
    await marcar(l);
    expect(await marcacao(l)).toMatchObject({ cents: 0, closer: 'u-murilo' });
    const estornada = await lead('u-sonia');
    await registrar(estornada, 'u-murilo', { estornada: true });
    await marcar(estornada);
    expect(await marcacao(estornada)).toMatchObject({ cents: 2000, closer: 'u-sonia' });
  });

  it('o boleto continua sem renda com outro closer (NPAC-96)', async () => {
    const l = await lead('u-sonia');
    await marcar(l);
    await registrar(l, 'u-sonia', { method: 'BANK_SLIP' });
    expect(await marcacao(l)).toMatchObject({ cents: 0, closer: 'u-sonia' });
  });
});
