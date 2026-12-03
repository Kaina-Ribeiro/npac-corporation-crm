import { randomUUID } from 'node:crypto';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { ReminderScheduler } from '../src/push/reminders.js';
import { api, closeTestApp, createTestApp, owner, resetAuthState, type Cookie } from './helpers.js';

// Campos por etapa (NPAC-38, pedido do cliente de 05/11/2026; decisões 1A 2A 3A): cada etapa pede
// os dados dela no cadastro e na troca de etapa; a API recusa sem eles (409), como a Venda.
let app: NestFastifyApplication;
let h: ReturnType<typeof api>;
type Who = 'ale' | 'murilo' | 'ronaldo' | 'sonia';
let ids: Record<Who, string>;
let ale: Cookie, sonia: Cookie, ronaldo: Cookie;
let productId: string;

let seq = 0;
const lead = (over: Record<string, unknown> = {}) => ({
  name: 'Maria Etapa',
  instagram: `@maria.etapa.${++seq}`,
  incomeBand: 'R8_15K',
  source: 'BIO',
  ...over,
});
const inDays = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString();
const meeting = () => ({ scheduledAt: inDays(3), closerId: ids.sonia });

beforeAll(async () => {
  app = await createTestApp();
  h = api(app);
  const users = await owner<{ id: string; email: string }[]>`select id, email from "user"`;
  ids = Object.fromEntries(users.map((u) => [u.email.split('@')[0], u.id])) as Record<Who, string>;
  const [p] = await owner<{ id: string }[]>`select id from products where code = 'RDV'`;
  productId = p!.id;
});
afterAll(async () => closeTestApp(app));
beforeEach(async () => {
  await resetAuthState();
  await owner`truncate lgpd_requests, chat_reads, chat_messages, chat_members, payments, deals, lead_notes, lead_tasks, notifications, lead_timeline, meeting_reminders_sent, meeting_confirmations, meetings, form_responses, sdr_sale_marks, leads`;
  ale = await h.signIn('ale@npac.com.br');
  sonia = await h.signIn('sonia@npac.com.br');
  ronaldo = await h.signIn('ronaldo@npac.com.br');
  await owner`update "user" set two_factor_enabled = true where email = 'ronaldo@npac.com.br'`;
});

async function create(body: object, cookie: Cookie = ale): Promise<string> {
  const res = await h.post('/api/leads', body, cookie);
  if (res.status !== 201) throw new Error(`criação falhou (${res.status}): ${res.text}`);
  return res.body.id;
}
const createAsHead = (body: Record<string, unknown>) =>
  create({ sdrId: ids.ale, ...body }, ronaldo);
const get = async (id: string, cookie: Cookie = ale) =>
  (await h.get(`/api/leads/${id}`, cookie)).body;
const meetingsOf = (id: string) =>
  owner<{ closer_id: string; origin: string; created_by: string }[]>`
    select closer_id, origin, created_by from meetings where lead_id = ${id}`;
/** Reunião realizada da Sônia: Agendou Pagamento só vem depois dela (NPAC-59). */
const doneMeeting = (id: string) =>
  owner`insert into meetings (lead_id, closer_id, scheduled_at, origin, outcome, outcome_at, created_by)
    values (${id}, ${ids.sonia}, now() - interval '3 hours', 'DIRETO', 'DONE', now() - interval '2 hours', ${ids.ale})`;
/**
 * Lead da liderança em Agendou Pagamento. O cadastro não entra mais na etapa (NPAC-59): o lead nasce,
 * ganha a reunião realizada e é movido (fica na versão 2).
 */
async function paymentLeadAsHead(fields: Record<string, unknown>) {
  const id = await createAsHead(lead());
  await doneMeeting(id);
  const res = await h.patch(
    `/api/leads/${id}`,
    { version: 1, stageKey: 'AGENDOU_PAGAMENTO', ...fields },
    ronaldo,
  );
  if (res.status !== 200) throw new Error(`mudança de etapa falhou (${res.status}): ${res.text}`);
  return id;
}
const timeline = (id: string) =>
  owner<{ kind: string; fields: string[] }[]>`
    select kind, fields from lead_timeline where lead_id = ${id} order by at, id`;

