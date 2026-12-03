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

// NPAC-105 (Igor, 02/12/2026): o "Agendar reunião" da ficha deixava o lead na etapa em que estava. A 0112
// leva para o Agendado quem já ficou para trás com a reunião marcada.
const BANCO = 'npac_test_agendado_ficha';
const owner = ownerSql(BANCO);
const MIGRATION = 'agendado_pela_ficha';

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
const etapas: Record<string, string> = {};
const leads: Record<string, { id: string; version: number }> = {};

type Reuniao = { horas: number; outcome?: string; cancelada?: boolean };
/** Lead do Ale na etapa `etapa`, com as reuniões dadas (`horas` a partir de agora; negativo = já passou). */
async function lead(
  nome: string,
  etapa: string,
  reunioes: Reuniao[],
  extra: { faixa?: string; excluido?: boolean } = {},
) {
  const faixa = extra.faixa ?? 'R8_15K';
  const l = await id(owner`
    insert into leads (name, income_band, source, tier, stage_id, sdr_id, created_by, instagram, deleted_at)
    values (${nome}, ${faixa}, 'BIO', 'P1', ${etapas[etapa]!}, 'u-ale', 'u-ale', ${nome},
      ${extra.excluido ? new Date() : null}) returning id`);
  let n = 0;
  for (const r of reunioes) {
    n += 1;
    const at = new Date(Date.now() + r.horas * 3_600_000 + n * 60_000);
    await owner`
      insert into meetings (lead_id, closer_id, scheduled_at, origin, created_by, outcome, outcome_at, canceled_at)
      values (${l}, 'u-sonia', ${at}, 'DIRETO', 'u-ale', ${r.outcome ?? null},
        ${r.outcome ? at : null}, ${r.cancelada ? at : null})`;
  }
  const [row] = await owner<{ version: number }[]>`select version from leads where id = ${l}`;
  leads[nome] = { id: l, version: row!.version };
}
const depois = async (nome: string) => {
  const [row] = await owner<{ key: string; version: number }[]>`
    select s.key, l.version from leads l join pipeline_stages s on s.id = l.stage_id
    where l.id = ${leads[nome]!.id}`;
  return { etapa: row!.key, andou: row!.version - leads[nome]!.version };
};

beforeAll(async () => {
  const url = await createEmptyTestDb(BANCO);
  await migrarAteAntes(url);
  await owner`
    insert into "user" (id, name, email, role, can_prospect, can_close) values
      ('u-ale', 'Ale', 'ale@npac.test', 'SDR', true, false),
      ('u-sonia', 'Sônia', 'sonia@npac.test', 'CLOSER', false, true)`;
  const linhas: [string, string, boolean][] = [
    ['SONDAGEM', 'Criando Relacionamento', false],
    ['AGENDADO_DIRETO', 'Agendado Direto', false],
    ['EM_FOLLOW', 'Em Follow-up', false],
    ['AGENDADO_FOLLOW', 'Agendado do Follow', false],
    ['PERDIDO', 'Sem Perfil', false],
    ['C_LIGA0105', 'Ligações', true],
    ['C_OUTRA105', 'Outra da liderança', false],
  ];
  let posicao = 0;
  for (const [key, label, liga] of linhas) {
    posicao += 1;
    etapas[key] = await id(owner`
      insert into pipeline_stages (key, label, position, call_target, unknown_income)
      values (${key}, ${label}, ${posicao}, ${liga}, ${liga}) returning id`);
  }

  await lead('igor', 'SONDAGEM', [{ horas: 20 }]);
  await lead('follow', 'EM_FOLLOW', [{ horas: 20 }]);
  await lead('ligacoes', 'C_LIGA0105', [{ horas: 20 }]);
  // Uma reunião antiga com resultado e outra marcada: vale a marcada.
  await lead('remarcou', 'EM_FOLLOW', [{ horas: -48, outcome: 'NO_SHOW' }, { horas: 30 }]);
  // Ficam onde estão.
  await lead('sem-reuniao', 'SONDAGEM', []);
  await lead('cancelada', 'SONDAGEM', [{ horas: 20, cancelada: true }]);
  await lead('com-resultado', 'EM_FOLLOW', [{ horas: -5, outcome: 'DONE' }]);
  await lead('passou-sem-resultado', 'SONDAGEM', [{ horas: -5 }]);
  await lead('ja-agendado', 'AGENDADO_DIRETO', [{ horas: 20 }]);
  await lead('perdido', 'PERDIDO', [{ horas: 20 }]);
  await lead('outra-etapa', 'C_OUTRA105', [{ horas: 20 }]);
  await lead('excluido', 'SONDAGEM', [{ horas: 20 }], { excluido: true });
  await runMigrations(url);
});
afterAll(closeTestConnections);

describe('0112: lead com reunião marcada que ficou fora do Agendado', () => {
  it.each([
    ['igor', 'AGENDADO_DIRETO'],
    ['follow', 'AGENDADO_FOLLOW'],
    ['ligacoes', 'AGENDADO_FOLLOW'],
    ['remarcou', 'AGENDADO_FOLLOW'],
  ])('%s vai para %s', async (nome, etapa) => {
    expect(await depois(nome)).toEqual({ etapa, andou: 1 });
  });

  it.each([
    ['sem-reuniao', 'SONDAGEM'],
    ['cancelada', 'SONDAGEM'],
    ['com-resultado', 'EM_FOLLOW'],
    ['passou-sem-resultado', 'SONDAGEM'],
    ['ja-agendado', 'AGENDADO_DIRETO'],
    ['perdido', 'PERDIDO'],
    ['outra-etapa', 'C_OUTRA105'],
    ['excluido', 'SONDAGEM'],
  ])('%s fica em %s', async (nome, etapa) => {
    expect(await depois(nome)).toEqual({ etapa, andou: 0 });
  });
});
