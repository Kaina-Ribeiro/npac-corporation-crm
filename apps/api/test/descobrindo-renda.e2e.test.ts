import { randomUUID } from 'node:crypto';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { api, closeTestApp, createTestApp, owner, resetAuthState, type Cookie } from './helpers.js';

// "Descobrindo renda" (Igor, 10/11/2026): o lead fica só em Criando Relacionamento e só vai para a
// reunião quando a renda é descoberta. Trocar a faixa libera a etapa (409 INCOME_REQUIRED antes).
let app: NestFastifyApplication;
let h: ReturnType<typeof api>;
type Who = 'ale' | 'ronaldo' | 'sonia';
let ids: Record<Who, string>;
let ale: Cookie, ronaldo: Cookie;
let productId: string;

let seq = 0;
const lead = (over: Record<string, unknown> = {}) => ({
  name: 'Maria Renda',
  instagram: `@maria.renda.${++seq}`,
  incomeBand: 'DESCOBRINDO',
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
  ronaldo = await h.signIn('ronaldo@npac.com.br');
  await owner`update "user" set two_factor_enabled = true where email = 'ronaldo@npac.com.br'`;
});

async function create(body: object, cookie: Cookie = ale): Promise<string> {
  const res = await h.post('/api/leads', body, cookie);
  if (res.status !== 201) throw new Error(`criação falhou (${res.status}): ${res.text}`);
  return res.body.id;
}
const get = async (id: string) => (await h.get(`/api/leads/${id}`, ale)).body;
const incomeRequired = (res: { status: number; body: { code?: string; message?: string } }) => {
  expect(res.status).toBe(409);
  expect(res.body.code).toBe('INCOME_REQUIRED');
  expect(res.body.message).toMatch(/faixa de renda/);
};