describe('Agendados pedem a reunião', () => {
  it('cadastro sem reunião → 409 MEETING_REQUIRED; com ela cria lead e reunião juntos', async () => {
    const miss = await h.post('/api/leads', lead({ stageKey: 'AGENDADO_DIRETO' }), ale);
    expect(miss.status).toBe(409);
    expect(miss.body.code).toBe('MEETING_REQUIRED');
    expect(miss.body.message).toMatch(/reunião/);
    expect(await owner`select id from leads`).toHaveLength(0);

    const id = await create(lead({ stageKey: 'AGENDADO_DIRETO', meeting: meeting() }));
    expect(await meetingsOf(id)).toEqual([
      { closer_id: ids.sonia, origin: 'DIRETO', created_by: ids.ale },
    ]);
    // Mesma transação, mesmo instante: a ordem entre os dois não é garantida.
    expect((await timeline(id)).map((t) => t.kind).sort()).toEqual([
      'lead.created',
      'meeting.scheduled',
    ]);
    // Closer da reunião passa a ver o lead pela agenda.
    expect((await h.get(`/api/leads/${id}`, sonia)).status).toBe(200);
  });

  it('lembretes são rearmados depois de criar a reunião, não sem ela', async () => {
    const rearm = vi.spyOn(app.get(ReminderScheduler), 'rearm');
    const id = await create(lead());
    expect(rearm).not.toHaveBeenCalled();
    await h.patch(
      `/api/leads/${id}`,
      { version: 1, stageKey: 'AGENDADO_DIRETO', meeting: meeting() },
      ale,
    );
    expect(rearm).toHaveBeenCalledTimes(1);
    await create(lead({ stageKey: 'AGENDADO_FOLLOW', meeting: meeting() }));
    expect(rearm).toHaveBeenCalledTimes(2);
    rearm.mockRestore();
  });

  it('reunião que falha desfaz o lead (closer inválido)', async () => {
    const res = await h.post(
      '/api/leads',
      lead({ stageKey: 'AGENDADO_FOLLOW', meeting: { ...meeting(), closerId: ids.murilo } }),
      ale,
    );
    expect(res.status).toBe(400);
    expect(await owner`select id from leads`).toHaveLength(0);
    expect(await owner`select id from meetings`).toHaveLength(0);
  });

  it('PATCH para Agendado do Follow cria a reunião com origem FOLLOW', async () => {
    const id = await create(lead());
    const miss = await h.patch(
      `/api/leads/${id}`,
      { version: 1, stageKey: 'AGENDADO_FOLLOW' },
      ale,
    );
    expect(miss.status).toBe(409);
    expect(miss.body.code).toBe('MEETING_REQUIRED');
    const ok = await h.patch(
      `/api/leads/${id}`,
      { version: 1, stageKey: 'AGENDADO_FOLLOW', meeting: meeting() },
      ale,
    );
    expect(ok.status).toBe(200);
    expect((await meetingsOf(id)).map((m) => m.origin)).toEqual(['FOLLOW']);
    expect((await get(id)).stageKey).toBe('AGENDADO_FOLLOW');
  });

  it('PATCH com reunião que falha não muda a etapa', async () => {
    const id = await create(lead());
    const res = await h.patch(
      `/api/leads/${id}`,
      { version: 1, stageKey: 'AGENDADO_DIRETO', meeting: { ...meeting(), closerId: ids.ale } },
      ale,
    );
    expect(res.status).toBe(400);
    expect((await get(id)).stageKey).toBe('SONDAGEM');
    expect((await get(id)).version).toBe(1);
  });

  it('com reunião futura aberta não pede de novo', async () => {
    const id = await create(lead());
    // Direto no banco: pela ficha (POST /meetings) o lead já iria para o Agendado (NPAC-105).
    await owner`insert into meetings (lead_id, closer_id, scheduled_at, origin, created_by)
      values (${id}, ${ids.sonia}, now() + interval '2 days', 'DIRETO', ${ids.ale})`;
    const res = await h.patch(`/api/leads/${id}`, { version: 1, stageKey: 'AGENDADO_DIRETO' }, ale);
    expect(res.status).toBe(200);
    expect(await meetingsOf(id)).toHaveLength(1);
  });

  it('reunião cancelada ou passada não conta como marcada', async () => {
    const id = await create(lead());
    await owner`insert into meetings (lead_id, closer_id, scheduled_at, origin, created_by, canceled_at)
      values (${id}, ${ids.sonia}, now() + interval '2 days', 'DIRETO', ${ids.ale}, now())`;
    await owner`insert into meetings (lead_id, closer_id, scheduled_at, origin, created_by)
      values (${id}, ${ids.sonia}, now() - interval '2 days', 'DIRETO', ${ids.ale})`;
    const res = await h.patch(`/api/leads/${id}`, { version: 1, stageKey: 'AGENDADO_DIRETO' }, ale);
    expect(res.status).toBe(409);
  });
});

