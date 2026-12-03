import {
  Controller,
  Get,
  Inject,
  NotFoundException,
  Param,
  PayloadTooLargeException,
  Post,
  Req,
  Res,
  StreamableFile,
} from '@nestjs/common';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { Can } from '../auth/can.decorator.js';
import { CurrentUser, type SessionUser } from '../auth/current-user.decorator.js';
import {
  FOLGA_MULTIPART,
  LIMITE_ARQUIVO,
  MEDIA_STORE,
  type MediaStore,
} from '../common/media/media-store.js';
import { entityId, validate } from '../common/validate.js';
import { farejar } from '../common/media/media-sniff.js';
import { disposicao, lerEnvio, LIMITE_MINI, nomeDoArquivo } from './chat-arquivo.js';
import { messageId } from './chat.controller.js';
import { ChatService, type Sent } from './chat.service.js';

const medida = z.coerce.number().int().min(1).max(20_000);
const envio = z
  .object({
    body: z.string().trim().max(2000).default(''),
    leadId: z.uuid().optional(),
    requestKey: z.uuid(),
    replyToId: z.coerce.number().int().positive().optional(),
    nome: z.string().max(2000).optional(),
    largura: medida.optional(),
    altura: medida.optional(),
  })
  .strict();
const envioDeFoto = envio.required({ largura: true, altura: true });

/**
 * Foto e PDF do Chat (NPAC-102, Parte 2): cada arquivo é uma mensagem, com ou sem texto. O arquivo fica no
 * volume com nome UUID; quem pode ver é quem lê a conversa (RLS de `chat_messages`).
 */
@Controller('chat')
@Can('chat:use')
export class ChatAnexosController {
  constructor(
    private readonly chat: ChatService,
    @Inject(MEDIA_STORE) private readonly store: MediaStore,
  ) {}

  @Post('channels/:id/anexos')
  async enviar(
    @CurrentUser() u: SessionUser,
    @Param('id') id: string,
    @Req() req: FastifyRequest,
  ): Promise<{ id: number }> {
    const canal = entityId(id);
    // Recusa antes de ler o corpo: tamanho declarado, conversa que a pessoa não lê e o limite da hora.
    if (Number(req.headers['content-length'] ?? 0) > LIMITE_ARQUIVO + LIMITE_MINI + FOLGA_MULTIPART)
      throw new PayloadTooLargeException('O arquivo passou de 20 MB.');
    await this.chat.podeAnexar(u, canal);
    const { campos, arquivo } = await lerEnvio(req);
    const foto = arquivo.tipo === 'FOTO';
    const { nome, largura, altura, ...mensagem } = validate(foto ? envioDeFoto : envio, campos);
    const chaves: string[] = [];
    let sent: Sent | undefined;
    try {
      const chave = await this.store.put(arquivo.dados);
      chaves.push(chave);
      const chaveMini = arquivo.mini ? await this.store.put(arquivo.mini) : null;
      if (chaveMini) chaves.push(chaveMini);
      sent = await this.chat.save(u, canal, {
        ...mensagem,
        anexo: {
          tipo: arquivo.tipo,
          mime: arquivo.mime,
          bytes: arquivo.dados.length,
          nome: nomeDoArquivo(nome, arquivo.mime),
          largura: foto ? largura! : null,
          altura: foto ? altura! : null,
          chave,
          chaveMini,
        },
      });
    } finally {
      // Recusado pelo banco ou já enviado antes ("Tentar de novo"): o arquivo novo não serve.
      if (!sent || sent.again) await Promise.all(chaves.map((c) => this.store.delete(c)));
    }
    await this.chat.announce(sent);
    return { id: sent.id };
  }

  @Get('anexos/:id')
  abrir(
    @CurrentUser() u: SessionUser,
    @Param('id') id: string,
    @Res({ passthrough: true }) res: FastifyReply,
  ) {
    return this.arquivo(u, id, res, false);
  }

  @Get('anexos/:id/mini')
  miniatura(
    @CurrentUser() u: SessionUser,
    @Param('id') id: string,
    @Res({ passthrough: true }) res: FastifyReply,
  ) {
    return this.arquivo(u, id, res, true);
  }

  /** Só fica no cache do aparelho de quem abriu, por um dia, e não serve a outra sessão (`Vary`). */
  private async arquivo(u: SessionUser, id: string, res: FastifyReply, mini: boolean) {
    const a = await this.chat.anexo(u, messageId(id));
    const pequena = mini ? a.chaveMini : null;
    const length = await this.store.size(pequena ?? a.chave).catch(() => null);
    if (length === null) throw new NotFoundException();
    const disposition = disposicao(a.tipo === 'FOTO' ? 'inline' : 'attachment', a.nome);
    res.header('Cache-Control', 'private, max-age=86400');
    res.header('Vary', 'Cookie');
    res.header('X-Content-Type-Options', 'nosniff');
    if (!pequena)
      return new StreamableFile(this.store.get(a.chave), { type: a.mime, length, disposition });
    // A miniatura pode ser de outro tipo (print em PNG, miniatura em WebP); é pequena, cabe na memória.
    const dados = Buffer.concat(await this.store.get(pequena).toArray());
    return new StreamableFile(dados, { type: farejar(dados)?.mime ?? a.mime, length, disposition });
  }
}
