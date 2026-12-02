import { randomUUID } from 'node:crypto';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { withUser, type Db } from '@npac/db';
import { somarMes } from '@npac/shared/dashboard-mes';
import {
  brl,
  custoPorVenda,
  participacao,
  somarSdrs,
  type Contagem,
  type PainelDTO,
} from '@npac/shared/painel';
import { brasiliaDay } from '@npac/shared/screen-prefs';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { DB } from '../src/common/db/db.module.js';
import { painelDados } from '../src/finance/painel.js';
import { api, closeTestApp, createTestApp, owner, resetAuthState } from './helpers.js';

// NPAC-97 (01/12/2026): o painel comercial faz as contas da planilha "CONTROLE COMERCIAL" sobre as
// reuniões do CRM. Uma linha por reunião não cancelada, pela data da reunião, no mês inteiro de
// Brasília. Feita = a primeira realizada do lead (NPAC-83), dividida pela etapa atual do lead:
// Ganho (Venda), Agendou (Agendou Pagamento) ou Perda (o resto).
let app: NestFastifyApplication, h: ReturnType<typeof api>, db: Db;
let ale: string, head: string, diretor: string, sonia: string;
let idSonia: string, idHead: string, idAle: string, idIgor: string, idMurilo: string;

const atual = brasiliaDay().slice(0, 7);
/** Mês já fechado, para o cenário não depender do dia em que o teste roda. */
const MES = somarMes(atual, -2);
const ANTERIOR = somarMes(MES, -1);
const SEGUINTE = somarMes(MES, 1);
/** Dia 20 do mês analisado: o "agora" da conta direta (o que é futuro e o que já passou). */
const AGORA = new Date(`${MES}-20T12:00:00-03:00`);
const diasNoMes = (mes: string) =>
  new Date(Date.UTC(Number(mes.slice(0, 4)), Number(mes.slice(5, 7)), 0)).getUTCDate();
const em = (mes: string, dia: number, hora = '10:00') =>
  `${mes}-${String(dia).padStart(2, '0')}T${hora}:00-03:00`;

const ZERO: Contagem = {
  marcadas: 0,
  feitas: 0,
  ganhos: 0,
  perdas: 0,
  agendou: 0,
  reagendou: 0,
  noShow: 0,
};
const CAMPOS = Object.keys(ZERO) as (keyof Contagem)[];
/** Só as contagens de uma linha (sem o id, o nome ou a origem). */
const so = (l: Contagem) => Object.fromEntries(CAMPOS.map((k) => [k, l[k]]));
const somar = (linhas: Contagem[]) =>
  linhas.reduce<Contagem>(
    (a, l) => {
      for (const k of CAMPOS) a[k] += l[k];
      return a;
    },
    { ...ZERO },
  );

let n = 0;
async function lead(source = 'BIO', incomeBand = 'R8_15K', etapa?: string) {
  n += 1;
  const r = await h.post(
    '/api/leads',
    { name: `Painel ${n}`, instagram: `@painel.${n}`, incomeBand, source },
    ale,
  );
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  const id = (r.body as { id: string }).id;
  if (etapa)
    await owner`update leads set stage_id = (select id from pipeline_stages where key = ${etapa}) where id = ${id}`;
  return id;
}
type Extra = { outcome?: 'DONE' | 'NO_SHOW' | 'RESCHEDULED'; cancelada?: boolean };
async function reuniao(leadId: string, closerId: string, quando: string, extra: Extra = {}) {
  const outcome = extra.outcome ?? null;
  await owner`insert into meetings (lead_id, closer_id, scheduled_at, origin, outcome, outcome_at, created_by, canceled_at)
    values (${leadId}, ${closerId}, ${quando}, 'DIRETO', ${outcome}::meeting_outcome, ${outcome ? quando : null},
      ${closerId}, ${extra.cancelada ? quando : null})`;
}
const direto = (mes: string, agora = AGORA) =>
  withUser(db, idHead, (tx) => painelDados(tx, mes, agora));
async function painel(cookie: string, body: Record<string, unknown> = { month: MES }) {
  const r = await h.post('/api/reports/painel', body, cookie);
  return { status: r.status, body: r.body as PainelDTO };
}

