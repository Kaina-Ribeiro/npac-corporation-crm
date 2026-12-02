// Mensagens do Chat na tela (NPAC-102): quem pode o quê e como a página nova se junta ao que já está
// carregado. Só funções puras, sem 'use client' (testes em `e2e/chat-mensagem.spec.ts`).
import { CHAT_PRAZO_MS } from '@npac/shared/chat';
import { hora } from './chat-format';

export type Mensagem = {
  /** Negativo = rascunho desta tela, ainda sem ID do servidor. */
  id: number;
  authorId: string;
  authorName: string;
  body: string;
  createdAt: string;
  editedAt?: string | null;
  lead: { id: string; name: string | null } | null;
  failed?: boolean;
  /** Rascunho já gravado: o ID que a API devolveu (sai quando a mensagem real chega). */
  gravada?: number;
};
/**
 * O que está na tela. `rev` = até que mudança (edição ou exclusão) da conversa ela está em dia: a
 * lista de conversas traz o número atual e a tela só rebusca quando ele é outro.
 */
export type Pagina = { canal?: string; rev?: number; messages: Mensagem[]; hasMore: boolean };
/** Resposta da API; com `?rev=`, também o que mudou fora da página. */
export type PaginaDaApi = Pagina & { changed?: Mensagem[]; removed?: number[]; reset?: boolean };

export const VAZIA: Pagina = { messages: [], hasMore: false };

/** "04/12 às 09:24", no horário de Brasília. */
const quando = (ms: number) => {
  const at = new Date(ms).toISOString();
  const dia = new Date(ms).toLocaleDateString('pt-BR', {
    timeZone: 'America/Sao_Paulo',
    day: '2-digit',
    month: '2-digit',
  });
  return `${dia} às ${hora(at)}`;
};
const prazo = (m: Mensagem) => Date.parse(m.createdAt) + CHAT_PRAZO_MS;

export type Quem = { meId: string; geral: boolean; lideranca: boolean };

/**
 * O que o menu da mensagem oferece. Quem escreveu edita e apaga por 48 horas (1A); Head e Diretoria
 * apagam qualquer mensagem do Geral, a qualquer momento (3B). Quem decide é o banco; aqui é a tela.
 */
export function oQueDa(m: Mensagem, { meId, geral, lideranca }: Quem, agora: number) {
  const minha = m.authorId === meId;
  const noPrazo = agora < prazo(m);
  const semPrazo = geral && lideranca;
  const editar = minha && noPrazo;
  return {
    editar,
    apagar: editar || semPrazo,
    nota: !minha
      ? ''
      : noPrazo
        ? `Dá para editar ${semPrazo ? '' : 'e apagar '}até ${quando(prazo(m))}.`
        : `Passou de 48 horas: não dá mais para editar${semPrazo ? '' : ' nem apagar'}.`,
  };
}

/** A última mensagem da pessoa, se ainda dá para editar (seta para cima com o campo vazio). */
export function ultimaMinha(lista: Mensagem[], meId: string, agora: number) {
  const m = lista.filter((x) => x.id > 0 && x.authorId === meId).at(-1);
  return m && agora < prazo(m) ? m : undefined;
}

/**
 * Rascunhos que ficam ao chegar a página do servidor: os que falharam, os que ainda estão indo e os
 * gravados que a página ainda não trouxe. Assim a mensagem enviada nunca some e volta.
 */
const rascunhosQueFicam = (tela: Mensagem[], page: Mensagem[]) =>
  tela.filter(
    (m) =>
      m.id < 0 && (m.failed || m.gravada === undefined || !page.some((p) => p.id === m.gravada)),
  );

/** A resposta é de antes de uma mudança que a tela já tem (chegou atrasada). */
export const atrasada = (tela: Pagina, page: PaginaDaApi, canal: string) =>
  tela.canal === canal && (page.rev ?? 0) < (tela.rev ?? 0);

/** Página mais nova (50) sobre a tela: as antigas já carregadas ficam, com o que mudou nelas. */
export function juntarPagina(tela: Pagina, page: PaginaDaApi, canal: string): Pagina {
  if (atrasada(tela, page, canal)) return tela;
  const atual = tela.canal === canal ? tela : VAZIA;
  const primeira = page.messages[0]?.id;
  const sairam = new Set(page.removed);
  const mudaram = new Map(page.changed?.map((m) => [m.id, m]));
  // Sem mais nada antes da página, o que a tela tinha antes dela foi apagado.
  const antes =
    primeira && page.hasMore && !page.reset
      ? atual.messages
          .filter((m) => m.id > 0 && m.id < primeira && !sairam.has(m.id))
          .map((m) => mudaram.get(m.id) ?? m)
      : [];
  return {
    canal,
    rev: page.rev,
    messages: [...antes, ...page.messages, ...rascunhosQueFicam(atual.messages, page.messages)],
    hasMore: antes.length ? atual.hasMore : page.hasMore,
  };
}

/**
 * Mensagens anteriores em cima das que estão na tela. O número fica com o menor dos dois: se uma
 * mudança passou no meio, o próximo aviso ao vivo a busca.
 */
export function juntarAntigas(tela: Pagina, page: PaginaDaApi): Pagina {
  const primeira = tela.messages.find((m) => m.id > 0)?.id ?? Infinity;
  return {
    ...tela,
    rev: Math.min(tela.rev ?? 0, page.rev ?? 0),
    messages: [...page.messages.filter((m) => m.id < primeira), ...tela.messages],
    hasMore: page.hasMore,
  };
}

/** Depois de mudar aqui: em dia só se a mudança é a seguinte à que a tela já tinha. */
const emDia = (tela: Pagina, rev: number) =>
  tela.rev !== undefined && rev === tela.rev + 1 ? rev : tela.rev;

export const mudarMensagem = (
  tela: Pagina,
  id: number,
  para: Pick<Mensagem, 'body' | 'lead' | 'editedAt'>,
  rev: number,
): Pagina => ({
  ...tela,
  rev: emDia(tela, rev),
  messages: tela.messages.map((m) => (m.id === id ? { ...m, ...para } : m)),
});

export const tirarMensagem = (tela: Pagina, id: number, rev: number): Pagina => ({
  ...tela,
  rev: emDia(tela, rev),
  messages: tela.messages.filter((m) => m.id !== id),
});
