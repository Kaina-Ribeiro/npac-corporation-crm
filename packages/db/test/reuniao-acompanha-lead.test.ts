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

// NPAC-107 (Igor, 03/12/2026, "1A, 4A"): cancelar a única reunião devolve o lead para Em follow-up e as tarefas
// abertas seguem o lead quando ele troca de SDR. A 0113 acerta quem já tinha ficado para trás.
const BANCO = 'npac_test_reuniao_lead';
const owner = ownerSql(BANCO);
const MIGRATION = 'reuniao_acompanha_lead';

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
async function lead(nome: string, etapa: string, reunioes: Reuniao[], excluido = false) {
  const l = await id(owner`
    insert into leads (name, income_band, source, tier, stage_id, sdr_id, created_by, instagram, deleted_at)
    values (${nome}, 'R8_15K', 'BIO', 'P1', ${etapas[etapa]!}, 'u-ale', 'u-ale', ${nome},
      ${excluido ? new Date() : null}) returning id`);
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
const tarefa = (titulo: string, dono: string, feita = false) =>
  owner`
    insert into lead_tasks (lead_id, title, assignee_id, created_by, completed_at)
    values (${leads['sem-reuniao']!.id}, ${titulo}, ${dono}, ${dono}, ${feita ? new Date() : null})`;

beforeAll(async () => {
  const url = await createEmptyTestDb(BANCO);
  await migrarAteAntes(url);
  await owner`
    insert into "user" (id, name, email, role, can_prospect, can_close) values
      ('u-ale', 'Ale', 'ale@npac.test', 'SDR', true, false),
      ('u-murilo', 'Murilo', 'murilo@npac.test', 'SDR', true, false),
      ('u-ana', 'Ana', 'ana@npac.test', 'HEAD', true, true),
      ('u-sonia', 'Sônia', 'sonia@npac.test', 'CLOSER', false, true)`;
  const linhas: [string, string][] = [
    ['SONDAGEM', 'Criando Relacionamento'],
    ['AGENDADO_DIRETO', 'Agendado Direto'],
    ['EM_FOLLOW', 'Em Follow-up'],
    ['AGENDADO_FOLLOW', 'Agendado do Follow'],
    ['PERDIDO', 'Sem Perfil'],
  ];
  let posicao = 0;
  for (const [key, label] of linhas) {
    posicao += 1;
    etapas[key] = await id(owner`
      insert into pipeline_stages (key, label, position) values (${key}, ${label}, ${posicao}) returning id`);
  }

  await lead('direto', 'AGENDADO_DIRETO', [{ horas: 20, cancelada: true }]);
  await lead('follow', 'AGENDADO_FOLLOW', [
    { horas: -20, cancelada: true },
    { horas: 20, cancelada: true },
  ]);
  // Ficam onde estão.
  await lead('outra-marcada', 'AGENDADO_DIRETO', [{ horas: 20, cancelada: true }, { horas: 30 }]);
  await lead('passou-sem-resultado', 'AGENDADO_DIRETO', [
    { horas: 20, cancelada: true },
    { horas: -5 },
  ]);
  await lead('realizada', 'AGENDADO_FOLLOW', [
    { horas: 20, cancelada: true },
    { horas: -5, outcome: 'DONE' },
  ]);
  await lead('remarcada', 'AGENDADO_DIRETO', [{ horas: -5, outcome: 'RESCHEDULED' }]);
  await lead('sem-reuniao', 'AGENDADO_DIRETO', []);
  await lead('outra-etapa', 'SONDAGEM', [{ horas: 20, cancelada: true }]);
  await lead('perdido', 'PERDIDO', [{ horas: 20 }]);
  await lead('excluido', 'AGENDADO_DIRETO', [{ horas: 20, cancelada: true }], true);

  await tarefa('do-sdr-antigo', 'u-murilo');
  await tarefa('feita-pelo-antigo', 'u-murilo', true);
  await tarefa('do-dono', 'u-ale');
  await tarefa('da-lideranca', 'u-ana');
  await tarefa('do-closer', 'u-sonia');
  await runMigrations(url);
});
afterAll(closeTestConnections);

describe('0113: lead no Agendado só com reunião cancelada', () => {
  it.each(['direto', 'follow'])('%s volta para Em follow-up', async (nome) => {
    expect(await depois(nome)).toEqual({ etapa: 'EM_FOLLOW', andou: 1 });
  });

  it.each([
    ['outra-marcada', 'AGENDADO_DIRETO'],
    ['passou-sem-resultado', 'AGENDADO_DIRETO'],
    ['realizada', 'AGENDADO_FOLLOW'],
    ['remarcada', 'AGENDADO_DIRETO'],
    ['sem-reuniao', 'AGENDADO_DIRETO'],
    ['outra-etapa', 'SONDAGEM'],
    ['perdido', 'PERDIDO'],
    ['excluido', 'AGENDADO_DIRETO'],
  ])('%s fica em %s', async (nome, etapa) => {
    expect(await depois(nome)).toEqual({ etapa, andou: 0 });
  });
});

describe('0113: tarefa aberta que ficou com o SDR antigo', () => {
  it.each([
    ['do-sdr-antigo', 'u-ale', 2],
    ['feita-pelo-antigo', 'u-murilo', 1],
    ['do-dono', 'u-ale', 1],
    ['da-lideranca', 'u-ana', 1],
    ['do-closer', 'u-sonia', 1],
  ])('%s fica com %s', async (titulo, dono, versao) => {
    const [t] = await owner<{ assignee_id: string; version: number }[]>`
      select assignee_id, version from lead_tasks where title = ${titulo}`;
    expect(t).toEqual({ assignee_id: dono, version: versao });
  });
});