/** O cenário do plano: leads A a I no mês analisado e um ganho no mês anterior. */
async function cenario() {
  // A: duas realizadas, lead em Venda → 2 marcadas, 1 feita, 1 ganho, 1 repetida.
  const a = await lead('BIO', 'R15_50K', 'VENDA');
  await reuniao(a, idSonia, em(MES, 5), { outcome: 'DONE' });
  await reuniao(a, idSonia, em(MES, 12), { outcome: 'DONE' });
  // B: realizada, lead em Agendou Pagamento → agendou.
  const b = await lead('BIO', 'R8_15K', 'AGENDOU_PAGAMENTO');
  await reuniao(b, idSonia, em(MES, 6), { outcome: 'DONE' });
  // C: realizada, lead em Em follow-up → perda.
  const c = await lead('NACAO', 'R8_15K', 'EM_FOLLOW');
  await reuniao(c, idHead, em(MES, 7), { outcome: 'DONE' });
  // D: no-show · E: remarcada · F: passada sem resultado · G: ainda vai acontecer.
  await reuniao(await lead('NACAO'), idSonia, em(MES, 8), { outcome: 'NO_SHOW' });
  await reuniao(await lead('EVENTO'), idHead, em(MES, 9), { outcome: 'RESCHEDULED' });
  await reuniao(await lead('EVENTO'), idSonia, em(MES, 10));
  await reuniao(await lead('BIO'), idSonia, em(MES, 25));
  // H: cancelada, não entra · I: lead apagado, não entra.
  await reuniao(await lead('BIO'), idSonia, em(MES, 11), { outcome: 'DONE', cancelada: true });
  const i = await lead('BIO', 'R8_15K', 'VENDA');
  await reuniao(i, idSonia, em(MES, 11), { outcome: 'DONE' });
  await owner`update leads set deleted_at = now() where id = ${i}`;
  // Mês anterior: uma realizada de lead em Venda.
  const j = await lead('CLUBE', 'R5_8K', 'VENDA');
  await reuniao(j, idHead, em(ANTERIOR, 15), { outcome: 'DONE' });
}

beforeAll(async () => {
  app = await createTestApp();
  h = api(app);
  db = app.get(DB);
});
afterAll(async () => closeTestApp(app));
beforeEach(async () => {
  await resetAuthState();
  await owner`truncate lgpd_requests, chat_reads, chat_messages, chat_members, payments, deals, lead_notes, lead_tasks, notifications, lead_timeline, meeting_reminders_sent, meeting_confirmations, meetings, form_responses, sdr_sale_marks, leads`;
  ale = await h.signIn('ale@npac.com.br');
  head = await h.signIn('ronaldo@npac.com.br');
  diretor = await h.signIn('diretor@npac.com.br');
  sonia = await h.signIn('sonia@npac.com.br');
  const ids = await owner<{ username: string; id: string }[]>`
    select username, id from "user" where username in ('sonia', 'ronaldo', 'ale', 'igor', 'murilo')`;
  const id = (u: string) => ids.find((x) => x.username === u)!.id;
  idSonia = id('sonia');
  idHead = id('ronaldo');
  idAle = id('ale');
  idIgor = id('igor');
  idMurilo = id('murilo');
});

