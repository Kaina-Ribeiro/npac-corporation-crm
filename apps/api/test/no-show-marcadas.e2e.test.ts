import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { withUser, type Db } from '@npac/db';
import { somarMes } from '@npac/shared/dashboard-mes';
import { noShow } from '@npac/shared/painel';
import { brasiliaDay } from '@npac/shared/screen-prefs';
import ExcelJS from 'exceljs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DB } from '../src/common/db/db.module.js';
import { painelDados } from '../src/finance/painel.js';
import { api, closeTestApp, createTestApp, owner, resetAuthState } from './helpers.js';

// NPAC-97, Parte 5 (decisão 4A, Gabriel 02/12/2026 "Sim, em tudo"): % No Show = no show ÷ reuniões
// marcadas, as duas pela data da reunião no período, igual ao Painel comercial. Vale no Dashboard, em
// Relatórios, no CSV do período e no Excel do SDR. Divisor zero = sem número ("-"), como no painel.
let app: NestFastifyApplication, h: ReturnType<typeof api>, db: Db;
let ale: string, diretor: string;
let idSonia: string, idHead: string;

const atual = brasiliaDay().slice(0, 7);
/** Mês já fechado: o mês inteiro, sem reunião futura. */
const MES = somarMes(atual, -2);
const VAZIO = somarMes(atual, -5);

let n = 0;
async function lead() {
  n += 1;
  const r = await h.post(
    '/api/leads',
    { name: `NoShow ${n}`, instagram: `@noshow.${n}`, incomeBand: 'R8_15K', source: 'BIO' },
    ale,
  );
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  return (r.body as { id: string }).id;
}
/**
 * `quantas` reuniões do lead a partir do dia 1 do mês, de 4 em 4 horas. `resultadoDepois` põe o
 * resultado `dias` depois da reunião (marcar o no-show no mês seguinte não tira a reunião do mês dela).
 */
async function reunioes(
  leadId: string,
  quantas: number,
  outcome: 'DONE' | 'NO_SHOW' | 'RESCHEDULED' | null,
  opts: { de?: string; resultadoDias?: number; cancelada?: boolean } = {},
) {
  const de = opts.de ?? `${MES}-01T08:00:00-03:00`;
  const dias = opts.resultadoDias ?? 0;
  await owner`insert into meetings (lead_id, closer_id, scheduled_at, origin, outcome, outcome_at, created_by, canceled_at, created_at)
    select ${leadId}, ${idSonia}, ${de}::timestamptz + i * interval '4 hours', 'DIRETO', ${outcome}::meeting_outcome,
      case when ${outcome}::text is null then null else ${de}::timestamptz + i * interval '4 hours' + ${dias} * interval '1 day' end,
      ${idHead}, case when ${opts.cancelada ?? false} then ${de}::timestamptz else null end, ${de}::timestamptz - interval '2 days'
    from generate_series(0, ${quantas - 1}) as i`;
}
async function planilha(cookie: string, body: object) {
  const res = await h
    .post('/api/reports/sdr-xlsx', body, cookie)
    .buffer(true)
    .parse((r, cb) => {
      const partes: Buffer[] = [];
      r.on('data', (c: Buffer) => partes.push(c));
      r.on('end', () => cb(null, Buffer.concat(partes)));
    });
  expect(res.status).toBe(200);
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(res.body as unknown as ArrayBuffer);
  const linhas: unknown[][] = [];
  wb.eachSheet((ws) =>
    ws.eachRow({ includeEmpty: false }, (row) => linhas.push((row.values as unknown[]).slice(1))),
  );
  return (rotulo: string) => linhas.find((l) => l[0] === rotulo)?.[1];
}

