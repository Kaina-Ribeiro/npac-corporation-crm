// Mensagens do Chat na tela (NPAC-102): quem pode o quê e como a página nova se junta ao que já está
// carregado. Só funções puras, sem 'use client' (testes em `e2e/chat-mensagem.spec.ts`).
import { CHAT_PRAZO_MS } from '@npac/shared/chat';
import type { TipoDoAnexo } from './chat-anexo';
import { hora } from './chat-format';

export type Anexo = {
  tipo: TipoDoAnexo;
  nome: string;
  bytes: number;
  /** Medidas da foto (nulas no PDF): o quadro já nasce do tamanho certo. */
  largura: number | null;
  altura: number | null;
};
export type Mensagem = {
  /** Negativo = envio desta tela, ainda sem ID do servidor. */
  id: number;
  authorId: string;
  authorName: string;
  body: string;
  createdAt: string;
  editedAt?: string | null;
  lead: { id: string; name: string | null } | null;
  anexo?: Anexo | null;
  // Só nos envios desta tela:
  indo?: boolean;
  /** Quanto do arquivo já subiu (0 a 1). */
  pct?: number;
  falhou?: boolean;
  /** Por que a API recusou; sem conexão, fica vazio. */
  motivo?: string;
  /** Miniatura que já está neste aparelho. */
  previa?: string;
};
/** Arquivo pronto para subir: a foto já reduzida, com a miniatura. */
export type ArquivoPronto = Anexo & { dados: Blob; mini: Blob | null; previa?: string };
/**
 * Mensagem enviada daqui que o servidor ainda não devolveu. Fica fora da página para trocar de conversa
 * não perder o envio. `requestKey`: "Tentar de novo" nunca manda a mesma mensagem duas vezes.
 */
export type Envio = {
  id: number;
  canal: string;
  requestKey: string;
  body: string;
  lead: Mensagem['lead'];
  createdAt: string;
  arquivo?: ArquivoPronto;
  pct?: number;
  falhou?: boolean;
  motivo?: string;
  /** Já gravado: o ID que a API devolveu (sai quando a mensagem de verdade chega). */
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

/** O texto da mensagem ou, sem ele, o que ela leva. */
export const rotulo = (m: Pick<Mensagem, 'body' | 'anexo'>) =>
  m.body || (m.anexo?.tipo === 'FOTO' ? 'Foto' : (m.anexo?.nome ?? ''));

/** A última mensagem da pessoa, se ainda dá para editar (seta para cima com o campo vazio). */
export function ultimaMinha(lista: Mensagem[], meId: string, agora: number) {
  const m = lista.filter((x) => x.authorId === meId).at(-1);
  return m && agora < prazo(m) ? m : undefined;
}

/**
 * A conversa com os envios desta tela no fim. O já gravado fica até a mensagem de verdade chegar, na
 * mesma troca: assim ela nunca some e volta.
 */
export function comEnvios(
  messages: Mensagem[],
  envios: Envio[],
  canal: string | null,
  meId: string,
): Mensagem[] {
  const meus = envios.filter((e) => e.canal === canal && !messages.some((m) => m.id === e.gravada));
  if (!meus.length) return messages;
  return [
    ...messages,
    ...meus.map(({ id, body, lead, createdAt, arquivo, pct, falhou, motivo, gravada }) => ({
      id,
      authorId: meId,
      authorName: 'Você',
      body,
      createdAt,
      lead,
      anexo: arquivo && {
        tipo: arquivo.tipo,
        nome: arquivo.nome,
        bytes: arquivo.bytes,
        largura: arquivo.largura,
        altura: arquivo.altura,
      },
      indo: !falhou && gravada === undefined,
      pct: arquivo && (pct ?? 0),
      falhou,
      motivo,
      previa: arquivo?.previa,
    })),
  ];
}

/** Os envios que a tela ainda precisa guardar: sai o gravado que a página já trouxe ou que foi apagado. */
export function sobram(
  envios: Envio[],
  page: Pick<PaginaDaApi, 'messages' | 'removed'>,
  canal: string,
): Envio[] {
  const ultima = page.messages.at(-1)?.id ?? 0;
  const ficam = envios.filter(
    (e) =>
      e.canal !== canal ||
      e.gravada === undefined ||
      (e.gravada > ultima && !page.removed?.includes(e.gravada)),
  );
  return ficam.length === envios.length ? envios : ficam;
}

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
          .filter((m) => m.id < primeira && !sairam.has(m.id))
          .map((m) => mudaram.get(m.id) ?? m)
      : [];
  return {
    canal,
    rev: page.rev,
    messages: [...antes, ...page.messages],
    hasMore: antes.length ? atual.hasMore : page.hasMore,
  };
}

/**
 * Mensagens anteriores em cima das que estão na tela. O número fica com o menor dos dois: se uma
 * mudança passou no meio, o próximo aviso ao vivo a busca.
 */
export function juntarAntigas(tela: Pagina, page: PaginaDaApi): Pagina {
  const primeira = tela.messages[0]?.id ?? Infinity;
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
