import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { appDb, closeTestConnections, ownerSql, resetTestDb } from '../src/testing.js';
import { withUser } from '../src/with-user.js';

// NPAC-102, Parte 2 (Gabriel, 02/12/2026): foto e PDF no Chat. O arquivo mora na própria mensagem (uma por
// arquivo); o binário fica no volume e sai dele pela fila de exclusão de mídia que já existe.
const BANCO = 'npac_test_chat_anexos';
const owner = ownerSql(BANCO);
const db = appDb(BANCO);

const FOTO = '11111111-1111-4111-8111-111111111111';
const MINI = '22222222-2222-4222-8222-222222222222';
const PDF = '33333333-3333-4333-8333-333333333333';
const PEDIDO = '44444444-4444-4444-8444-444444444444';
const LIMITE = 20 * 1024 * 1024;

let geral: string;
let dm: string;
let lead: string;

const como = <T extends Record<string, unknown>>(id: string, s: ReturnType<typeof sql>) =>
  withUser(db, id, async (tx) => [...(await tx.execute<T>(s))]);
const erro = (p: Promise<unknown>) =>
  p.then(
    () => 'sem erro',
    (e: Error & { code?: string; cause?: Error & { code?: string } }) =>
      `${e.cause?.code ?? e.code ?? ''} ${e.cause?.message ?? e.message}`,
  );

type Anexo = {
  body?: string;
  lead_id?: string | null;
  request_key?: string | null;
  deleted_at?: Date | null;
  anexo_tipo?: string | null;
  anexo_mime?: string | null;
  anexo_bytes?: number | null;
  anexo_nome?: string | null;
  anexo_largura?: number | null;
  anexo_altura?: number | null;
  anexo_chave?: string | null;
  anexo_chave_mini?: string | null;
};
const foto = (m: Anexo = {}): Anexo => ({
  body: '',
  anexo_tipo: 'FOTO',
  anexo_mime: 'image/webp',
  anexo_bytes: 900_000,
  anexo_nome: 'print.webp',
  anexo_largura: 1280,
  anexo_altura: 720,
  anexo_chave: FOTO,
  anexo_chave_mini: MINI,
  ...m,
});
const pdf = (m: Anexo = {}): Anexo => ({
  body: '',
  anexo_tipo: 'PDF',
  anexo_mime: 'application/pdf',
  anexo_bytes: 1_800_000,
  anexo_nome: 'Proposta “João”.pdf',
  anexo_chave: PDF,
  ...m,
});
const gravar = async (canal: string, autor: string, m: Anexo) => {
  const [r] = await owner<{ id: string }[]>`
    insert into chat_messages ${owner({ channel_id: canal, author_id: autor, body: 'oi', ...m })} returning id`;
  return r!.id;
};
const fila = async () =>
  (
    await owner<
      { chave_objeto: string }[]
    >`select chave_objeto from mentoria_midia_exclusao order by chave_objeto`
  ).map((r) => r.chave_objeto);
const linha = async (id: string) =>
  (
    await owner<
      (Anexo & { rev: string })[]
    >`select body, lead_id, deleted_at, rev, anexo_tipo, anexo_mime, anexo_bytes, anexo_nome, anexo_largura,
        anexo_altura, anexo_chave, anexo_chave_mini from chat_messages where id = ${id}`
  )[0]!;
const SEM_ANEXO = {
  anexo_tipo: null,
  anexo_mime: null,
  anexo_bytes: null,
  anexo_nome: null,
  anexo_largura: null,
  anexo_altura: null,
  anexo_chave: null,
  anexo_chave_mini: null,
};

beforeAll(async () => {
  await resetTestDb(BANCO);
  await owner`
    insert into "user" (id, name, email, role, can_prospect, can_close, active) values
      ('u-dir', 'Diretor', 'dir@c.test', 'DIRETOR', false, false, true),
      ('u-ana', 'Ana', 'ana@c.test', 'HEAD', true, false, true),
      ('u-ale', 'Ale', 'ale@c.test', 'SDR', true, false, true),
      ('u-murilo', 'Murilo', 'murilo@c.test', 'SDR', true, false, true)`;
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
  await owner`truncate chat_messages, mentoria_midia_exclusao`;
});