beforeAll(async () => {
  app = await createTestApp();
  h = api(app);
  db = app.get(DB);
  await resetAuthState();
  await owner`truncate lgpd_requests, chat_reads, chat_messages, chat_members, payments, deals, lead_notes, lead_tasks, notifications, lead_timeline, meeting_reminders_sent, meeting_confirmations, meetings, form_responses, sdr_sale_marks, leads`;
  ale = await h.signIn('ale@npac.com.br');
  diretor = await h.signIn('diretor@npac.com.br');
  const ids = await owner<{ username: string; id: string }[]>`
    select username, id from "user" where username in ('sonia', 'ronaldo')`;
  idSonia = ids.find((u) => u.username === 'sonia')!.id;
  idHead = ids.find((u) => u.username === 'ronaldo')!.id;

  // Novembro da planilha: 130 feitas + 23 reagendou + 30 no show = 183 marcadas.
  for (let i = 0; i < 130; i += 1) await reunioes(await lead(), 1, 'DONE');
  await reunioes(await lead(), 23, 'RESCHEDULED');
  // 10 no-shows marcados no mês seguinte: contam no mês da reunião.
  const ns = await lead();
  await reunioes(ns, 20, 'NO_SHOW');
  await reunioes(ns, 10, 'NO_SHOW', { de: `${MES}-10T09:00:00-03:00`, resultadoDias: 25 });
  // Fora: canceladas, a do mês anterior com o resultado neste mês e a do mês seguinte.
  await reunioes(await lead(), 5, 'NO_SHOW', { de: `${MES}-05T07:00:00-03:00`, cancelada: true });
  await reunioes(await lead(), 1, 'NO_SHOW', {
    de: `${somarMes(MES, -1)}-27T10:00:00-03:00`,
    resultadoDias: 5,
  });
  await reunioes(await lead(), 1, 'NO_SHOW', { de: `${somarMes(MES, 1)}-02T10:00:00-03:00` });
});
afterAll(async () => closeTestApp(app));

describe('% No Show = no show ÷ marcadas, igual ao Painel comercial', () => {
  it('o painel dá 30 no-shows em 183 marcadas → 1639 bps', async () => {
    const p = await withUser(db, idHead, (tx) => painelDados(tx, MES, new Date()));
    expect(p.resumo.atual.marcadas).toBe(183);
    expect(p.resumo.atual.noShow).toBe(30);
    expect(noShow(p.resumo.atual)).toBe(1639);
  });

  it('Dashboard e Relatórios: o resumo e a linha do closer', async () => {
    const r = await h.post('/api/reports/search', { period: 'MONTH', month: MES }, diretor);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.metrics.noShowBps).toBe(1639);
    const sonia = (r.body.byCloser as { id: string; noShowBps: number }[]).find(
      (c) => c.id === idSonia,
    );
    expect(sonia?.noShowBps).toBe(1639);
    // O SDR vê o dele (todos os leads são da Ale): o mesmo número.
    const doSdr = await h.post('/api/reports/search', { period: 'MONTH', month: MES }, ale);
    expect(doSdr.body.metrics.noShowBps).toBe(1639);
  });

  it('CSV do período e Excel do SDR', async () => {
    const csv = await h.post('/api/reports/export', { period: 'MONTH', month: MES }, diretor);
    expect(csv.status).toBe(200);
    expect(csv.text).toContain('"No-show (%)";"16,39"');
    const xlsx = await planilha(ale, { period: 'MONTH', month: MES });
    expect(xlsx('Taxa de no-show')).toBe(0.1639);
  });

  it('sem reunião marcada não há taxa ("-"), como no painel', async () => {
    const r = await h.post('/api/reports/search', { period: 'MONTH', month: VAZIO }, diretor);
    expect(r.status).toBe(200);
    expect(r.body.metrics.noShowBps).toBeNull();
    const csv = await h.post('/api/reports/export', { period: 'MONTH', month: VAZIO }, diretor);
    expect(csv.text).toContain('"No-show (%)";""');
    const xlsx = await planilha(ale, { period: 'MONTH', month: VAZIO });
    expect(xlsx('Taxa de no-show')).toBe('Sem dados no período');
  });
});