describe('Descobrindo renda fica só em Criando Relacionamento', () => {
  it('cadastro: Criando Relacionamento, Em follow-up e Sem Perfil passam (NPAC-86, 8A); o resto → 409', async () => {
    incomeRequired(
      await h.post('/api/leads', lead({ stageKey: 'AGENDADO_DIRETO', meeting: meeting() }), ale),
    );
    incomeRequired(
      await h.post('/api/leads', lead({ stageKey: 'NO_SHOW', nextContactAt: inDays(1) }), ale),
    );
    expect(await owner`select id from leads`).toHaveLength(0);
    const id = await create(lead({ stageKey: 'SONDAGEM' }));
    expect(await get(id)).toMatchObject({ stageKey: 'SONDAGEM', tier: 'DESCOBRINDO' });
    const follow = await create(lead({ stageKey: 'EM_FOLLOW', nextContactAt: inDays(2) }));
    expect(await get(follow)).toMatchObject({ stageKey: 'EM_FOLLOW', tier: 'DESCOBRINDO' });
    const perdido = await create(lead({ stageKey: 'PERDIDO', lostReason: 'NAO_RESPONDEU' }));
    expect(await get(perdido)).toMatchObject({ stageKey: 'PERDIDO', tier: 'DESCOBRINDO' });
  });

  // NPAC-86 (Gabriel, 30/11/2026): sem a renda, o lead também vai para Em follow-up e Sem Perfil,
  // para marcar um novo follow quando não responde. As outras etapas seguem travadas.
  it('mover para Em follow-up e Sem Perfil passa sem a renda; as outras etapas → 409', async () => {
    const id = await create(lead({ stageKey: 'SONDAGEM' }));
    const follow = await h.patch(
      `/api/leads/${id}`,
      { version: 1, stageKey: 'EM_FOLLOW', nextContactAt: inDays(2) },
      ale,
    );
    expect(follow.status).toBe(200);
    expect(await get(id)).toMatchObject({ stageKey: 'EM_FOLLOW', tier: 'DESCOBRINDO' });
    incomeRequired(
      await h.patch(
        `/api/leads/${id}`,
        { version: 2, stageKey: 'NO_SHOW', nextContactAt: inDays(2) },
        ale,
      ),
    );
    incomeRequired(
      await h.patch(
        `/api/leads/${id}`,
        { version: 2, stageKey: 'AGENDADO_FOLLOW', meeting: meeting() },
        ale,
      ),
    );
    // Sem Perfil pede o motivo, como sempre.
    const semMotivo = await h.patch(`/api/leads/${id}`, { version: 2, stageKey: 'PERDIDO' }, ale);
    expect(semMotivo.status).toBe(409);
    expect(semMotivo.body.code).toBe('REASON_REQUIRED');
    const perdido = await h.patch(
      `/api/leads/${id}`,
      { version: 2, stageKey: 'PERDIDO', lostReason: 'NAO_RESPONDEU' },
      ale,
    );
    expect(perdido.status).toBe(200);
    expect(await get(id)).toMatchObject({ stageKey: 'PERDIDO', tier: 'DESCOBRINDO' });
    const volta = await h.patch(`/api/leads/${id}`, { version: 3, stageKey: 'SONDAGEM' }, ale);
    expect(volta.status).toBe(200);
  });

  // NPAC-87 (Igor, 30/11/2026, "12A"): a etapa da liderança marcada "Aceita lead sem renda" também aceita.
  it('etapa da liderança: com "Aceita lead sem renda" passa; sem a marca → 409', async () => {
    await owner`delete from pipeline_stages where key in ('C_SEMR0001', 'C_SEMR0002')`;
    await owner`insert into pipeline_stages (key, label, position, unknown_income)
      values ('C_SEMR0001', 'Ligações', 98, true), ('C_SEMR0002', 'Reativação', 99, false)`;
    try {
      const id = await create(lead({ stageKey: 'C_SEMR0001' }));
      expect((await get(id)).stageKey).toBe('C_SEMR0001');
      incomeRequired(
        await h.patch(`/api/leads/${id}`, { version: 1, stageKey: 'C_SEMR0002' }, ale),
      );
      incomeRequired(await h.post('/api/leads', lead({ stageKey: 'C_SEMR0002' }), ale));
    } finally {
      await owner`truncate lead_timeline, notifications, form_responses, sdr_sale_marks, leads cascade`;
      await owner`delete from pipeline_stages where key in ('C_SEMR0001', 'C_SEMR0002')`;
    }
  });

  it('trocar a faixa junto libera as outras etapas', async () => {
    const id = await create(lead({ stageKey: 'SONDAGEM' }));
    const ok = await h.patch(
      `/api/leads/${id}`,
      { version: 1, incomeBand: 'R8_15K', stageKey: 'NO_SHOW', nextContactAt: inDays(1) },
      ale,
    );
    expect(ok.status).toBe(200);
    expect(await get(id)).toMatchObject({ stageKey: 'NO_SHOW', tier: 'P1' });
  });

  it('voltar a faixa para Descobrindo renda: em Em follow-up passa; fora das três → 409', async () => {
    const follow = await create(lead({ incomeBand: 'R5_8K', stageKey: 'EM_FOLLOW' }));
    const back = await h.patch(
      `/api/leads/${follow}`,
      { version: 1, incomeBand: 'DESCOBRINDO' },
      ale,
    );
    expect(back.status).toBe(200);
    const id = await create(
      lead({ incomeBand: 'R5_8K', stageKey: 'AGENDADO_DIRETO', meeting: meeting() }),
    );
    incomeRequired(
      await h.patch(`/api/leads/${id}`, { version: 1, incomeBand: 'DESCOBRINDO' }, ale),
    );
    const ok = await h.patch(
      `/api/leads/${id}`,
      { version: 1, incomeBand: 'DESCOBRINDO', stageKey: 'SONDAGEM' },
      ale,
    );
    expect(ok.status).toBe(200);
  });

  it('agendar reunião → 409; registrar venda → 409', async () => {
    const id = await create(lead({ stageKey: 'SONDAGEM' }));
    incomeRequired(
      await h.post('/api/meetings', { leadId: id, origin: 'DIRETO', ...meeting() }, ale),
    );
    expect(await owner`select id from meetings`).toHaveLength(0);
    const [p] = await owner<{ closer_id: string }[]>`
      select closer_id from products where id = ${productId}`;
    incomeRequired(
      await h.post(
        '/api/finance/deals',
        {
          leadId: id,
          productId,
          closerId: p!.closer_id,
          version: 1,
          totalCents: 300000,
          method: 'PIX',
          entryCents: 0,
          installments: [],
          requestKey: randomUUID(),
        },
        ronaldo,
      ),
    );
    expect(await get(id)).toMatchObject({ stageKey: 'SONDAGEM' });
  });
});
