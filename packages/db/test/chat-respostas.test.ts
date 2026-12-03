import { CHAT_REACOES } from '@npac/shared/chat';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { appDb, closeTestConnections, ownerSql, resetTestDb } from '../src/testing.js';
import { withUser } from '../src/with-user.js';

// NPAC-102, Parte 3 (Gabriel, 02/12/2026, "5A"): responder uma mensagem da mesma conversa e reagir com uma das
// seis reações, uma por pessoa. A resposta guarda só o ID da original; a reação só muda por `chat_reagir`.
const BANCO = 'npac_test_chat_respostas';
const owner = ownerSql(BANCO);
const db = appDb(BANCO);

let geral: string;
let dm: string;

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

/** Mensagem gravada pela aplicação, como a pessoa. */
const enviar = async (quem: string, canal: string, resposta: string | null = null) =>
  (
    await como<{ id: string }>(
      quem,
      sql`insert into chat_messages (channel_id, author_id, body, reply_to_id)
        values (${canal}, ${quem}, 'oi', ${resposta}) returning id`,
    )
  )[0]!.id;
const reagir = async (quem: string, id: string, emoji: string | null) =>
  Number(
    (await como<{ rev: string }>(quem, sql`select chat_reagir(${id}, ${emoji}) as rev`))[0]!.rev,
  );
const apagar = (quem: string, id: string) => como(quem, sql`select chat_apagar(${id})`);
const linha = async (id: string) =>
  (
    await owner<
      {
        body: string;
        reply_to_id: string | null;
        reacoes: Record<string, string>;
        rev: string;
        edited_at: Date | null;
      }[]
    >`select body, reply_to_id, reacoes, rev, edited_at from chat_messages where id = ${id}`
  )[0]!;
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
  const [g] = await owner<{ id: string }[]>`select id from chat_channels where kind = 'GENERAL'`;
  geral = g!.id;
  const [d] = await como<{ id: string }>('u-ale', sql`select chat_open_dm('u-murilo') as id`);
  dm = d!.id;
});
afterAll(closeTestConnections);
beforeEach(async () => {
  await owner`truncate chat_messages`;
});

describe('responder', () => {
  it('guarda só o ID da original, da mesma conversa, sem prazo', async () => {
    const original = await enviar('u-ana', geral);
    await owner`update chat_messages set created_at = now() - interval '90 days' where id = ${original}`;
    const resposta = await enviar('u-ale', geral, original);
    expect((await linha(resposta)).reply_to_id).toBe(original);
    const naPrivada = await enviar('u-murilo', dm);
    expect((await linha(await enviar('u-ale', dm, naPrivada))).reply_to_id).toBe(naPrivada);
  });

  it('mensagem de outra conversa, apagada ou que não existe é recusada', async () => {
    const doGeral = await enviar('u-ana', geral);
    const daPrivada = await enviar('u-ale', dm);
    const apagada = await enviar('u-ale', geral);
    await apagar('u-ale', apagada);
    for (const [canal, original] of [
      [dm, doGeral],
      [geral, daPrivada],
      [geral, apagada],
      [geral, '999999999'],
    ] as const)
      expect(await erro(enviar('u-ale', canal, original)), original).toBe('P0001 CHAT_RESPOSTA');
  });

  it('apagar a original deixa a resposta de pé; apagar a resposta tira a ligação', async () => {
    const original = await enviar('u-ana', geral);
    const resposta = await enviar('u-ale', geral, original);
    await apagar('u-ana', original);
    expect(await linha(resposta)).toMatchObject({ body: 'oi', reply_to_id: original });
    await apagar('u-ale', resposta);
    expect(await linha(resposta)).toMatchObject({ body: '', reply_to_id: null });
  });
});

