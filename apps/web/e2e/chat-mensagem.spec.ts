import { expect, test } from '@playwright/test';
import {
  juntarAntigas,
  juntarPagina,
  mudarMensagem,
  oQueDa,
  tirarMensagem,
  ultimaMinha,
  VAZIA,
  type Mensagem,
  type Pagina,
} from '../lib/chat-mensagem';

// Regras da tela do Chat (NPAC-102), sem navegador: quem pode o quê, o texto do prazo e como a página
// nova se junta ao que já está na tela.
const AGORA = Date.parse('2026-12-02T15:00:00-03:00');
const msg = (id: number, extra: Partial<Mensagem> = {}): Mensagem => ({
  id,
  authorId: 'ana',
  authorName: 'Ana',
  body: `msg ${id}`,
  createdAt: new Date(AGORA - 1_000_000 + id * 1000).toISOString(),
  editedAt: null,
  lead: null,
  ...extra,
});
const pagina = (ids: number[], rev = 1, hasMore = true): Pagina => ({
  canal: 'g',
  rev,
  hasMore,
  messages: ids.map((i) => msg(i)),
});
const ids = (p: Pagina) => p.messages.map((m) => m.id);

test.describe('o que dá para fazer com a mensagem', () => {
  const eu = { meId: 'ana', geral: true, lideranca: false };
  const enviada = (at: string) => msg(1, { createdAt: at });

  test('a própria, dentro das 48 horas: editar e apagar, com até quando', () => {
    expect(oQueDa(enviada('2026-12-02T09:24:00-03:00'), eu, AGORA)).toEqual({
      editar: true,
      apagar: true,
      nota: 'Dá para editar e apagar até 04/12 às 09:24.',
    });
  });

  test('a própria, depois do prazo: só copiar, e diz por quê', () => {
    expect(oQueDa(enviada('2026-11-30T14:59:00-03:00'), eu, AGORA)).toEqual({
      editar: false,
      apagar: false,
      nota: 'Passou de 48 horas: não dá mais para editar nem apagar.',
    });
    expect(oQueDa(enviada('2026-11-30T15:01:00-03:00'), eu, AGORA).editar).toBe(true);
  });

  test('a de outra pessoa: só copiar, sem nota', () => {
    const m = msg(1, { authorId: 'sonia' });
    expect(oQueDa(m, eu, AGORA)).toEqual({ editar: false, apagar: false, nota: '' });
  });

  test('Head e Diretoria apagam qualquer uma do Geral, e só do Geral (3B)', () => {
    const lider = { ...eu, lideranca: true };
    const antiga = msg(1, { authorId: 'sonia', createdAt: '2026-01-02T09:00:00-03:00' });
    expect(oQueDa(antiga, lider, AGORA)).toEqual({ editar: false, apagar: true, nota: '' });
    expect(oQueDa(antiga, { ...lider, geral: false }, AGORA).apagar).toBe(false);
    // A própria: apagar não tem prazo, editar tem.
    expect(oQueDa(enviada('2026-12-02T09:24:00-03:00'), lider, AGORA).nota).toBe(
      'Dá para editar até 04/12 às 09:24.',
    );
    expect(oQueDa(enviada('2026-11-20T09:24:00-03:00'), lider, AGORA)).toEqual({
      editar: false,
      apagar: true,
      nota: 'Passou de 48 horas: não dá mais para editar.',
    });
  });

  test('seta para cima: a última própria, se ainda está no prazo', () => {
    const lista = [msg(1), msg(2), msg(3, { authorId: 'sonia' })];
    expect(ultimaMinha(lista, 'ana', AGORA)?.id).toBe(2);
    expect(ultimaMinha(lista, 'igor', AGORA)).toBeUndefined();
    const velha = [msg(1, { createdAt: '2026-11-01T09:00:00-03:00' })];
    expect(ultimaMinha(velha, 'ana', AGORA)).toBeUndefined();
    // Rascunho ainda indo (id negativo) não se edita.
    expect(ultimaMinha([msg(1), msg(-5)], 'ana', AGORA)?.id).toBe(1);
  });
});