// NPAC-84 (Igor, 30/11/2026, "1B, 2A, 4C"): cadastrar o lead com a reunião que já começou. Só o
// cadastro aceita horário passado, de qualquer dia; a reunião entra agendada, sem resultado.
describe('cadastro com reunião que já começou', () => {
  const ago = (ms: number) => new Date(Date.now() - ms).toISOString();

  it.each([
    ['começou há 4 minutos', 4 * 60_000],
    ['de 10 dias atrás', 10 * 86_400_000],
    ['de mais de um ano atrás', 400 * 86_400_000],
  ])('%s: cria o lead e a reunião sem resultado', async (_, ms) => {
    const scheduledAt = ago(ms);
    const id = await create(
      lead({ stageKey: 'AGENDADO_DIRETO', meeting: { scheduledAt, closerId: ids.sonia } }),
    );
    const rows = await owner<{ scheduled_at: Date; outcome: string | null; origin: string }[]>`
      select scheduled_at, outcome, origin from meetings where lead_id = ${id}`;
    expect(rows).toHaveLength(1);
    expect(rows[0]!.scheduled_at.toISOString()).toBe(scheduledAt);
    expect(rows[0]!.outcome).toBeNull();
    expect(rows[0]!.origin).toBe('DIRETO');
    expect((await get(id)).stageKey).toBe('AGENDADO_DIRETO');
  });

  it('a liderança também cadastra no Agendado do Follow com horário passado', async () => {
    const id = await createAsHead(
      lead({
        stageKey: 'AGENDADO_FOLLOW',
        meeting: { scheduledAt: ago(3_600_000), closerId: ids.sonia },
      }),
    );
    expect((await meetingsOf(id)).map((m) => m.origin)).toEqual(['FOLLOW']);
  });

  it('mover para Agendado continua pedindo horário futuro (2A)', async () => {
    const id = await create(lead());
    const res = await h.patch(
      `/api/leads/${id}`,
      {
        version: 1,
        stageKey: 'AGENDADO_DIRETO',
        meeting: { scheduledAt: ago(4 * 60_000), closerId: ids.sonia },
      },
      ale,
    );
    expect(res.status).toBe(400);
    expect(await meetingsOf(id)).toHaveLength(0);
  });

  it('"Agendar reunião" da ficha continua pedindo horário futuro (2A)', async () => {
    const id = await create(lead());
    const res = await h.post(
      '/api/meetings',
      { leadId: id, origin: 'DIRETO', scheduledAt: ago(4 * 60_000), closerId: ids.sonia },
      ale,
    );
    expect(res.status).toBe(400);
    expect(await meetingsOf(id)).toHaveLength(0);
  });

  it('reunião passada não arma lembrete', async () => {
    await create(
      lead({
        stageKey: 'AGENDADO_DIRETO',
        meeting: { scheduledAt: ago(4 * 60_000), closerId: ids.sonia },
      }),
    );
    const [next] = await owner<{ at: Date | null }[]>`select meeting_reminder_next(now()) as at`;
    expect(next!.at).toBeNull();
  });
});

