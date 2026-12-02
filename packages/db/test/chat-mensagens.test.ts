import { CHAT_PRAZO_MS } from '@npac/shared/chat';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { appDb, closeTestConnections, ownerSql, resetTestDb } from '../src/testing.js';
import { withUser } from '../src/with-user.js';

// NPAC-102, Parte 1 (Gabriel, 02/12/2026, "1A, 2A, 3B"): editar e apagar a própria mensagem do Chat por
// 48 horas; Head e Diretoria apagam qualquer uma do Geral. Só por `chat_editar` e `chat_apagar`.
const BANCO = 'npac_test_chat_mensagens';
const owner = ownerSql(BANCO);
const db = appDb(BANCO);

let geral: string;
let dm: string;
let lead: string;

const como = <T extends Record<string, unknown>>(id: string, s: ReturnType<typeof sql>) =>
  withUser(db, id, async (tx) => [...(await tx.execute<T>(s))]);
/** Código do Postgres (`P0002` não achou, `P0001` regra) e a mensagem do erro. */
const erro = (p: Promise<unknown>) =>
  p.then(
    () => 'sem erro',
    (e: Error & { cause?: Error & { code?: string } }) =>
      `${e.cause?.code ?? ''} ${e.cause?.message ?? e.message}`,
  );
const NAO_ACHOU = /^P0002 /;
const PRAZO = 'P0001 CHAT_PRAZO';

/** Mensagem de `autor` enviada há `horas`. */
async function mensagem(canal: string, autor: string, horas = 0, body = 'oi', leadId?: string) {
  const [m] = await owner<{ id: string }[]>`
    insert into chat_messages (channel_id, author_id, body, lead_id, created_at)
    values (${canal}, ${autor}, ${body}, ${leadId ?? null}, now() - ${`${horas} hours`}::interval)
    returning id`;
  return m!.id;
}
const editar = (quem: string, id: string, corpo: string, leadId: string | null = null) =>
  como<{ rev: string }>(
    quem,
    sql`select chat_editar(${id}, ${corpo}, ${leadId}::uuid) as rev`,
  ).then((r) => Number(r[0]!.rev));
const apagar = (quem: string, id: string) =>
  como<{ rev: string }>(quem, sql`select chat_apagar(${id}) as rev`).then((r) => Number(r[0]!.rev));
const linha = async (id: string) => {
  const [m] = await owner<
    {
      body: string;
      lead_id: string | null;
      edited_at: Date | null;
      deleted_at: Date | null;
      rev: string;
    }[]
  >`select body, lead_id, edited_at, deleted_at, rev from chat_messages where id = ${id}`;
  return m!;
};
const revDoCanal = async (id: string) =>
  Number((await owner<{ rev: string }[]>`select rev from chat_channels where id = ${id}`)[0]!.rev);

beforeAll(async () => {
  await resetTestDb(BANCO);
  await owner`
    insert into "user" (id, name, email, role, can_prospect, can_close, active) values
      ('u-dir', 'Diretor', 'dir@c.test', 'DIRETOR', false, false, true),
      ('u-ana', 'Ana', 'ana@c.test', 'HEAD', true, false, true),
      ('u-ale', 'Ale', 'ale@c.test', 'SDR', true, false, true),
      ('u-murilo', 'Murilo', 'murilo@c.test', 'SDR', true, false, true),
      ('u-old', 'Antigo', 'old@c.test', 'SDR', true, false, false)`;
  const [etapa] = await owner<{ id: string }[]>`
    insert into pipeline_stages (key, label, position) values ('SONDAGEM', 'Sondagem', 1)
    on conflict (key) do update set label = excluded.label returning id`;
  const [l] = await owner<{ id: string }[]>`
    insert into leads (name, income_band, source, tier, stage_id, sdr_id, created_by, instagram)
    values ('Lead do Ale', 'R8_15K', 'BIO', 'P1', ${etapa!.id}, 'u-ale', 'u-ale', 'lead_ale') returning id`;
  lead = l!.id;
  const [g] = await owner<{ id: string }[]>`select id from chat_channels where kind = 'GENERAL'`;
  geral = g!.id;
  const [d] = await como<{ id: string }>('u-ale', sql`select chat_open_dm('u-murilo') as id`);
  dm = d!.id;
});
afterAll(closeTestConnections);
beforeEach(async () => {
  await owner`truncate chat_messages`;
});

describe('prazo', () => {
  it('o do banco é o mesmo do shared (48 horas)', async () => {
    const [r] = await owner<
      { ms: string }[]
    >`select (extract(epoch from chat_prazo()) * 1000)::bigint as ms`;
    expect(Number(r!.ms)).toBe(CHAT_PRAZO_MS);
    expect(CHAT_PRAZO_MS).toBe(48 * 3_600_000);
  });
});

