'use client';
import { CHAT_SEM_ORIGINAL } from '@npac/shared/chat';
import type { Envio } from './chat-mensagem';

/** Erro de envio; `motivo` é a frase da API (sem conexão não há motivo a mostrar). */
export class EnvioFalhou extends Error {
  constructor(readonly motivo?: string) {
    super(motivo ?? 'Não enviada');
  }
}

/**
 * Sobe um arquivo do Chat. `XMLHttpRequest` porque é o único que conta quanto já subiu; `sinal` cancela.
 * A mensagem vai no corpo, nunca no endereço.
 */
export function enviarArquivo(
  { canal, requestKey, body, lead, reply, arquivo }: Envio,
  aoSubir: (pct: number) => void,
  sinal: AbortSignal,
): Promise<{ id: number }> {
  return new Promise((ok, falhou) => {
    if (sinal.aborted) return falhou(new EnvioFalhou());
    const a = arquivo!;
    const corpo = new FormData();
    // Os campos antes dos arquivos: a API lê na ordem.
    corpo.append('requestKey', requestKey);
    corpo.append('nome', a.nome);
    if (body) corpo.append('body', body);
    if (lead) corpo.append('leadId', lead.id);
    if (reply) corpo.append('replyToId', String(reply.id));
    if (a.largura && a.altura) {
      corpo.append('largura', String(a.largura));
      corpo.append('altura', String(a.altura));
    }
    corpo.append('arquivo', a.dados, 'arquivo');
    if (a.mini) corpo.append('mini', a.mini, 'mini');

    const xhr = new XMLHttpRequest();
    const cancelar = () => xhr.abort();
    sinal.addEventListener('abort', cancelar);
    xhr.upload.onprogress = (e) => e.lengthComputable && aoSubir(e.loaded / e.total);
    xhr.onload = () => {
      const r = xhr.response as { id?: number; message?: unknown } | null;
      if (xhr.status === 201 && r?.id) return ok({ id: r.id });
      if (xhr.status === 401) window.location.replace('/login');
      // As frases da API para o arquivo (tamanho, tipo, limite da hora) e para a resposta são para a pessoa ler.
      const dela =
        r?.message === CHAT_SEM_ORIGINAL ||
        ([413, 415, 429].includes(xhr.status) && typeof r?.message === 'string');
      falhou(new EnvioFalhou(dela ? (r!.message as string) : undefined));
    };
    xhr.onerror = xhr.onabort = () => falhou(new EnvioFalhou());
    xhr.onloadend = () => sinal.removeEventListener('abort', cancelar);
    xhr.open('POST', `/api/chat/channels/${canal}/anexos`);
    xhr.responseType = 'json';
    xhr.send(corpo);
  });
}