describe('contas do mês (uma linha por reunião)', () => {
  beforeEach(cenario);

  it('resumo: marcadas, feitas, ganhos, perdas, agendou, reagendou e no show', async () => {
    const p = await direto(MES);
    expect(p.mes).toBe(MES);
    expect(p.mesAnterior).toBe(ANTERIOR);
    expect(p.resumo.atual).toEqual({
      marcadas: 8,
      feitas: 3,
      ganhos: 1,
      perdas: 1,
      agendou: 1,
      reagendou: 1,
      noShow: 1,
    });
    // Sempre: feitas = ganhos + perdas + agendou.
    const r = p.resumo.atual;
    expect(r.ganhos + r.perdas + r.agendou).toBe(r.feitas);
  });

  it('mês anterior inteiro, para comparar', async () => {
    const p = await direto(MES);
    expect(p.resumo.anterior).toEqual({ ...ZERO, marcadas: 1, feitas: 1, ganhos: 1 });
  });

  it('conferência: passada sem resultado e realizada repetida do mesmo lead', async () => {
    expect((await direto(MES)).conferencia).toEqual({ semResultado: 1, repetidas: 1 });
  });

  it('por closer: as linhas somam o resumo', async () => {
    const p = await direto(MES);
    const linha = (id: string) => so(p.porCloser.find((l) => l.id === id)!);
    expect(p.porCloser.map((l) => l.id)).toEqual([idSonia, idHead]);
    expect(p.porCloser.every((l) => l.name.length > 0)).toBe(true);
    expect(linha(idSonia)).toEqual({
      ...ZERO,
      marcadas: 6,
      feitas: 2,
      ganhos: 1,
      agendou: 1,
      noShow: 1,
    });
    expect(linha(idHead)).toEqual({ ...ZERO, marcadas: 2, feitas: 1, perdas: 1, reagendou: 1 });
    expect(somar(p.porCloser)).toEqual(p.resumo.atual);
  });

  it('por origem: as linhas somam o resumo', async () => {
    const p = await direto(MES);
    const linha = (origem: string) => so(p.porOrigem.find((l) => l.origem === origem)!);
    // A mais marcada primeiro; no empate, a ordem da lista de origens do cadastro.
    expect(p.porOrigem.map((l) => l.origem)).toEqual(['BIO', 'NACAO', 'EVENTO']);
    expect(linha('BIO')).toEqual({ ...ZERO, marcadas: 4, feitas: 2, ganhos: 1, agendou: 1 });
    expect(linha('NACAO')).toEqual({ ...ZERO, marcadas: 2, feitas: 1, perdas: 1, noShow: 1 });
    expect(linha('EVENTO')).toEqual({ ...ZERO, marcadas: 2, reagendou: 1 });
    expect(somar(p.porOrigem)).toEqual(p.resumo.atual);
  });

  it('por perfil: as quatro linhas, na ordem, pelo perfil atual do lead', async () => {
    const p = await direto(MES);
    expect(p.porPerfil).toEqual([
      { perfil: 'P0', feitas: 1, ganhos: 1 },
      { perfil: 'P1', feitas: 2, ganhos: 0 },
      { perfil: 'P2', feitas: 0, ganhos: 0 },
      { perfil: 'DESCOBRINDO', feitas: 0, ganhos: 0 },
    ]);
  });

  it('a rota devolve as mesmas contas; pelo relógio de hoje a "futura" já é sem resultado', async () => {
    const r = await painel(head);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const p = await direto(MES);
    expect(r.body.resumo).toEqual(p.resumo);
    expect(r.body.porCloser).toEqual(p.porCloser);
    expect(r.body.porOrigem).toEqual(p.porOrigem);
    expect(r.body.porPerfil).toEqual(p.porPerfil);
    expect(r.body.conferencia).toEqual({ semResultado: 2, repetidas: 1 });
  });

  it('só contagens e nomes da equipe: nenhum nome de lead nem contato na resposta', async () => {
    const texto = JSON.stringify((await painel(diretor)).body);
    expect(texto).not.toContain('Painel ');
    expect(texto).not.toContain('@painel');
  });

  it('grava a auditoria sem dados', async () => {
    await painel(head);
    const linhas = await owner<{ data: unknown }[]>`
      select data from audit_log where action = 'report.painel'`;
    expect(linhas).toHaveLength(1);
    expect(linhas[0]!.data ?? {}).toEqual({});
  });
});

