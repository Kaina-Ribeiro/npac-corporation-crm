import {
  BadRequestException,
  PayloadTooLargeException,
  UnsupportedMediaTypeException,
} from '@nestjs/common';
import type { FastifyRequest } from 'fastify';
import { farejar, semMetadados } from '../common/media/media-sniff.js';
import { LIMITE_ARQUIVO } from '../common/media/media-store.js';

/** A miniatura da conversa (WebP ou JPEG de até 800 px) passa longe disso. */
export const LIMITE_MINI = 512 * 1024;

export type ArquivoDoChat = {
  tipo: 'FOTO' | 'PDF';
  mime: string;
  dados: Buffer;
  mini: Buffer | null;
};

const GRANDE = 'O arquivo passou de 20 MB.';
const VIDEO = 'Vídeo vai pelo link do Google Drive. Cole o link na mensagem.';
const OUTRO = 'Esse arquivo não dá para enviar. Mande foto ou PDF.';

/** HEIC e AVIF usam o mesmo invólucro do MP4 (`ftyp`): são foto, não vídeo. */
const HEIF = /^(heic|heix|hevc|heim|heis|mif1|msf1|avif|avis)$/;

/**
 * O envio do Chat: campos de texto, `arquivo` (foto ou PDF, até 20 MB) e `mini` (miniatura da foto). O tipo
 * vem dos bytes, nunca do nome nem do que o navegador diz, e a foto sai sem a localização.
 */
export async function lerEnvio(
  req: FastifyRequest,
): Promise<{ campos: Record<string, unknown>; arquivo: ArquivoDoChat }> {
  const campos: Record<string, unknown> = {};
  const recebidos: { arquivo?: Buffer; mini?: Buffer } = {};
  const partes = req.parts({
    limits: { fileSize: LIMITE_ARQUIVO, files: 2, fields: 8, fieldSize: 16 * 1024 },
  });
  for await (const p of partes) {
    if (p.type === 'field') {
      campos[p.fieldname] = p.value;
      continue;
    }
    const dados = await p.toBuffer().catch((e: { code?: string }) => {
      if (e.code === 'FST_REQ_FILE_TOO_LARGE') throw new PayloadTooLargeException(GRANDE);
      throw e;
    });
    if (p.fieldname !== 'arquivo' && p.fieldname !== 'mini')
      throw new BadRequestException('Envio inválido');
    recebidos[p.fieldname] = dados;
  }
  const { arquivo, mini } = recebidos;
  if (!arquivo) throw new BadRequestException('Envie um arquivo');
  const f = farejar(arquivo);
  if (!f || (f.tipo === 'VIDEO' && HEIF.test(arquivo.toString('latin1', 8, 12))))
    throw new UnsupportedMediaTypeException(OUTRO);
  if (f.tipo === 'VIDEO') throw new UnsupportedMediaTypeException(VIDEO);
  const m = mini && farejar(mini);
  if (mini && (f.tipo !== 'FOTO' || m?.tipo !== 'FOTO' || mini.length > LIMITE_MINI))
    throw new BadRequestException('Envio inválido');
  return {
    campos,
    arquivo: {
      tipo: f.tipo,
      mime: f.mime,
      dados: semMetadados(arquivo, f.mime),
      mini: mini && m ? semMetadados(mini, m.mime) : null,
    },
  };
}

const EXTENSOES: Record<string, string[]> = {
  'image/jpeg': ['.jpg', '.jpeg'],
  'image/png': ['.png'],
  'image/webp': ['.webp'],
  'application/pdf': ['.pdf'],
};
const CONHECIDA = /\.(jpe?g|png|webp|heic|heif|avif|gif|bmp|tiff?|pdf)$/i;
const NOME_MAX = 200;

/** Nome para baixar: sem pasta nem letra invisível, até 200 letras e com a extensão do que o arquivo é. */
export function nomeDoArquivo(nome: string | undefined, mime: string): string {
  const limpo = (nome ?? '').split(/[/\\]/).at(-1)!.replace(/\p{C}/gu, '').trim();
  const tem = CONHECIDA.exec(limpo)?.[0] ?? '';
  const base = limpo.slice(0, limpo.length - tem.length).trim();
  const certas = EXTENSOES[mime]!;
  const ext = certas.includes(tem.toLowerCase()) ? tem : certas[0]!;
  const texto = base || (mime === 'application/pdf' ? 'arquivo' : 'foto');
  return `${[...texto].slice(0, NOME_MAX - ext.length).join('')}${ext}`;
}

/** `Content-Disposition` com o nome em UTF-8 (RFC 5987): aspas e acento não quebram o cabeçalho. */
export const disposicao = (como: 'inline' | 'attachment', nome: string) =>
  `${como}; filename*=UTF-8''${encodeURIComponent(nome).replace(
    /['()*!]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
  )}`;