// Closer e liderança: o SDR informa só produto e closer (`pagamento-sdr.e2e.test.ts`).
describe('Agendou Pagamento pede data, produto e valor', () => {
  it('sem os três → 409 PAYMENT_REQUIRED; com eles grava no lead', async () => {
    const id = await createAsHead(lead());
    await doneMeeting(id);
    for (const partial of [
      {},
      { nextContactAt: inDays(5), paymentProductId: productId },
      { paymentProductId: productId, paymentAmountCents: 450000 },
    ]) {
      const res = await h.patch(
        `/api/leads/${id}`,
        { version: 1, stageKey: 'AGENDOU_PAGAMENTO', ...partial },
        ronaldo,
      );
      expect(res.status).toBe(409);
      expect(res.body.code).toBe('PAYMENT_REQUIRED');
    }
    const at = inDays(5);
    const ok = await h.patch(
      `/api/leads/${id}`,
      {
        version: 1,
        stageKey: 'AGENDOU_PAGAMENTO',
        nextContactAt: at,
        paymentProductId: productId,
        paymentAmountCents: 450000,
      },
      ronaldo,
    );
    expect(ok.status).toBe(200);
    expect(await get(id, ronaldo)).toMatchObject({
      stageKey: 'AGENDOU_PAGAMENTO',
      nextContactAt: at,
      paymentProductId: productId,
      paymentAmountCents: 450000,
    });
    // Timeline guarda só o nome do campo, nunca o valor.
    const last = (await timeline(id)).at(-1)!;
    expect(last.fields).toEqual(expect.arrayContaining(['stageKey', 'nextContactAt', 'payment']));
    expect(JSON.stringify(last)).not.toContain('450000');
  });

  it('produto inexistente → 400', async () => {
    const id = await createAsHead(lead());
    await doneMeeting(id);
    const res = await h.patch(
      `/api/leads/${id}`,
      {
        version: 1,
        stageKey: 'AGENDOU_PAGAMENTO',
        nextContactAt: inDays(5),
        paymentProductId: randomUUID(),
        paymentAmountCents: 1000,
      },
      ronaldo,
    );
    expect(res.status).toBe(400);
  });
});

describe('Sem Perfil pede o motivo', () => {
  it('sem motivo, ou "Outro" sem texto → 409 REASON_REQUIRED', async () => {
    const id = await create(lead({ nextContactAt: inDays(1) }));
    for (const partial of [
      {},
      { lostReason: 'OUTRO' },
      { lostReason: 'OUTRO', lostReasonOther: ' ' },
    ]) {
      const res = await h.patch(
        `/api/leads/${id}`,
        { version: 1, stageKey: 'PERDIDO', ...partial },
        ale,
      );
      expect(res.status).toBe(409);
      expect(res.body.code).toBe('REASON_REQUIRED');
    }
    const ok = await h.patch(
      `/api/leads/${id}`,
      { version: 1, stageKey: 'PERDIDO', lostReason: 'OUTRO', lostReasonOther: 'Mudou de país' },
      ale,
    );
    expect(ok.status).toBe(200);
    // Sai do Hoje: próximo contato é apagado.
    expect(await get(id)).toMatchObject({
      lostReason: 'OUTRO',
      lostReasonOther: 'Mudou de país',
      nextContactAt: null,
    });
  });

  it('cadastro em Sem Perfil e texto descartado fora de "Outro"', async () => {
    expect((await h.post('/api/leads', lead({ stageKey: 'PERDIDO' }), ale)).body.code).toBe(
      'REASON_REQUIRED',
    );
    const id = await create(
      lead({ stageKey: 'PERDIDO', lostReason: 'SEM_RENDA', lostReasonOther: 'ignorado' }),
    );
    expect(await get(id)).toMatchObject({ lostReason: 'SEM_RENDA', lostReasonOther: null });
  });
});