describe('casos de borda', () => {
  it('reunião às 23:30 do último dia do mês (Brasília) fica no mês', async () => {
    const ultimo = diasNoMes(MES);
    await reuniao(await lead(), idSonia, em(MES, ultimo, '23:30'), { outcome: 'NO_SHOW' });
    await reuniao(await lead(), idSonia, em(MES, 1, '00:30'), { outcome: 'NO_SHOW' });
    await reuniao(await lead(), idSonia, em(SEGUINTE, 1, '00:30'), { outcome: 'NO_SHOW' });
    await reuniao(await lead(), idSonia, em(ANTERIOR, diasNoMes(ANTERIOR), '23:30'), {
      outcome: 'NO_SHOW',
    });
    const p = await direto(MES, new Date());
    expect(p.resumo.atual).toEqual({ ...ZERO, marcadas: 2, noShow: 2 });
    expect(p.resumo.anterior).toEqual({ ...ZERO, marcadas: 1, noShow: 1 });
  });

  it('primeira realizada num mês e a segunda no seguinte: o segundo mês não ganha feita', async () => {
    const id = await lead('BIO', 'R8_15K', 'VENDA');
    await reuniao(id, idSonia, em(ANTERIOR, 20), { outcome: 'DONE' });
    await reuniao(id, idSonia, em(MES, 3), { outcome: 'DONE' });
    const p = await direto(MES);
    expect(p.resumo.atual).toEqual({ ...ZERO, marcadas: 1 });
    expect(p.conferencia).toEqual({ semResultado: 0, repetidas: 1 });
    // O ganho conta no mês da primeira realizada.
    expect(p.resumo.anterior).toEqual({ ...ZERO, marcadas: 1, feitas: 1, ganhos: 1 });
  });

  it('realizada cancelada não é a primeira: a seguinte vira a feita', async () => {
    const id = await lead('BIO', 'R8_15K', 'VENDA');
    await reuniao(id, idSonia, em(MES, 2), { outcome: 'DONE', cancelada: true });
    await reuniao(id, idSonia, em(MES, 4), { outcome: 'DONE' });
    const p = await direto(MES);
    expect(p.resumo.atual).toEqual({ ...ZERO, marcadas: 1, feitas: 1, ganhos: 1 });
    expect(p.conferencia.repetidas).toBe(0);
  });

  it('venda estornada: o ganho vira perda', async () => {
    const id = await lead();
    await reuniao(id, idSonia, em(MES, 14), { outcome: 'DONE' });
    const [p] = await owner<{ id: string; closer_id: string }[]>`
      select id, closer_id from products where code = 'NACAO_PROMO'`;
    const deal = await h.post(
      '/api/finance/deals',
      {
        leadId: id,
        productId: p!.id,
        closerId: p!.closer_id,
        version: 1,
        totalCents: 100000,
        method: 'PIX',
        requestKey: randomUUID(),
      },
      head,
    );
    expect(deal.status, JSON.stringify(deal.body)).toBe(201);
    expect((await direto(MES)).resumo.atual).toEqual({
      ...ZERO,
      marcadas: 1,
      feitas: 1,
      ganhos: 1,
    });
    const estorno = await h.post(
      `/api/finance/deals/${deal.body.id}/reverse`,
      { version: 1 },
      head,
    );
    expect(estorno.status, JSON.stringify(estorno.body)).toBe(200);
    expect((await direto(MES)).resumo.atual).toEqual({
      ...ZERO,
      marcadas: 1,
      feitas: 1,
      perdas: 1,
    });
  });

  it('mês sem reunião: tudo zero, tabelas vazias e as quatro linhas de perfil', async () => {
    const r = await painel(head);
    expect(r.status).toBe(200);
    expect(r.body.resumo).toEqual({ atual: ZERO, anterior: ZERO });
    expect(r.body.porCloser).toEqual([]);
    expect(r.body.porOrigem).toEqual([]);
    expect(r.body.porSdr).toEqual([]);
    expect(r.body.porPerfil.map((l) => l.perfil)).toEqual(['P0', 'P1', 'P2', 'DESCOBRINDO']);
    expect(r.body.conferencia).toEqual({ semResultado: 0, repetidas: 0 });
  });
});