describe('reagir', () => {
  it('aceita as seis reações do desenho e nenhuma outra', async () => {
    expect(CHAT_REACOES).toEqual(['👍', '❤️', '😂', '🔥', '👏', '🎉']);
    const id = await enviar('u-ana', geral);
    for (const emoji of CHAT_REACOES) {
      await reagir('u-ale', id, emoji);
      expect((await linha(id)).reacoes).toEqual({ 'u-ale': emoji });
    }
    for (const emoji of ['😡', '', 'oi', '❤'])
      expect(await erro(reagir('u-ale', id, emoji)), emoji).toMatch(/chat_reacoes_ok/);
  });

  it('uma por pessoa: outra troca, a mesma não muda nada, nulo tira', async () => {
    const id = await enviar('u-ana', geral);
    const antes = await revDoCanal(geral);
    expect(await reagir('u-ale', id, '🔥')).toBe(antes + 1);
    expect(await reagir('u-murilo', id, '🔥')).toBe(antes + 2);
    expect(await reagir('u-ale', id, '👏')).toBe(antes + 3);
    expect(await reagir('u-ale', id, '👏')).toBe(antes + 3);
    expect((await linha(id)).reacoes).toEqual({ 'u-ale': '👏', 'u-murilo': '🔥' });
    expect(await reagir('u-ale', id, null)).toBe(antes + 4);
    expect(await reagir('u-ale', id, null)).toBe(antes + 4);
    expect(await linha(id)).toMatchObject({
      reacoes: { 'u-murilo': '🔥' },
      rev: String(antes + 4),
      edited_at: null,
    });
  });

  it('a própria mensagem e uma antiga também recebem', async () => {
    const id = await enviar('u-ale', geral);
    await owner`update chat_messages set created_at = now() - interval '90 days' where id = ${id}`;
    await reagir('u-ale', id, '🎉');
    expect((await linha(id)).reacoes).toEqual({ 'u-ale': '🎉' });
  });

  it('ao mesmo tempo ninguém perde a reação, e cada uma tem o seu número', async () => {
    const id = await enviar('u-ana', geral);
    const antes = await revDoCanal(geral);
    const revs = await Promise.all(
      ['u-dir', 'u-ana', 'u-ale', 'u-murilo'].map((u) => reagir(u, id, '👍')),
    );
    expect([...revs].sort((a, b) => a - b)).toEqual([1, 2, 3, 4].map((n) => antes + n));
    expect(Object.keys((await linha(id)).reacoes).sort()).toEqual([
      'u-ale',
      'u-ana',
      'u-dir',
      'u-murilo',
    ]);
  });

  it('quem não lê a conversa não acha a mensagem, nem a liderança', async () => {
    const id = await enviar('u-ale', dm);
    for (const u of ['u-ana', 'u-dir', 'u-old', ''])
      expect(await erro(reagir(u, id, '👍')), u).toMatch(NAO_ACHOU);
    await reagir('u-murilo', id, '👍');
    expect((await linha(id)).reacoes).toEqual({ 'u-murilo': '👍' });
  });

  it('apagar a mensagem leva as reações, e a apagada não recebe outra', async () => {
    const id = await enviar('u-ale', geral);
    await reagir('u-ana', id, '❤️');
    await apagar('u-ale', id);
    expect((await linha(id)).reacoes).toEqual({});
    expect(await erro(reagir('u-ana', id, '❤️'))).toMatch(NAO_ACHOU);
  });

  it('a mensagem nova nasce sem reação, e a aplicação não escreve nelas direto', async () => {
    const id = await enviar('u-ale', geral);
    expect(
      await erro(
        como(
          'u-ale',
          sql`insert into chat_messages (channel_id, author_id, body, reacoes)
            values (${geral}, 'u-ale', 'oi', '{"u-ana":"👍"}')`,
        ),
      ),
    ).toMatch(/row-level security/);
    expect(
      await erro(como('u-ale', sql`update chat_messages set reacoes = '{}' where id = ${id}`)),
    ).toMatch(/permission denied/);
  });
});