describe('editar', () => {
  it('quem escreveu troca o texto e a menção, e a mensagem fica marcada como editada', async () => {
    const id = await mensagem(geral, 'u-ale', 1, 'reunião às 15h');
    await editar('u-ale', id, 'reunião às 16h', lead);
    expect(await linha(id)).toMatchObject({
      body: 'reunião às 16h',
      lead_id: lead,
      edited_at: expect.any(Date),
      deleted_at: null,
    });
    await editar('u-ale', id, 'reunião às 17h');
    expect(await linha(id)).toMatchObject({ body: 'reunião às 17h', lead_id: null });
  });

  it('texto e menção iguais não mudam nada nem marcam editada', async () => {
    const id = await mensagem(geral, 'u-ale', 1, 'igual', lead);
    const antes = await revDoCanal(geral);
    expect(await editar('u-ale', id, 'igual', lead)).toBe(antes);
    expect(await linha(id)).toMatchObject({ edited_at: null, rev: '0' });
    expect(await revDoCanal(geral)).toBe(antes);
  });

  it('ninguém edita a mensagem de outra pessoa, nem a liderança no Geral', async () => {
    const id = await mensagem(geral, 'u-ale', 0, 'minha');
    for (const u of ['u-murilo', 'u-ana', 'u-dir', 'u-old'])
      expect(await erro(editar(u, id, 'mexida')), u).toMatch(NAO_ACHOU);
    expect((await linha(id)).body).toBe('minha');
  });

  it('47h59 ainda passa; 48h01 não', async () => {
    const dentro = await mensagem(geral, 'u-ale', 47.98);
    const fora = await mensagem(geral, 'u-ale', 48.02);
    await editar('u-ale', dentro, 'ok');
    expect(await erro(editar('u-ale', fora, 'tarde'))).toBe(PRAZO);
    expect(await linha(fora)).toMatchObject({ body: 'oi', edited_at: null });
  });

  it('editar não renova o prazo', async () => {
    const id = await mensagem(geral, 'u-ale', 47);
    await editar('u-ale', id, 'uma vez');
    await owner`update chat_messages set created_at = created_at - interval '2 hours' where id = ${id}`;
    expect(await erro(editar('u-ale', id, 'de novo'))).toBe(PRAZO);
  });

  it('texto vazio ou com mais de 2000 caracteres é recusado pelo banco', async () => {
    const id = await mensagem(geral, 'u-ale');
    for (const corpo of ['', 'x'.repeat(2001)])
      expect(await erro(editar('u-ale', id, corpo))).toMatch(/chat_body_length/);
  });

  it('lead que não existe ou foi excluído é recusado; o que já estava na mensagem continua valendo', async () => {
    const id = await mensagem(geral, 'u-ale', 0, 'oi', lead);
    expect(await erro(editar('u-ale', id, 'oi', '00000000-0000-4000-8000-000000000000'))).toMatch(
      /^22023 /,
    );
    await owner`update leads set deleted_at = now() where id = ${lead}`;
    try {
      await editar('u-ale', id, 'texto novo', lead);
      expect(await linha(id)).toMatchObject({ body: 'texto novo', lead_id: lead });
      const outra = await mensagem(geral, 'u-ale');
      expect(await erro(editar('u-ale', outra, 'oi', lead))).toMatch(/^22023 /);
    } finally {
      await owner`update leads set deleted_at = null where id = ${lead}`;
    }
  });
});

describe('apagar', () => {
  it('quem escreveu apaga: o texto e a menção saem do banco, fica só a linha vazia', async () => {
    const id = await mensagem(geral, 'u-ale', 2, 'telefone errado', lead);
    await apagar('u-ale', id);
    expect(await linha(id)).toMatchObject({
      body: '',
      lead_id: null,
      deleted_at: expect.any(Date),
    });
  });

  it('a apagada não se edita nem se apaga de novo', async () => {
    const id = await mensagem(geral, 'u-ale');
    await apagar('u-ale', id);
    expect(await erro(editar('u-ale', id, 'volta'))).toMatch(NAO_ACHOU);
    expect(await erro(apagar('u-ale', id))).toMatch(NAO_ACHOU);
  });

  it('depois de 48 horas quem escreveu não apaga mais', async () => {
    const id = await mensagem(dm, 'u-ale', 48.02);
    expect(await erro(apagar('u-ale', id))).toBe(PRAZO);
    expect((await linha(id)).body).toBe('oi');
  });

  it('Head e Diretoria apagam qualquer mensagem do Geral, a qualquer momento (3B)', async () => {
    for (const u of ['u-ana', 'u-dir']) {
      const antiga = await mensagem(geral, 'u-ale', 900);
      await apagar(u, antiga);
      expect((await linha(antiga)).deleted_at, u).not.toBeNull();
    }
    const propria = await mensagem(geral, 'u-ana', 900);
    await apagar('u-ana', propria);
    expect((await linha(propria)).deleted_at).not.toBeNull();
  });

  it('o resto da equipe não apaga a mensagem dos outros', async () => {
    const id = await mensagem(geral, 'u-ale');
    for (const u of ['u-murilo', 'u-old']) expect(await erro(apagar(u, id)), u).toMatch(NAO_ACHOU);
  });

  it('na conversa privada só quem escreveu: nem a outra pessoa, nem a liderança', async () => {
    const id = await mensagem(dm, 'u-ale');
    for (const u of ['u-murilo', 'u-ana', 'u-dir', 'u-old']) {
      expect(await erro(apagar(u, id)), u).toMatch(NAO_ACHOU);
      expect(await erro(editar(u, id, 'x')), u).toMatch(NAO_ACHOU);
    }
    expect((await linha(id)).body).toBe('oi');
  });

  it('a liderança na própria conversa privada segue o prazo', async () => {
    const [d] = await como<{ id: string }>('u-ana', sql`select chat_open_dm('u-ale') as id`);
    expect(await erro(apagar('u-ana', await mensagem(d!.id, 'u-ana', 49)))).toBe(PRAZO);
    expect(await erro(apagar('u-ana', await mensagem(d!.id, 'u-ale')))).toMatch(NAO_ACHOU);
  });
});