test.describe('juntar a página nova ao que está na tela', () => {
  test('mantém as antigas já carregadas e aplica o que mudou nelas', () => {
    const tela = pagina([1, 2, 3, 4, 5], 1, false);
    const nova = {
      ...pagina([4, 5, 6], 3),
      changed: [msg(2, { body: 'corrigida', editedAt: 'x' })],
      removed: [1],
      reset: false,
    };
    const r = juntarPagina(tela, nova, 'g');
    expect(ids(r)).toEqual([2, 3, 4, 5, 6]);
    expect(r.messages[0]).toMatchObject({ body: 'corrigida', editedAt: 'x' });
    // O "Ver mensagens anteriores" é do que já estava no topo da tela.
    expect(r).toMatchObject({ canal: 'g', rev: 3, hasMore: false });
  });

  test('a mensagem apagada que estava dentro da página some sozinha', () => {
    const r = juntarPagina(
      pagina([1, 2, 3], 1, false),
      { ...pagina([1, 3], 2, false), changed: [], removed: [2], reset: false },
      'g',
    );
    expect(ids(r)).toEqual([1, 3]);
  });

  test('mudança demais (reset) ou tudo numa página só: fica só a página nova', () => {
    const tela = pagina([1, 2, 3, 4], 1, false);
    const reset = { ...pagina([3, 4], 300), changed: [], removed: [], reset: true };
    expect(ids(juntarPagina(tela, reset, 'g'))).toEqual([3, 4]);
    expect(juntarPagina(tela, reset, 'g').hasMore).toBe(true);
    expect(ids(juntarPagina(tela, pagina([3, 4], 2, false), 'g'))).toEqual([3, 4]);
  });

  test('conversa em que tudo foi apagado fica vazia', () => {
    const r = juntarPagina(
      pagina([1, 2]),
      { ...pagina([], 3, false), changed: [], removed: [1, 2], reset: false },
      'g',
    );
    expect(r.messages).toEqual([]);
  });

  test('resposta atrasada não desfaz uma mudança que a tela já tem', () => {
    const tela = pagina([1, 2], 5);
    expect(juntarPagina(tela, pagina([1, 2, 3], 4), 'g')).toBe(tela);
  });

  test('de outra conversa, nada se mistura', () => {
    const r = juntarPagina(pagina([1, 2], 9), { ...pagina([7, 8], 1), canal: undefined }, 'dm');
    expect(ids(r)).toEqual([7, 8]);
    expect(r).toMatchObject({ canal: 'dm', rev: 1 });
  });

  test('o rascunho fica até a mensagem de verdade chegar; o que falhou fica', () => {
    const tela: Pagina = {
      ...pagina([1], 1, false),
      messages: [
        msg(1),
        msg(-10, { gravada: 2 }),
        msg(-11, { gravada: 9 }),
        msg(-12),
        msg(-13, { failed: true }),
      ],
    };
    expect(ids(juntarPagina(tela, pagina([1, 2], 1, false), 'g'))).toEqual([1, 2, -11, -12, -13]);
  });

  test('anteriores: entram em cima, sem repetir, e o número da tela fica com o menor', () => {
    const tela = pagina([5, 6], 7);
    const r = juntarAntigas(tela, pagina([3, 4, 5], 6, false));
    expect(ids(r)).toEqual([3, 4, 5, 6]);
    expect(r).toMatchObject({ rev: 6, hasMore: false });
    expect(juntarAntigas(tela, pagina([3], 9)).rev).toBe(7);
  });
});

test.describe('mudança feita aqui', () => {
  test('editar e apagar mudam só aquela mensagem e acertam o número', () => {
    const tela = pagina([1, 2, 3], 4);
    const editada = mudarMensagem(tela, 2, { body: 'nova', lead: null, editedAt: 'agora' }, 5);
    expect(editada.messages[1]).toMatchObject({ body: 'nova', editedAt: 'agora' });
    expect(editada.rev).toBe(5);
    const sem = tirarMensagem(editada, 2, 6);
    expect(ids(sem)).toEqual([1, 3]);
    expect(sem.rev).toBe(6);
  });

  test('se outra mudança passou no meio, o número fica, e o aviso ao vivo busca a outra', () => {
    const tela = pagina([1, 2], 4);
    expect(tirarMensagem(tela, 1, 6).rev).toBe(4);
    expect(tirarMensagem(VAZIA, 1, 1).rev).toBeUndefined();
  });
});