describe('estado atual da etapa', () => {
  it('sair da etapa apaga pagamento e motivo', async () => {
    const id = await paymentLeadAsHead({
      nextContactAt: inDays(5),
      paymentProductId: productId,
      paymentAmountCents: 300000,
    });
    await h.patch(
      `/api/leads/${id}`,
      { version: 2, stageKey: 'PERDIDO', lostReason: 'SEM_INTERESSE' },
      ronaldo,
    );
    expect(await get(id, ronaldo)).toMatchObject({
      paymentProductId: null,
      paymentAmountCents: null,
      lostReason: 'SEM_INTERESSE',
    });
    await h.patch(`/api/leads/${id}`, { version: 3, stageKey: 'EM_FOLLOW' }, ronaldo);
    expect(await get(id, ronaldo)).toMatchObject({ lostReason: null, lostReasonOther: null });
  });

  it('dados de outra etapa são ignorados', async () => {
    const id = await create(
      lead({ lostReason: 'SEM_RENDA', paymentProductId: productId, paymentAmountCents: 1 }),
    );
    expect(await get(id)).toMatchObject({
      stageKey: 'SONDAGEM',
      lostReason: null,
      paymentProductId: null,
    });
  });

  it('lead que já está na etapa sem os dados fica como está (3A)', async () => {
    const id = await create(lead());
    await owner`update leads set stage_id = (select id from pipeline_stages where key = 'PERDIDO') where id = ${id}`;
    expect(
      (await h.patch(`/api/leads/${id}`, { version: 1, summary: 'segue sem perfil' }, ale)).status,
    ).toBe(200);
    // Mesmo reenviando a etapa atual, não cobra: só a troca de etapa exige.
    expect(
      (await h.patch(`/api/leads/${id}`, { version: 2, stageKey: 'PERDIDO' }, ale)).status,
    ).toBe(200);
  });

  it('na mesma etapa dá para corrigir o pagamento', async () => {
    const id = await paymentLeadAsHead({
      nextContactAt: inDays(5),
      paymentProductId: productId,
      paymentAmountCents: 300000,
    });
    expect(
      (await h.patch(`/api/leads/${id}`, { version: 2, paymentAmountCents: 280000 }, ronaldo))
        .status,
    ).toBe(200);
    expect((await get(id, ronaldo)).paymentAmountCents).toBe(280000);
  });

  it('registrar a venda tira o pagamento combinado', async () => {
    const [p] = await owner<
      { closer_id: string }[]
    >`select closer_id from products where id = ${productId}`;
    const id = await paymentLeadAsHead({
      nextContactAt: inDays(5),
      paymentProductId: productId,
      paymentAmountCents: 300000,
    });
    const res = await h.post(
      '/api/finance/deals',
      {
        leadId: id,
        productId,
        closerId: p!.closer_id,
        version: 2,
        totalCents: 300000,
        method: 'PIX',
        entryCents: 0,
        installments: [],
        requestKey: randomUUID(),
      },
      ronaldo,
    );
    expect(res.status).toBe(201);
    expect(await get(id, ronaldo)).toMatchObject({
      stageKey: 'VENDA',
      paymentProductId: null,
      paymentAmountCents: null,
    });
  });
});

describe('closer marca a etapa depois da reunião', () => {
  async function leadOnSoniaAgenda() {
    const id = await create(lead({ nextContactAt: inDays(1) }));
    // Reunião realizada: Agendou Pagamento só vem depois dela (NPAC-59).
    await owner`insert into meetings (lead_id, closer_id, scheduled_at, origin, outcome, outcome_at, created_by)
      values (${id}, ${ids.sonia}, now() - interval '1 hour', 'DIRETO', 'DONE', now(), ${ids.ale})`;
    return id;
  }

  it('Agendou Pagamento e depois Sem Perfil, com os dados', async () => {
    const id = await leadOnSoniaAgenda();
    const pay = await h.patch(
      `/api/leads/${id}`,
      {
        version: 1,
        stageKey: 'AGENDOU_PAGAMENTO',
        nextContactAt: inDays(4),
        paymentProductId: productId,
        paymentAmountCents: 500000,
      },
      sonia,
    );
    expect(pay.status).toBe(200);
    const lost = await h.patch(
      `/api/leads/${id}`,
      { version: 2, stageKey: 'PERDIDO', lostReason: 'NAO_RESPONDEU' },
      sonia,
    );
    expect(lost.status).toBe(200);
    expect(await get(id, sonia)).toMatchObject({
      stageKey: 'PERDIDO',
      lostReason: 'NAO_RESPONDEU',
      paymentProductId: null,
      nextContactAt: null,
    });
  });

  it('sem trocar a etapa continua sem editar; reunião nova não é do closer', async () => {
    const id = await leadOnSoniaAgenda();
    expect(
      (await h.patch(`/api/leads/${id}`, { version: 1, nextContactAt: inDays(2) }, sonia)).status,
    ).toBe(403);
    expect(
      (
        await h.patch(
          `/api/leads/${id}`,
          { version: 1, stageKey: 'AGENDADO_DIRETO', meeting: meeting() },
          sonia,
        )
      ).status,
    ).toBe(403);
    expect(
      (
        await h.patch(
          `/api/leads/${id}`,
          { version: 1, stageKey: 'EM_FOLLOW', summary: 'x' },
          sonia,
        )
      ).status,
    ).toBe(403);
  });
});