describe('o que cabe na mensagem', () => {
  it('foto e PDF valem sem texto e com texto', async () => {
    await gravar(geral, 'u-ale', foto());
    await gravar(geral, 'u-ale', foto({ body: 'olha o print', anexo_chave_mini: null }));
    await gravar(geral, 'u-ale', pdf());
    await gravar(geral, 'u-ale', pdf({ anexo_bytes: LIMITE }));
  });

  it('mensagem sem arquivo continua precisando de texto, e nenhuma passa de 2000 letras', async () => {
    expect(await erro(gravar(geral, 'u-ale', { body: '' }))).toMatch(/chat_body_length/);
    expect(await erro(gravar(geral, 'u-ale', foto({ body: 'x'.repeat(2001) })))).toMatch(
      /chat_body_length/,
    );
  });

  it('arquivo pela metade, com o tipo trocado ou grande demais é recusado', async () => {
    const recusados: [string, Anexo][] = [
      ['sem tipo', foto({ body: 'oi', anexo_tipo: null })],
      ['tipo desconhecido', foto({ anexo_tipo: 'VIDEO', anexo_mime: 'video/mp4' })],
      ['sem mime', foto({ anexo_mime: null })],
      ['sem tamanho', foto({ anexo_bytes: null })],
      ['sem nome', foto({ anexo_nome: null })],
      ['nome vazio', foto({ anexo_nome: '' })],
      ['nome comprido', foto({ anexo_nome: 'x'.repeat(201) })],
      ['sem chave', foto({ anexo_chave: null })],
      ['só a miniatura', { body: 'oi', anexo_chave_mini: MINI }],
      ['foto sem medidas', foto({ anexo_largura: null })],
      ['foto com medida zero', foto({ anexo_altura: 0 })],
      ['foto que diz ser PDF', foto({ anexo_mime: 'application/pdf' })],
      ['PDF que diz ser foto', pdf({ anexo_mime: 'image/png' })],
      ['PDF com miniatura', pdf({ anexo_chave_mini: MINI })],
      ['SVG', foto({ anexo_mime: 'image/svg+xml' })],
      ['tamanho zero', foto({ anexo_bytes: 0 })],
      ['acima de 20 MB', pdf({ anexo_bytes: LIMITE + 1 })],
    ];
    for (const [nome, m] of recusados)
      expect(await erro(gravar(geral, 'u-ale', m)), nome).toMatch(/chat_anexo_ok/);
  });
});

describe('quem vê', () => {
  it('no Geral a equipe ativa; na privada só as duas pessoas, nem a Diretoria', async () => {
    const g = await gravar(geral, 'u-ale', foto());
    const p = await gravar(dm, 'u-ale', pdf());
    const ve = async (quem: string, id: string) =>
      (await como(quem, sql`select anexo_chave from chat_messages where id = ${id}`)).length;
    for (const u of ['u-ale', 'u-murilo', 'u-ana', 'u-dir']) expect(await ve(u, g), u).toBe(1);
    for (const u of ['u-ale', 'u-murilo']) expect(await ve(u, p), u).toBe(1);
    for (const u of ['u-ana', 'u-dir']) expect(await ve(u, p), u).toBe(0);
  });

  it('a aplicação não troca nem tira o arquivo direto, e ninguém envia em nome de outro', async () => {
    const id = await gravar(geral, 'u-ale', foto());
    expect(
      await erro(
        como('u-ale', sql`update chat_messages set anexo_chave = ${PDF}::uuid where id = ${id}`),
      ),
    ).toMatch(/permission denied/);
    expect(
      await erro(
        como(
          'u-murilo',
          sql`insert into chat_messages (channel_id, author_id, body, anexo_tipo, anexo_mime, anexo_bytes,
                anexo_nome, anexo_chave)
              values (${geral}, 'u-ale', '', 'PDF', 'application/pdf', 10, 'a.pdf', ${PDF}::uuid)`,
        ),
      ),
    ).toMatch(/row-level security/);
  });
});

