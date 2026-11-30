import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { closeTestConnections, ownerSql } from '../src/testing.js';

// Pedido do cliente (Igor, 05/11/2026): o perfil é sempre o da faixa de renda, sem troca à mão.
const owner = ownerSql('npac_test_db');
let stage: string;

beforeEach(async () => {
  await owner`truncate chat_reads, chat_messages, chat_members, lgpd_requests, lead_notes, lead_tasks, lead_timeline, payments, deals, meetings, form_responses, sdr_sale_marks, leads, pipeline_stages, "user" restart identity cascade`;
  await owner`insert into "user" (id, name, email, role, can_prospect) values ('u-ale', 'Ale', 'ale@npac.test', 'SDR', true)`;
  [{ id: stage }] = (await owner<{ id: string }[]>`
    insert into pipeline_stages (key, label, position) values ('SONDAGEM', 'Sondagem', 1) returning id`) as unknown as [
    { id: string },
  ];
});

afterAll(closeTestConnections);

async function insert(band: string, tier: string) {
  const [row] = await owner<{ id: string; tier: string }[]>`
    insert into leads (name, income_band, source, tier, stage_id, sdr_id, created_by, instagram)
    values ('Maria', ${band}, 'BIO', ${tier}, ${stage}, 'u-ale', 'u-ale', ${`maria.${band}`})
    returning id, tier`;
  return row!;
}

const tierOf = async (id: string) =>
  (await owner<{ tier: string }[]>`select tier from leads where id = ${id}`)[0]!.tier;

/** Etapa nova do teste; devolve o id. */
const newStage = async (key: string, label: string, position: number) =>
  (
    await owner<{ id: string }[]>`
      insert into pipeline_stages (key, label, position) values (${key}, ${label}, ${position}) returning id`
  )[0]!.id;

describe('perfil pela faixa de renda', () => {
  it('cadastro grava o perfil da faixa, seja qual for o enviado', async () => {
    expect((await insert('R5_8K', 'P0')).tier).toBe('P2');
    expect((await insert('R8_15K', 'P0')).tier).toBe('P1');
    expect((await insert('R15_50K', 'P2')).tier).toBe('P0');
    expect((await insert('R50K_PLUS', 'P2')).tier).toBe('P0');
    expect((await insert('DESCOBRINDO', 'P0')).tier).toBe('DESCOBRINDO');
  });

  it('descobrir a renda troca o perfil "Descobrindo renda"', async () => {
    const { id } = await insert('DESCOBRINDO', 'P2');
    await owner`update leads set income_band = 'R15_50K' where id = ${id}`;
    expect(await tierOf(id)).toBe('P0');
    await owner`update leads set income_band = 'DESCOBRINDO' where id = ${id}`;
    expect(await tierOf(id)).toBe('DESCOBRINDO');
  });

  it('trocar a faixa troca o perfil; trocar só o perfil não pega', async () => {
    const { id } = await insert('R5_8K', 'P2');
    await owner`update leads set income_band = 'R8_15K' where id = ${id}`;
    expect(await tierOf(id)).toBe('P1');
    await owner`update leads set tier = 'P0' where id = ${id}`;
    expect(await tierOf(id)).toBe('P1');
  });
});

