/**
 * Chat (NPAC-102). Sem zod e sem importar nada: vai ao cliente por `@npac/shared/chat`, fora do barril
 * (o JS de `/leads` está no teto).
 */

/** Até quando dá para editar e apagar a própria mensagem, contado do envio (o mesmo de `chat_prazo()`). */
export const CHAT_PRAZO_MS = 48 * 60 * 60 * 1000;