// Pagamento parcial (NPAC-41, Igor 06/11/2026, "1A"): o lead já deu uma entrada e o restante tem
// data combinada. Fica em Agendou Pagamento; só vira venda quando o closer registrar.
describe('Agendou Pagamento parcial', () => {
  const partial = (over: Record<string, unknown> = {}) => ({
    nextContactAt: inDays(10),
    paymentProductId: productId,
    paymentAmountCents: 1_800_000,
    paymentEntryCents: 600_000,
    ...over,
  });

  it('grava a entrada e devolve no lead; nada vira venda', async () => {
    const id = await paymentLeadAsHead(partial());
    expect(await get(id, ronaldo)).toMatchObject({
      stageKey: 'AGENDOU_PAGAMENTO',
      paymentAmountCents: 1_800_000,
      paymentEntryCents: 600_000,
    });
    expect(await owner`select id from deals`).toHaveLength(0);
    expect(await owner`select id from payments`).toHaveLength(0);
  });

  it('entrada igual ou maior que o valor → 400 e nada gravado', async () => {
    const id = await createAsHead(lead());
    await doneMeeting(id);
    for (const entry of [1_800_000, 2_000_000]) {
      const res = await h.patch(
        `/api/leads/${id}`,
        { version: 1, stageKey: 'AGENDOU_PAGAMENTO', ...partial({ paymentEntryCents: entry }) },
        ronaldo,
      );
      expect(res.status).toBe(400);
      expect(res.body.message).toMatch(/entrada/i);
    }
    expect((await get(id, ronaldo)).stageKey).toBe('SONDAGEM');
  });

  it('na mesma etapa dá para tirar a entrada; sair da etapa apaga', async () => {
    const id = await paymentLeadAsHead(partial());
    const clear = await h.patch(
      `/api/leads/${id}`,
      { version: 2, paymentEntryCents: null },
      ronaldo,
    );
    expect(clear.status).toBe(200);
    expect((await get(id, ronaldo)).paymentEntryCents).toBeNull();
    // A timeline só leva o nome do campo, nunca o valor.
    expect((await timeline(id)).at(-1)).toMatchObject({
      kind: 'lead.updated',
      fields: ['payment'],
    });

    const again = await h.patch(
      `/api/leads/${id}`,
      { version: 3, paymentEntryCents: 500_000 },
      ronaldo,
    );
    expect(again.status).toBe(200);
    const out = await h.patch(`/api/leads/${id}`, { version: 4, stageKey: 'EM_FOLLOW' }, ronaldo);
    expect(out.status).toBe(200);
    expect(await get(id, ronaldo)).toMatchObject({
      paymentEntryCents: null,
      paymentAmountCents: null,
    });
  });

  it('closer grava a entrada junto da troca; registrar a venda apaga', async () => {
    const id = await create(lead({ nextContactAt: inDays(1) }));
    // Reunião realizada: Agendou Pagamento só vem depois dela (NPAC-59).
    await owner`insert into meetings (lead_id, closer_id, scheduled_at, origin, outcome, outcome_at, created_by)
      values (${id}, ${ids.sonia}, now() - interval '1 hour', 'DIRETO', 'DONE', now(), ${ids.ale})`;
    const [nacao] = await owner<{ id: string }[]>`
      select id from products where code = 'NACAO_PADRAO'`;
    const pay = await h.patch(
      `/api/leads/${id}`,
      {
        version: 1,
        stageKey: 'AGENDOU_PAGAMENTO',
        nextContactAt: inDays(4),
        paymentProductId: nacao!.id,
        paymentAmountCents: 300_000,
        paymentEntryCents: 100_000,
      },
      sonia,
    );
    expect(pay.status).toBe(200);
    expect((await get(id, sonia)).paymentEntryCents).toBe(100_000);

    const reg = await h.post(
      '/api/finance/deals',
      {
        leadId: id,
        productId: nacao!.id,
        closerId: ids.sonia,
        version: 2,
        totalCents: 300_000,
        method: 'PARTIAL',
        entryCents: 100_000,
        installments: [{ amountCents: 200_000, dueAt: inDays(4) }],
        requestKey: randomUUID(),
      },
      sonia,
    );
    expect(reg.status).toBe(201);
    expect(await get(id, sonia)).toMatchObject({
      stageKey: 'VENDA',
      paymentEntryCents: null,
      paymentAmountCents: null,
    });
  });
});