// Igor, 10/11/2026: "Descobrindo renda fica no status de criando relacionamento apenas" e só vai
// para a reunião quando a renda é descoberta. O banco recusa qualquer caminho que fuja disso.
describe('Descobrindo renda só em Criando Relacionamento', () => {
  let follow: string;
  beforeEach(async () => {
    [{ id: follow }] = (await owner<{ id: string }[]>`
      insert into pipeline_stages (key, label, position) values ('EM_FOLLOW', 'Em Follow-up', 2) returning id`) as unknown as [
      { id: string },
    ];
  });
  const rule = /Criando Relacionamento/;

  it('cadastro fora das etapas sem renda é recusado', async () => {
    const agendado = await newStage('AGENDADO_DIRETO', 'Agendado', 5);
    await expect(owner`
      insert into leads (name, income_band, source, tier, stage_id, sdr_id, created_by, instagram)
      values ('Maria', 'DESCOBRINDO', 'BIO', 'P2', ${agendado}, 'u-ale', 'u-ale', 'maria.x')`).rejects.toThrow(
      rule,
    );
  });

  it('mover para uma etapa fora delas é recusado; trocar a faixa junto passa', async () => {
    const noShow = await newStage('NO_SHOW', 'No-Show', 6);
    const { id } = await insert('DESCOBRINDO', 'P2');
    await expect(owner`update leads set stage_id = ${noShow} where id = ${id}`).rejects.toThrow(
      rule,
    );
    await owner`update leads set stage_id = ${noShow}, income_band = 'R8_15K' where id = ${id}`;
    await expect(
      owner`update leads set income_band = 'DESCOBRINDO' where id = ${id}`,
    ).rejects.toThrow(rule);
  });

  // NPAC-86 (Gabriel, 30/11/2026): sem a renda, o lead também vai para Em follow-up e Sem Perfil.
  it('Em follow-up e Sem Perfil aceitam o lead sem renda; as outras etapas não', async () => {
    const perdido = await newStage('PERDIDO', 'Sem Perfil', 3);
    const noShow = await newStage('NO_SHOW', 'No-Show', 4);
    const { id } = await insert('DESCOBRINDO', 'P2');
    await owner`update leads set stage_id = ${follow} where id = ${id}`;
    await owner`update leads set stage_id = ${perdido} where id = ${id}`;
    await expect(owner`update leads set stage_id = ${noShow} where id = ${id}`).rejects.toThrow(
      rule,
    );
    await owner`update leads set stage_id = ${stage} where id = ${id}`;
    // Lead já em Em follow-up com renda volta para Descobrindo renda sem trocar a etapa.
    await owner`update leads set stage_id = ${follow}, income_band = 'R8_15K' where id = ${id}`;
    await owner`update leads set income_band = 'DESCOBRINDO' where id = ${id}`;
    expect(await tierOf(id)).toBe('DESCOBRINDO');
  });

  // NPAC-87 (Igor, 30/11/2026, "12A"): a etapa da liderança marcada "Aceita lead sem renda" também aceita.
  it('etapa da liderança com "Aceita lead sem renda" aceita; sem a marca, recusa', async () => {
    const ligacoes = await newStage('C_AAAA0001', 'Ligações', 7);
    const outra = await newStage('C_AAAA0002', 'Reativação', 8);
    const { id } = await insert('DESCOBRINDO', 'P2');
    await expect(owner`update leads set stage_id = ${ligacoes} where id = ${id}`).rejects.toThrow(
      rule,
    );
    await owner`update pipeline_stages set unknown_income = true where id = ${ligacoes}`;
    await owner`update leads set stage_id = ${ligacoes} where id = ${id}`;
    await expect(owner`update leads set stage_id = ${outra} where id = ${id}`).rejects.toThrow(
      rule,
    );
  });

  it('as opções são só de etapa da liderança e só uma leva o "Ligar para a pessoa"', async () => {
    await expect(
      owner`update pipeline_stages set unknown_income = true where key = 'SONDAGEM'`,
    ).rejects.toThrow(/pipeline_stages_opcoes_lideranca/);
    await expect(
      owner`update pipeline_stages set call_target = true where key = 'EM_FOLLOW'`,
    ).rejects.toThrow(/pipeline_stages_opcoes_lideranca/);
    const a = await newStage('C_AAAA0003', 'Ligações', 9);
    const b = await newStage('C_AAAA0004', 'Ligações 2', 10);
    await owner`update pipeline_stages set call_target = true where id = ${a}`;
    await expect(
      owner`update pipeline_stages set call_target = true where id = ${b}`,
    ).rejects.toThrow(/pipeline_stages_call_target/);
  });

  it('reunião para lead em Descobrindo renda é recusada', async () => {
    const { id } = await insert('DESCOBRINDO', 'P2');
    await expect(owner`
      insert into meetings (lead_id, closer_id, scheduled_at, origin, created_by)
      values (${id}, 'u-ale', now() + interval '1 day', 'DIRETO', 'u-ale')`).rejects.toThrow(
      /renda/,
    );
  });
});
