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

// NPAC-96 (Igor, 01/12/2026, "1C, 2A, 3A, 4A"): venda no boleto não dá a renda extra do SDR. O SDR
// escolhe a forma ao marcar; registrada a venda, vale a do closer. Parcial ganha normal. As vendas no
// boleto que já tinham somado perdem a renda (a 0101 corrige).
const BANCO = 'npac_test_boleto_sem_renda';
const owner = ownerSql(BANCO);
const MIGRATION = 'boleto_sem_renda_extra';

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

/** Lead do Ale em Venda, com uma reunião realizada da Sônia. */
async function lead() {
  n += 1;
  const l = await id(owner`
    insert into leads (name, income_band, source, tier, stage_id, sdr_id, closer_id, created_by, instagram)
    values (${`lead${n}`}, 'R8_15K', 'BIO', 'P1', ${venda}, 'u-ale', 'u-sonia', 'u-ale', ${`lead${n}`})
    returning id`);
  await owner`
    insert into meetings (lead_id, closer_id, scheduled_at, origin, created_by, outcome, outcome_at)
    values (${l}, 'u-sonia', '2026-11-20T14:00:00Z', 'DIRETO', 'u-ale', 'DONE', '2026-11-20T14:00:00Z')`;
  return l;
}

/** Venda registrada pela Ana com a forma de pagamento `method`. */
async function registrar(l: string, method: string, { estornada = false } = {}) {
  return id(owner`
    insert into deals (lead_id, product_id, product_name, catalog_price_cents, closer_id, sdr_id,
      total_cents, method, request_key, request_hash, created_by, previous_stage_id, reversed_at, reversed_by)
    values (${l}, ${completo}, 'Nação Completo', 350000, 'u-sonia', 'u-ale', 350000, ${method},
      gen_random_uuid(), 'h', 'u-ana', ${follow}, ${estornada ? new Date() : null},
      ${estornada ? 'u-ana' : null}) returning id`);
}

/** Marcação do SDR com o valor do catálogo (2000); `method` só depois da 0101. */
async function marcar(l: string, method?: string) {
  if (method === undefined)
    return id(owner`
      insert into sdr_sale_marks (lead_id, sdr_id, product_id, bonus_cents, marked_by)
      values (${l}, 'u-ale', ${completo}, 2000, 'u-ale') returning id`);
  return id(owner`
    insert into sdr_sale_marks (lead_id, sdr_id, product_id, bonus_cents, catalog_bonus_cents, method, marked_by)
    values (${l}, 'u-ale', ${completo}, 2000, 2000, ${method}, 'u-ale') returning id`);
}

const marcacao = async (l: string) =>
  (
    await owner<
      { cents: number; catalogo: number; forma: string | null }[]
    >`select bonus_cents as cents, catalog_bonus_cents as catalogo, method as forma
      from sdr_sale_marks where lead_id = ${l} order by marked_at desc limit 1`
  )[0]!;

const antes: Record<string, string> = {};

beforeAll(async () => {
  const url = await createEmptyTestDb(BANCO);
  await migrarAteAntes(url);
  await owner`
    insert into "user" (id, name, email, role, can_prospect, can_close) values
      ('u-ana', 'Ana', 'ana@npac.test', 'HEAD', true, false),
      ('u-ale', 'Ale', 'ale@npac.test', 'SDR', true, false),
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

  // Antes da 0101: a venda de Nação no boleto (o caso do Igor), uma no Pix, uma Parcial, uma ainda a
  // registrar e uma no boleto com a marcação já cancelada.
  for (const nome of ['boleto', 'pix', 'parcial', 'a-registrar', 'cancelada']) {
    antes[nome] = await lead();
    await marcar(antes[nome]);
  }
  await registrar(antes.boleto!, 'BANK_SLIP');
  await registrar(antes.pix!, 'PIX');
  await registrar(antes.parcial!, 'PARTIAL');
  await owner`update sdr_sale_marks set canceled_at = now() where lead_id = ${antes.cancelada!}`;
  await registrar(antes.cancelada!, 'BANK_SLIP');

  await runMigrations(url);
});

afterAll(closeTestConnections);

describe('vendas de antes da 0101 (4A)', () => {
  it('a venda registrada no boleto perde a renda extra; o valor do catálogo fica guardado', async () => {
    expect(await marcacao(antes.boleto!)).toEqual({ cents: 0, catalogo: 2000, forma: 'BANK_SLIP' });
  });

  it('Pix e Parcial seguem com a renda e ganham a forma do registro', async () => {
    expect(await marcacao(antes.pix!)).toEqual({ cents: 2000, catalogo: 2000, forma: 'PIX' });
    expect(await marcacao(antes.parcial!)).toEqual({
      cents: 2000,
      catalogo: 2000,
      forma: 'PARTIAL',
    });
  });

  it('a venda ainda a registrar fica sem forma, com a renda, até o closer registrar', async () => {
    expect(await marcacao(antes['a-registrar']!)).toEqual({
      cents: 2000,
      catalogo: 2000,
      forma: null,
    });
    await registrar(antes['a-registrar']!, 'BANK_SLIP');
    expect(await marcacao(antes['a-registrar']!)).toMatchObject({ cents: 0, forma: 'BANK_SLIP' });
  });

  it('a marcação cancelada não muda', async () => {
    expect(await marcacao(antes.cancelada!)).toEqual({ cents: 2000, catalogo: 2000, forma: null });
  });
});

describe('marcações novas (1C, 2A)', () => {
  it('o SDR marca no boleto: R$ 0 de renda extra; no Pix, no Cartão ou Parcial, o valor do catálogo', async () => {
    for (const [forma, cents] of [
      ['BANK_SLIP', 0],
      ['PIX', 2000],
      ['CARD', 2000],
      ['PARTIAL', 2000],
    ] as const) {
      const l = await lead();
      await marcar(l, forma);
      expect(await marcacao(l), forma).toEqual({ cents, catalogo: 2000, forma });
    }
  });

  it('registrada a venda, vale a forma do closer: boleto zera e Parcial devolve a renda', async () => {
    const pix = await lead();
    await marcar(pix, 'PIX');
    await registrar(pix, 'BANK_SLIP');
    expect(await marcacao(pix)).toEqual({ cents: 0, catalogo: 2000, forma: 'BANK_SLIP' });

    const boleto = await lead();
    await marcar(boleto, 'BANK_SLIP');
    await registrar(boleto, 'PARTIAL');
    expect(await marcacao(boleto)).toEqual({ cents: 2000, catalogo: 2000, forma: 'PARTIAL' });
  });

  it('marcação de uma venda já registrada (Agendou Pagamento, SDR e Closer) leva a forma do registro', async () => {
    const l = await lead();
    await registrar(l, 'BANK_SLIP');
    await marcar(l, 'PIX');
    expect(await marcacao(l)).toEqual({ cents: 0, catalogo: 2000, forma: 'BANK_SLIP' });

    const sem = await lead();
    await registrar(sem, 'CARD');
    await marcar(sem);
    expect(await marcacao(sem)).toEqual({ cents: 2000, catalogo: 2000, forma: 'CARD' });
  });

  it('venda estornada não manda na forma', async () => {
    const l = await lead();
    await marcar(l, 'PIX');
    await registrar(l, 'BANK_SLIP', { estornada: true });
    expect(await marcacao(l)).toEqual({ cents: 2000, catalogo: 2000, forma: 'PIX' });
  });

  it('forma fora da lista é recusada', async () => {
    const l = await lead();
    await expect(marcar(l, 'CHEQUE')).rejects.toThrow(/sdr_sale_mark_method/);
  });
});