// Parte 3 (Igor 02/12/2026, "1B, 2A"; 7B): Por SDR, pelo dono do lead (`leads.sdr_id`). O "A pagar" é o
// valor das reuniões do Dashboard e do Excel do SDR (a mesma conta de `reports.service.ts`); a renda extra
// é a das vendas marcadas no mês, sem o boleto (NPAC-96).
describe('Por SDR', () => {
  /** Lead do SDR (o cadastro é da Ale; os outros SDRs ganham o lead pelo dono). */
  async function doSdr(sdrId: string, incomeBand: string, etapa: string) {
    const id = await lead('BIO', incomeBand, etapa);
    if (sdrId !== idAle) await owner`update leads set sdr_id = ${sdrId} where id = ${id}`;
    return id;
  }
  async function renda(
    leadId: string,
    sdrId: string,
    quando: string,
    method: string,
    cents: number,
  ) {
    await owner`insert into sdr_sale_marks (lead_id, sdr_id, product_id, bonus_cents, catalog_bonus_cents, method, marked_by, marked_at)
      values (${leadId}, ${sdrId}, (select id from products order by code limit 1), 0, ${cents}, ${method}, ${sdrId}, ${quando})`;
  }

  beforeEach(async () => {
    // Ale: feita P0 em Venda (ganho), feita P1 em follow-up (perda), no-show P2 e uma repetida.
    const a1 = await doSdr(idAle, 'R15_50K', 'VENDA');
    await reuniao(a1, idSonia, em(MES, 3), { outcome: 'DONE' });
    await reuniao(a1, idSonia, em(MES, 9), { outcome: 'DONE' });
    await reuniao(await doSdr(idAle, 'R8_15K', 'EM_FOLLOW'), idSonia, em(MES, 4), {
      outcome: 'DONE',
    });
    await reuniao(await doSdr(idAle, 'R5_8K', 'EM_FOLLOW'), idSonia, em(MES, 5), {
      outcome: 'NO_SHOW',
    });
    // Renda extra da Ale no mês: R$ 20 no Pix e uma no boleto, que não paga (NPAC-96).
    await renda(a1, idAle, em(MES, 3, '11:00'), 'PIX', 2000);
    await renda(await doSdr(idAle, 'R8_15K', 'VENDA'), idAle, em(MES, 6), 'BANK_SLIP', 9000);
    // Mês anterior da Ale: uma feita P1 em Venda.
    await reuniao(await doSdr(idAle, 'R8_15K', 'VENDA'), idHead, em(ANTERIOR, 10), {
      outcome: 'DONE',
    });
    // Igor: três ganhos (P1, P1, P0).
    for (const faixa of ['R8_15K', 'R8_15K', 'R15_50K'])
      await reuniao(await doSdr(idIgor, faixa, 'VENDA'), idHead, em(MES, 8), { outcome: 'DONE' });
    // Murilo: só uma perda (P2) e nenhum ganho.
    await reuniao(await doSdr(idMurilo, 'R5_8K', 'EM_FOLLOW'), idHead, em(MES, 11), {
      outcome: 'DONE',
    });
  });

  const linha = (p: PainelDTO, id: string) => p.porSdr.find((l) => l.id === id)!;

  it('uma linha por SDR, com as feitas por perfil, o a pagar e a renda extra', async () => {
    const p = await direto(MES);
    expect(p.porSdr.map((l) => l.id).sort()).toEqual([idAle, idIgor, idMurilo].sort());
    expect(p.porSdr.every((l) => l.name.length > 0)).toBe(true);
    expect(linha(p, idAle).atual).toEqual({
      ...ZERO,
      marcadas: 4,
      feitas: 2,
      ganhos: 1,
      perdas: 1,
      noShow: 1,
      p0: 1,
      p1: 1,
      p2: 0,
      aPagarCents: 900 + 700,
      rendaExtraCents: 2000,
    });
    expect(linha(p, idAle).anterior).toMatchObject({
      feitas: 1,
      ganhos: 1,
      p1: 1,
      aPagarCents: 700,
    });
    expect(linha(p, idIgor).atual).toMatchObject({
      feitas: 3,
      ganhos: 3,
      p0: 1,
      p1: 2,
      aPagarCents: 2300,
    });
    // As linhas somam o resumo (todo lead tem um SDR dono).
    const { aPagarCents, rendaExtraCents, p0, p1, p2, ...contas } = somarSdrs(
      p.porSdr.map((l) => l.atual),
    );
    expect({ aPagarCents, rendaExtraCents, p0, p1, p2 }).toEqual({
      aPagarCents: 1600 + 2300 + 500,
      rendaExtraCents: 2000,
      p0: 2,
      p1: 3,
      p2: 1,
    });
    expect(contas).toEqual(p.resumo.atual);
  });

  it('o a pagar de cada SDR é o valor das reuniões de /reports/search do mesmo mês', async () => {
    const p = await direto(MES);
    for (const sdrId of [idAle, idIgor, idMurilo]) {
      const r = await h.post('/api/reports/search', { period: 'MONTH', month: MES, sdrId }, head);
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      const busca = r.body as { metrics: { meetingValueCents: number } };
      expect(linha(p, sdrId).atual.aPagarCents).toBe(busca.metrics.meetingValueCents);
    }
    const ant = await h.post(
      '/api/reports/search',
      { period: 'MONTH', month: ANTERIOR, sdrId: idAle },
      head,
    );
    expect(linha(p, idAle).anterior.aPagarCents).toBe(
      (ant.body as { metrics: { meetingValueCents: number } }).metrics.meetingValueCents,
    );
  });

  it('reunião e venda do próprio lead, com ele de closer: contam, sem nada a pagar (NPAC-98)', async () => {
    const id = await doSdr(idMurilo, 'R15_50K', 'VENDA');
    await owner`update leads set closer_id = ${idMurilo} where id = ${id}`;
    await reuniao(id, idMurilo, em(MES, 13), { outcome: 'DONE' });
    await renda(id, idMurilo, em(MES, 13, '11:00'), 'PIX', 2000);
    const p = await direto(MES);
    // A feita e o ganho entram; o a pagar continua só o da perda P2 (R$ 5).
    expect(linha(p, idMurilo).atual).toMatchObject({
      feitas: 2,
      ganhos: 1,
      p0: 1,
      p2: 1,
      aPagarCents: 500,
      rendaExtraCents: 0,
    });
    expect(linha(p, idAle).atual).toMatchObject({ aPagarCents: 1600, rendaExtraCents: 2000 });
    const r = await h.post(
      '/api/reports/search',
      { period: 'MONTH', month: MES, sdrId: idMurilo },
      head,
    );
    expect(r.body.metrics).toMatchObject({ done: 2, meetingValueCents: 500 });
    expect(r.body.saleBonus).toMatchObject({ cents: 0, count: 0 });
  });

  it('custo do SDR por venda: (a pagar + renda extra) ÷ ganhos; sem ganho, "-"', async () => {
    const p = await direto(MES);
    expect(custoPorVenda(linha(p, idAle).atual)).toBe(3600);
    expect(custoPorVenda(linha(p, idIgor).atual)).toBe(Math.round(2300 / 3));
    expect(custoPorVenda(linha(p, idMurilo).atual)).toBeNull();
    expect(brl(custoPorVenda(linha(p, idMurilo).atual))).toBe('-');
  });

  it('participação nas vendas: a soma dá 100%', async () => {
    const p = await direto(MES);
    const total = somarSdrs(p.porSdr.map((l) => l.atual));
    expect(participacao(linha(p, idAle).atual, total)).toBe(2500);
    expect(participacao(linha(p, idIgor).atual, total)).toBe(7500);
    expect(participacao(linha(p, idMurilo).atual, total)).toBe(0);
    expect(p.porSdr.reduce((s, l) => s + (participacao(l.atual, total) ?? 0), 0)).toBe(10000);
  });

  it('SDR só com renda extra no mês também aparece', async () => {
    const id = await doSdr(idMurilo, 'R8_15K', 'VENDA');
    await renda(id, idMurilo, em(ANTERIOR, 2), 'PIX', 1500);
    const q = await direto(ANTERIOR);
    expect(linha(q, idMurilo).atual).toMatchObject({ marcadas: 0, rendaExtraCents: 1500 });
  });
});

