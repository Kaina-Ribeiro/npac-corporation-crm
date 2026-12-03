/**
 * Chat (NPAC-102). Sem zod e sem importar nada: vai ao cliente por `@npac/shared/chat`, fora do barril
 * (o JS de `/leads` está no teto).
 */

/** Até quando dá para editar e apagar a própria mensagem, contado do envio (o mesmo de `chat_prazo()`). */
export const CHAT_PRAZO_MS = 48 * 60 * 60 * 1000;

/**
 * As seis reações (Parte 3, "5A"), na ordem em que aparecem. As mesmas do CHECK `chat_reacoes_ok` no banco:
 * mudou uma lista, mude a outra.
 */
export const CHAT_REACOES = ['👍', '❤️', '😂', '🔥', '👏', '🎉'] as const;
export type ChatReacao = (typeof CHAT_REACOES)[number];