describe('"Tentar de novo" não duplica', () => {
  it('o mesmo pedido da mesma pessoa entra uma vez; o de outra pessoa é outro', async () => {
    await gravar(geral, 'u-ale', { request_key: PEDIDO });
    expect(await erro(gravar(dm, 'u-ale', { request_key: PEDIDO }))).toMatch(/^23505 /);
    await gravar(geral, 'u-murilo', { request_key: PEDIDO });
    await gravar(geral, 'u-ale', {});
    await gravar(geral, 'u-ale', {});
  });
});

describe('o arquivo sai de verdade', () => {
  it('apagar a mensagem tira o arquivo da linha e põe o arquivo e a miniatura na fila', async () => {
    const f = await gravar(geral, 'u-ale', foto({ body: 'telefone do lead', lead_id: lead }));
    const p = await gravar(geral, 'u-ale', pdf());
    await como('u-ale', sql`select chat_apagar(${f})`);
    expect(await linha(f)).toMatchObject({
      body: '',
      lead_id: null,
      deleted_at: expect.any(Date),
      ...SEM_ANEXO,
    });
    expect(await fila()).toEqual([FOTO, MINI]);
    await como('u-ana', sql`select chat_apagar(${p})`);
    expect(await fila()).toEqual([FOTO, MINI, PDF]);
  });

  it('a apagada nunca guarda arquivo', async () => {
    expect(
      await erro(gravar(geral, 'u-ale', foto({ deleted_at: new Date(), lead_id: null }))),
    ).toMatch(/chat_anexo_ok|chat_body_length/);
  });

  it('editar muda só o texto, que pode ficar vazio quando há arquivo', async () => {
    const id = await gravar(geral, 'u-ale', foto({ body: 'legenda' }));
    await como('u-ale', sql`select chat_editar(${id}, 'legenda nova', null)`);
    expect(await linha(id)).toMatchObject({ ...foto(), body: 'legenda nova' });
    await como('u-ale', sql`select chat_editar(${id}, '', null)`);
    expect(await linha(id)).toMatchObject({ ...foto(), body: '' });
    expect(await fila()).toEqual([]);
    const texto = await gravar(geral, 'u-ale', {});
    expect(await erro(como('u-ale', sql`select chat_editar(${texto}, '', null)`))).toMatch(
      /chat_body_length/,
    );
  });

  it('LGPD: a eliminação do lead leva os arquivos das mensagens que o mencionam', async () => {
    const com = await gravar(geral, 'u-ale', foto({ body: 'ficha da Maria', lead_id: lead }));
    const semTexto = await gravar(geral, 'u-ale', pdf({ lead_id: lead }));
    const outra = await gravar(
      geral,
      'u-ale',
      pdf({ anexo_chave: '55555555-5555-4555-8555-555555555555' }),
    );
    await owner`update leads set deleted_at = now() where id = ${lead}`;
    await como('u-ana', sql`select lgpd_anonymize_lead(${lead}::uuid)`);
    for (const id of [com, semTexto])
      expect(await linha(id)).toMatchObject({
        body: '[mensagem removida a pedido do titular]',
        ...SEM_ANEXO,
      });
    expect((await linha(outra)).anexo_tipo).toBe('PDF');
    expect(await fila()).toEqual([FOTO, MINI, PDF]);
  });

  it('linha apagada à mão no banco também manda o arquivo para a fila', async () => {
    await gravar(geral, 'u-ale', foto());
    await gravar(geral, 'u-ale', {});
    await owner`delete from chat_messages`;
    expect(await fila()).toEqual([FOTO, MINI]);
  });
});
