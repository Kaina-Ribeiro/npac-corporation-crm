import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  Patch,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { CHAT_REACOES } from '@npac/shared/chat';
import { z } from 'zod';
import { Can } from '../auth/can.decorator.js';
import { CurrentUser, type SessionUser } from '../auth/current-user.decorator.js';
import { entityId, validate } from '../common/validate.js';
import { ChatService } from './chat.service.js';

const message = z
  .object({
    body: z.string().trim().min(1).max(2000),
    leadId: z.uuid().optional(),
    requestKey: z.uuid().optional(),
    replyToId: z.number().int().positive().optional(),
  })
  .strict();
const reaction = z.object({ emoji: z.enum(CHAT_REACOES) }).strict();
/** A legenda do arquivo pode sair; quem diz que a mensagem de texto precisa de texto é o serviço. */
const edit = z.object({ body: z.string().trim().max(2000), leadId: z.uuid().nullable() }).strict();
const dm = z.object({ userId: z.string().min(1) }).strict();
const read = z.object({ lastReadId: z.number().int().nonnegative() }).strict();
const cursor = z.coerce.number().int().positive().optional();
const revision = z.coerce.number().int().nonnegative().optional();
/** ID de mensagem é um número inteiro; qualquer outra coisa é 404, como mensagem que não existe. */
export const messageId = (id: string) => {
  const r = z.coerce.number().int().positive().safeParse(id);
  if (!r.success) throw new NotFoundException();
  return r.data;
};

@Controller('chat')
@Can('chat:use')
export class ChatController {
  constructor(private readonly chat: ChatService) {}
  @Get('channels') channels(@CurrentUser() u: SessionUser) {
    return this.chat.channels(u);
  }
  @Get('users') users(@CurrentUser() u: SessionUser) {
    return this.chat.users(u);
  }
  @Post('dm') dm(@CurrentUser() u: SessionUser, @Body() body: unknown) {
    return this.chat.openDm(u, validate(dm, body).userId);
  }
  @Get('channels/:id/messages') messages(
    @CurrentUser() u: SessionUser,
    @Param('id') id: string,
    @Query('before') before?: string,
    @Query('rev') rev?: string,
  ) {
    return this.chat.messages(u, entityId(id), {
      before: validate(cursor, before),
      rev: validate(revision, rev),
    });
  }
  @Patch('messages/:id') edit(
    @CurrentUser() u: SessionUser,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return this.chat.edit(u, messageId(id), validate(edit, body));
  }
  @Delete('messages/:id') remove(@CurrentUser() u: SessionUser, @Param('id') id: string) {
    return this.chat.remove(u, messageId(id));
  }
  @Put('messages/:id/reaction') react(
    @CurrentUser() u: SessionUser,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return this.chat.react(u, messageId(id), validate(reaction, body).emoji);
  }
  @Delete('messages/:id/reaction') unreact(@CurrentUser() u: SessionUser, @Param('id') id: string) {
    return this.chat.react(u, messageId(id), null);
  }
  @Post('channels/:id/messages') send(
    @CurrentUser() u: SessionUser,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return this.chat.send(u, entityId(id), validate(message, body));
  }
  @Post('channels/:id/read') @HttpCode(200) read(
    @CurrentUser() u: SessionUser,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return this.chat.read(u, entityId(id), validate(read, body).lastReadId);
  }
}