describe('quem vê e o mês pedido', () => {
  it('SDR e closer recebem 403; Head e Diretoria veem', async () => {
    expect((await painel(ale)).status).toBe(403);
    expect((await painel(sonia)).status).toBe(403);
    expect((await painel(head)).status).toBe(200);
    expect((await painel(diretor)).status).toBe(200);
  });

  it('sem mês, o mês atual; o mês atual pedido dá no mesmo', async () => {
    await reuniao(await lead(), idSonia, new Date(Date.now() - 60_000).toISOString(), {
      outcome: 'NO_SHOW',
    });
    const padrao = await painel(head, {});
    expect(padrao.status).toBe(200);
    expect(padrao.body.mes).toBe(atual);
    expect(padrao.body.mesAnterior).toBe(somarMes(atual, -1));
    expect(padrao.body.resumo.atual).toEqual({ ...ZERO, marcadas: 1, noShow: 1 });
    expect((await painel(head, { month: atual })).body).toEqual(padrao.body);
  });

  it('recusa mês futuro, mês inválido e campo que não existe', async () => {
    const futuro = await h.post('/api/reports/painel', { month: somarMes(atual, 1) }, head);
    expect(futuro.status).toBe(400);
    expect(futuro.body.message).toBe('Escolha um mês que já passou');
    expect((await painel(head, { month: '2026-13' })).status).toBe(400);
    expect((await painel(head, { month: MES, sdrId: 'x' })).status).toBe(400);
  });
});

