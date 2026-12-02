import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { appDb, closeTestConnections, ownerSql, resetTestDb } from '../src/testing.js';
import { withUser } from '../src/with-user.js';

// NPAC-97, Parte 4: a meta de ganhos do mês (6A, uma da equipe). Só o Head e a Diretoria leem e gravam
// (2A); ninguém apaga. Banco próprio: as suítes de outras worktrees usam o `npac_test_db`.
const BANCO = 'npac_test_comercial_metas';
const owner = ownerSql(BANCO);
const db = appDb(BANCO);
const PESSOAS = {
  head: 'meta-head',
  diretor: 'meta-diretor',
  sdr: 'meta-sdr',
  closer: 'meta-closer',
  acomp: 'meta-acomp',
};

const como = <T extends Record<string, unknown>>(id: string, s: ReturnType<typeof sql>) =>
  withUser(db, id, async (tx) => [...(await tx.execute<T>(s))]);
/** A mensagem do Postgres vem na causa do erro do Drizzle. */
const erro = (p: Promise<unknown>) =>
  p.then(
    () => 'sem erro',
    (e: Error & { cause?: Error }) => e.cause?.message ?? e.message,
  );

beforeAll(async () => {
  await resetTestDb(BANCO);
  await owner`
    insert into "user" (id, name, email, role, can_prospect, can_close) values
      (${PESSOAS.head}, 'Head', 'head@m.test', 'HEAD', false, false),
      (${PESSOAS.diretor}, 'Diretor', 'diretor@m.test', 'DIRETOR', false, false),
      (${PESSOAS.sdr}, 'Sdr', 'sdr@m.test', 'SDR', true, false),
      (${PESSOAS.closer}, 'Closer', 'closer@m.test', 'CLOSER', false, true),
      (${PESSOAS.acomp}, 'Acomp', 'acomp@m.test', 'ACOMPANHAMENTO', false, false)`;
});
afterAll(closeTestConnections);
beforeEach(async () => {
  await owner`delete from comercial_metas`;
  await owner`insert into comercial_metas (mes, ganhos) values ('2026-11', 70)`;
});

describe('comercial_metas (RLS)', () => {
  for (const cargo of ['head', 'diretor'] as const)
    it(`${cargo} lê, cria e muda a meta`, async () => {
      const id = PESSOAS[cargo];
      expect(await como(id, sql`select mes, ganhos, version from comercial_metas`)).toEqual([
        { mes: '2026-11', ganhos: 70, version: 1 },
      ]);
      await como(
        id,
        sql`insert into comercial_metas (mes, ganhos, updated_by) values ('2026-12', 80, ${id})`,
      );
      const r = await como(
        id,
        sql`update comercial_metas set ganhos = 75, version = version + 1 where mes = '2026-11' returning ganhos, version`,
      );
      expect(r).toEqual([{ ganhos: 75, version: 2 }]);
    });

  for (const cargo of ['sdr', 'closer', 'acomp'] as const)
    it(`${cargo} não lê nem grava`, async () => {
      const id = PESSOAS[cargo];
      expect(await como(id, sql`select * from comercial_metas`)).toEqual([]);
      expect(await como(id, sql`update comercial_metas set ganhos = 1 returning mes`)).toEqual([]);
      expect(
        await erro(como(id, sql`insert into comercial_metas (mes, ganhos) values ('2026-12', 1)`)),
      ).toMatch(/row-level security/);
      expect(await owner`select mes, ganhos from comercial_metas`).toEqual([
        { mes: '2026-11', ganhos: 70 },
      ]);
    });

  it('ninguém apaga pela aplicação', async () => {
    expect(await erro(como(PESSOAS.diretor, sql`delete from comercial_metas`))).toMatch(
      /permission denied/,
    );
  });

  it('o banco recusa mês inválido e meta fora de 1 a 9999', async () => {
    for (const [mes, ganhos] of [
      ['2026-13', 10],
      ['2026-1', 10],
      ['2026-10', 0],
      ['2026-10', 10000],
    ] as const)
      await expect(
        owner`insert into comercial_metas (mes, ganhos) values (${mes}, ${ganhos})`,
      ).rejects.toThrow(/check constraint/);
  });
});