// NPAC-59 (Igor, 23/11/2026, "A"): o lead segue a sequência cadastrou → reunião → reunião realizada →
// Agendou Pagamento → pagou. Entrar em Agendou Pagamento pede uma reunião marcada como realizada.
describe('Agendou Pagamento só depois da reunião realizada', () => {
  const sdrPayment = () => ({
    stageKey: 'AGENDOU_PAGAMENTO',
    paymentProductId: productId,
    paymentCloserId: ids.sonia,
  });
  const headPayment = () => ({
    stageKey: 'AGENDOU_PAGAMENTO',
    nextContactAt: inDays(5),
    paymentProductId: productId,
    paymentAmountCents: 300000,
  });
  // Cada reunião num minuto: o lead não tem duas no mesmo minuto (NPAC-82).
  let minuto = 0;
  const meetingRow = (id: string, outcome: string | null, extra = '') =>
    owner.unsafe(
      `insert into meetings (lead_id, closer_id, scheduled_at, origin, outcome, outcome_at, created_by, canceled_at)
       values ($1, $2, now() - interval '2 hours' - make_interval(mins => $5), 'DIRETO', $3::meeting_outcome,
         case when $3::text is null then null else now() - interval '1 hour' end, $4, ${extra || 'null'})`,
      [id, ids.sonia, outcome, ids.ale, ++minuto],
    );

  it('cadastro em Agendou Pagamento → 409 MEETING_DONE_REQUIRED (SDR e liderança)', async () => {
    for (const [body, cookie] of [
      [lead(sdrPayment()), ale],
      [lead({ sdrId: ids.ale, ...headPayment() }), ronaldo],
    ] as const) {
      const res = await h.post('/api/leads', body, cookie);
      expect(res.status, res.text).toBe(409);
      expect(res.body).toMatchObject({
        code: 'MEETING_DONE_REQUIRED',
        message: 'Para mover para Agendou pagamento, marque antes a reunião como realizada.',
      });
    }
    expect(await owner`select id from leads`).toHaveLength(0);
  });

  it('sem reunião realizada → 409; reunião futura, sem resultado, no-show ou cancelada não contam', async () => {
    const id = await create(lead());
    const tryMove = () => h.patch(`/api/leads/${id}`, { version: 1, ...sdrPayment() }, ale);
    expect((await tryMove()).body.code).toBe('MEETING_DONE_REQUIRED');
    await owner`insert into meetings (lead_id, closer_id, scheduled_at, origin, created_by)
      values (${id}, ${ids.sonia}, now() + interval '1 day', 'DIRETO', ${ids.ale})`;
    await meetingRow(id, null);
    await meetingRow(id, 'NO_SHOW');
    await meetingRow(id, 'DONE', 'now()');
    const res = await tryMove();
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('MEETING_DONE_REQUIRED');
    expect((await get(id)).stageKey).toBe('SONDAGEM');
  });

  it('com reunião realizada, SDR e liderança movem', async () => {
    const id = await create(lead());
    await meetingRow(id, 'DONE');
    const sdr = await h.patch(`/api/leads/${id}`, { version: 1, ...sdrPayment() }, ale);
    expect(sdr.status, sdr.text).toBe(200);
    const other = await create(lead());
    await meetingRow(other, 'DONE');
    const head = await h.patch(`/api/leads/${other}`, { version: 1, ...headPayment() }, ronaldo);
    expect(head.status, head.text).toBe(200);
  });

  it('lead que já está na etapa sem reunião continua editável (só a troca exige)', async () => {
    const id = await create(lead());
    await owner`update leads set stage_id = (select id from pipeline_stages where key = 'AGENDOU_PAGAMENTO'),
      payment_product_id = ${productId}, closer_id = ${ids.sonia} where id = ${id}`;
    const res = await h.patch(`/api/leads/${id}`, { version: 1, summary: 'segue' }, ale);
    expect(res.status, res.text).toBe(200);
  });
});