// Parte 4 (Gabriel, 01/12/2026, "6A", "2A"): a meta de ganhos da equipe, digitada por Head e Diretoria.
describe('meta de ganhos do mês', () => {
  const salvar = (cookie: string, body: Record<string, unknown>) =>
    h.put('/api/reports/painel/meta', body, cookie);
  beforeEach(async () => {
    await owner`delete from comercial_metas`;
    await owner`delete from audit_log where action = 'report.meta.set'`;
  });
  afterAll(async () => {
    await owner`delete from comercial_metas`;
  });

  it('sem meta: nula e versão 0; o dia de hoje é o de Brasília', async () => {
    const p = (await painel(head)).body;
    expect(p.meta).toEqual({ ganhos: null, version: 0 });
    expect(p.hoje).toBe(brasiliaDay());
    // 01:30 UTC ainda é o dia anterior em Brasília.
    expect((await direto(MES, new Date(`${SEGUINTE}-01T01:30:00Z`))).hoje).toBe(
      `${MES}-${diasNoMes(MES)}`,
    );
  });

  it('o Head digita, a Diretoria muda, e cada mês tem a sua', async () => {
    const r = await salvar(head, { month: MES, ganhos: 70, version: 0 });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body).toEqual({ ganhos: 70, version: 1 });
    expect((await painel(diretor)).body.meta).toEqual({ ganhos: 70, version: 1 });
    expect((await salvar(diretor, { month: MES, ganhos: 75, version: 1 })).body).toEqual({
      ganhos: 75,
      version: 2,
    });
    expect((await painel(head)).body.meta).toEqual({ ganhos: 75, version: 2 });
    expect((await painel(head, { month: ANTERIOR })).body.meta).toEqual({
      ganhos: null,
      version: 0,
    });
  });

  it('versão velha e dois salvando ao mesmo tempo: um entra, o outro recebe 409', async () => {
    const primeira = await Promise.all([
      salvar(head, { month: MES, ganhos: 70, version: 0 }),
      salvar(diretor, { month: MES, ganhos: 80, version: 0 }),
    ]);
    expect(primeira.map((r) => r.status).sort()).toEqual([200, 409]);
    const perdeu = primeira.find((r) => r.status === 409)!;
    expect(perdeu.body.code).toBe('VERSION_CONFLICT');
    const segunda = await Promise.all([
      salvar(head, { month: MES, ganhos: 71, version: 1 }),
      salvar(diretor, { month: MES, ganhos: 81, version: 1 }),
    ]);
    expect(segunda.map((r) => r.status).sort()).toEqual([200, 409]);
    const ficou = segunda.find((r) => r.status === 200)!.body;
    expect((await painel(head)).body.meta).toEqual(ficou);
    // Meta que não existe com versão de uma que existia: também é conflito.
    expect((await salvar(head, { month: ANTERIOR, ganhos: 70, version: 3 })).status).toBe(409);
  });

  it('SDR, closer e Acompanhamento não gravam', async () => {
    expect((await salvar(ale, { month: MES, ganhos: 70, version: 0 })).status).toBe(403);
    expect((await salvar(sonia, { month: MES, ganhos: 70, version: 0 })).status).toBe(403);
    const carla = await h.signIn('carla@npac.com.br');
    expect((await salvar(carla, { month: MES, ganhos: 70, version: 0 })).status).toBe(404);
    expect(await owner`select 1 from comercial_metas`).toHaveLength(0);
  });

  it('recusa meta fora de 1 a 9999, com vírgula, mês futuro ou inválido', async () => {
    for (const ganhos of [0, -1, 10000, 7.5, '70', null])
      expect((await salvar(head, { month: MES, ganhos, version: 0 })).status).toBe(400);
    const futuro = await salvar(head, { month: somarMes(atual, 1), ganhos: 70, version: 0 });
    expect(futuro.status).toBe(400);
    expect(futuro.body.message).toBe('Escolha um mês que já passou');
    expect((await salvar(head, { month: '2026-13', ganhos: 70, version: 0 })).status).toBe(400);
    expect((await salvar(head, { ganhos: 70, version: 0 })).status).toBe(400);
  });

  it('a auditoria guarda só o mês', async () => {
    await salvar(head, { month: MES, ganhos: 70, version: 0 });
    const linhas = await owner<{ data: unknown; entity_id: string | null }[]>`
      select data, entity_id from audit_log where action = 'report.meta.set'`;
    expect(linhas).toEqual([{ data: { mes: MES }, entity_id: null }]);
  });
});
