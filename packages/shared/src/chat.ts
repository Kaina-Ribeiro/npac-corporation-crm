/**
 * Chat (NPAC-102). Sem zod: vai ao cliente por `@npac/shared/chat`, fora do barril (o JS de `/leads` está no
 * teto).
 */
import { partesDaMensagem } from './drive.js';

/** Até quando dá para editar e apagar a própria mensagem, contado do envio (o mesmo de `chat_prazo()`). */
export const CHAT_PRAZO_MS = 48 * 60 * 60 * 1000;

/**
 * As seis reações (Parte 3, "5A"), na ordem em que aparecem. As mesmas do CHECK `chat_reacoes_ok` no banco:
 * mudou uma lista, mude a outra.
 */
export const CHAT_REACOES = ['👍', '❤️', '😂', '🔥', '👏', '🎉'] as const;
export type ChatReacao = (typeof CHAT_REACOES)[number];

/** A original saiu antes de a resposta chegar: a API recusa com esta frase, e a tela manda de novo sem a citação. */
export const CHAT_SEM_ORIGINAL = 'Essa mensagem foi apagada.';

/** O que a mensagem tem além do texto. */
export type ChatKind = 'FOTO' | 'PDF' | 'DRIVE';
const SEM_TEXTO: Record<ChatKind, string> = { FOTO: 'Foto', PDF: 'PDF', DRIVE: 'Google Drive' };
/** A prévia da lista e a citação cabem em 2 linhas no celular. */
const RESUMO = 120;

/** A mensagem numa linha: o começo do texto, sem o link do Drive, ou, sem texto, o que ela é. */
export function resumoDaMensagem(body: string, tipo: 'FOTO' | 'PDF' | null, semTexto = SEM_TEXTO) {
  const { partes, drive } = partesDaMensagem(body);
  const kind: ChatKind | null = tipo ?? (drive ? 'DRIVE' : null);
  const linha = partes
    .map((p) => ('link' in p ? p.link : p.texto))
    .join('')
    .trim()
    .replace(/\s+/g, ' ');
  const text = linha || (kind ? semTexto[kind] : '');
  return { kind, text: text.length > RESUMO ? `${text.slice(0, RESUMO - 1).trimEnd()}…` : text };
}

/** Como a mensagem aparece quando alguém a responde: o PDF sem texto mostra o nome do arquivo. */
export const citacao = (body: string, anexo: { tipo: 'FOTO' | 'PDF'; nome: string } | null) =>
  resumoDaMensagem(body, anexo?.tipo ?? null, {
    ...SEM_TEXTO,
    PDF: anexo?.nome ?? SEM_TEXTO.PDF,
  });