describe('número da mudança (rev)', () => {
  it('sobe 1 por edição ou exclusão na conversa; mensagem nova e outras conversas não mexem', async () => {
    const [g0, d0] = [await revDoCanal(geral), await revDoCanal(dm)];
    const a = await mensagem(geral, 'u-ale');
    const b = await mensagem(geral, 'u-ale');
    expect(await revDoCanal(geral)).toBe(g0);
    expect(await editar('u-ale', a, 'um')).toBe(g0 + 1);
    expect(await apagar('u-ale', b)).toBe(g0 + 2);
    expect(Number((await linha(a)).rev)).toBe(g0 + 1);
    expect(Number((await linha(b)).rev)).toBe(g0 + 2);
    expect(await revDoCanal(geral)).toBe(g0 + 2);
    expect(await revDoCanal(dm)).toBe(d0);
  });

  it('edições ao mesmo tempo recebem números diferentes, em sequência', async () => {
    const antes = await revDoCanal(geral);
    const ids = await Promise.all(
      ['u-ale', 'u-murilo', 'u-ale', 'u-murilo'].map((u) => mensagem(geral, u)),
    );
    const revs = await Promise.all(
      ids.map((id, i) => editar(i % 2 ? 'u-murilo' : 'u-ale', id, `texto ${i}`)),
    );
    expect([...revs].sort((a, b) => a - b)).toEqual([1, 2, 3, 4].map((n) => antes + n));
    for (const [i, id] of ids.entries()) expect(Number((await linha(id)).rev)).toBe(revs[i]);
  });
});

describe('acesso direto', () => {
  it('a aplicação continua sem UPDATE nem DELETE em mensagens e conversas', async () => {
    const id = await mensagem(geral, 'u-ale');
    for (const s of [
      sql`update chat_messages set body = 'x' where id = ${id}`,
      sql`delete from chat_messages where id = ${id}`,
      sql`update chat_channels set rev = rev + 1`,
    ])
      expect(await erro(como('u-ale', s))).toMatch(/permission denied/);
  });

  it('sem pessoa na sessão, as funções não acham a mensagem', async () => {
    const id = await mensagem(geral, 'u-ale');
    expect(await erro(apagar('', id))).toMatch(NAO_ACHOU);
  });

  it('ninguém envia mensagem já apagada, editada ou com número de mudança', async () => {
    for (const [col, v] of [
      ['deleted_at', 'now()'],
      ['edited_at', 'now()'],
      ['rev', '9'],
    ] as const)
      expect(
        await erro(
          como(
            'u-ale',
            sql.raw(
              `insert into chat_messages (channel_id, author_id, body, ${col}) values ('${geral}', 'u-ale', 'oi', ${v})`,
            ),
          ),
        ),
        col,
      ).toMatch(/row-level security|check constraint/);
  });
});

describe('LGPD', () => {
  it('a eliminação do lead troca o texto das mensagens que o mencionam e não quebra com uma apagada', async () => {
    const viva = await mensagem(geral, 'u-ale', 0, 'fala com a Maria', lead);
    const editada = await mensagem(geral, 'u-ale', 0, 'ligar hoje', lead);
    const apagada = await mensagem(geral, 'u-ale', 0, 'dado pessoal', lead);
    await editar('u-ale', editada, 'ligar amanhã para a Maria', lead);
    await apagar('u-ale', apagada);
    await owner`update leads set deleted_at = now() where id = ${lead}`;
    const [r] = await como<{ ok: boolean }>(
      'u-ana',
      sql`select lgpd_anonymize_lead(${lead}::uuid) as ok`,
    );
    expect(r!.ok).toBe(true);
    for (const id of [viva, editada])
      expect((await linha(id)).body).toBe('[mensagem removida a pedido do titular]');
    expect(await linha(apagada)).toMatchObject({ body: '', lead_id: null });
  });
});
