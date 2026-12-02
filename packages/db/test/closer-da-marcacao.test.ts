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

// NPAC-98, auditoria da v0.33 (B1): com a venda ainda a registrar, trocar o closer do lead troca o closer
// da marcação e a renda extra do SDR. Com a venda registrada, vale o closer dela. A 0104 também acerta as
// marcações que ficaram para trás.
const BANCO = 'npac_test_closer_marcacao';
const owner = ownerSql(BANCO);
const MIGRATION = 'closer_da_marcacao';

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
let n = 0;

/** Lead do Murilo (SDR e Closer) em Venda, já com a venda marcada por ele no Pix. */
async function marcada(closer: string | null, reuniaoCom: string | null = null) {
  n += 1;
  const l = await id(owner`
    insert into leads (name, income_band, source, tier, stage_id, sdr_id, closer_id, created_by, instagram)
    values (${`lead${n}`}, 'R8_15K', 'BIO', 'P1', ${venda}, 'u-murilo', ${closer}, 'u-murilo', ${`lead${n}`})
    returning id`);
  const m = reuniaoCom
    ? await id(owner`
        insert into meetings (lead_id, closer_id, scheduled_at, origin, created_by, outcome, outcome_at)
        values (${l}, ${reuniaoCom}, '2026-11-20T14:00:00Z', 'DIRETO', 'u-murilo', 'DONE', '2026-11-20T14:00:00Z')
        returning id`)
    : null;
  await owner`
    insert into sdr_sale_marks (lead_id, sdr_id, product_id, meeting_id, bonus_cents, catalog_bonus_cents, method, marked_by)
    values (${l}, 'u-murilo', ${completo}, ${m}, 2000, 2000, 'PIX', 'u-murilo')`;
  return l;
}
const registrar = (l: string, closer: string) => owner`
  insert into deals (lead_id, product_id, product_name, catalog_price_cents, closer_id, sdr_id,
    total_cents, method, request_key, request_hash, created_by, previous_stage_id)
  values (${l}, ${completo}, 'Nação Completo', 350000, ${closer}, 'u-murilo', 350000, 'PIX',
    gen_random_uuid(), 'h', 'u-ana', ${venda})`;
const trocar = (l: string, closer: string | null) =>
  owner`update leads set closer_id = ${closer} where id = ${l}`;
const marcacao = async (l: string) =>
  (
    await owner<{ cents: number; catalogo: number; closer: string | null }[]>`
      select bonus_cents as cents, catalog_bonus_cents as catalogo, closer_id as closer
      from sdr_sale_marks where lead_id = ${l}`
  )[0]!;
const DELE = { cents: 0, catalogo: 2000, closer: 'u-murilo' };
const DA_SONIA = { cents: 2000, catalogo: 2000, closer: 'u-sonia' };

const antes: Record<string, string> = {};

beforeAll(async () => {
  const url = await createEmptyTestDb(BANCO);
  await migrarAteAntes(url);
  await owner`
    insert into "user" (id, name, email, role, can_prospect, can_close) values
      ('u-ana', 'Ana', 'ana@npac.test', 'HEAD', true, false),
      ('u-murilo', 'Murilo', 'murilo@npac.test', 'SDR', true, true),
      ('u-sonia', 'Sônia', 'sonia@npac.test', 'CLOSER', false, true)`;
  venda = await id(
    owner`insert into pipeline_stages (key, label, position) values ('VENDA', 'Venda Fechada', 1) returning id`,
  );
  completo = await id(owner`
    insert into products (code, name, closer_id, price_cents, sdr_bonus_cents)
    values ('NACAO_COMPLETO', 'Nação Completo', 'u-sonia', 350000, 2000) returning id`);

  // Com a 0103 e sem a 0104, a troca do closer do lead não chega à marcação.
  antes.virouDele = await marcada('u-sonia');
  await trocar(antes.virouDele, 'u-murilo');
  antes.virouDaSonia = await marcada('u-murilo');
  await trocar(antes.virouDaSonia, 'u-sonia');
  antes.registrada = await marcada('u-murilo');
  await registrar(antes.registrada, 'u-sonia');
  await trocar(antes.registrada, 'u-murilo');
  antes.cancelada = await marcada('u-sonia');
  await owner`update sdr_sale_marks set canceled_at = now() where lead_id = ${antes.cancelada}`;
  await trocar(antes.cancelada, 'u-murilo');
  expect(await marcacao(antes.virouDele)).toEqual(DA_SONIA);
  expect(await marcacao(antes.virouDaSonia)).toEqual(DELE);

  await runMigrations(url);
});

afterAll(closeTestConnections);

describe('marcações que já estavam defasadas (a 0104 corrige)', () => {
  it('a registrar: passa a valer o closer do lead, nos dois sentidos', async () => {
    expect(await marcacao(antes.virouDele!)).toEqual(DELE);
    expect(await marcacao(antes.virouDaSonia!)).toEqual(DA_SONIA);
  });

  it('com a venda registrada ou cancelada, nada muda', async () => {
    expect(await marcacao(antes.registrada!)).toEqual(DA_SONIA);
    expect(await marcacao(antes.cancelada!)).toEqual(DA_SONIA);
  });
});

describe('troca do closer do lead', () => {
  it('com a venda a registrar, a renda segue o closer do lead nos dois sentidos', async () => {
    const l = await marcada('u-sonia');
    await trocar(l, 'u-murilo');
    expect(await marcacao(l)).toEqual(DELE);
    await trocar(l, 'u-sonia');
    expect(await marcacao(l)).toEqual(DA_SONIA);
  });

  it('lead que fica sem closer volta ao da reunião', async () => {
    const l = await marcada('u-sonia', 'u-murilo');
    expect(await marcacao(l)).toEqual(DA_SONIA);
    await trocar(l, null);
    expect(await marcacao(l)).toEqual(DELE);
  });

  it('com a venda registrada, vale o closer dela', async () => {
    const l = await marcada('u-sonia');
    await registrar(l, 'u-sonia');
    await trocar(l, 'u-murilo');
    expect(await marcacao(l)).toEqual(DA_SONIA);
    const dele = await marcada('u-sonia');
    await registrar(dele, 'u-murilo');
    await trocar(dele, 'u-murilo');
    await trocar(dele, 'u-sonia');
    expect(await marcacao(dele)).toEqual(DELE);
  });

  it('a marcação cancelada fica como estava', async () => {
    const l = await marcada('u-sonia');
    await owner`update sdr_sale_marks set canceled_at = now() where lead_id = ${l}`;
    await trocar(l, 'u-murilo');
    expect(await marcacao(l)).toEqual(DA_SONIA);
  });

  it('no boleto, trocar o closer não devolve a renda (NPAC-96)', async () => {
    const l = await marcada('u-murilo');
    await owner`update sdr_sale_marks set method = 'BANK_SLIP' where lead_id = ${l}`;
    await trocar(l, 'u-sonia');
    expect(await marcacao(l)).toEqual({ ...DA_SONIA, cents: 0 });
  });
});
