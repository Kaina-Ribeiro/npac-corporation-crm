import 'reflect-metadata';
import helmet from '@fastify/helmet';
import multipart from '@fastify/multipart';
import { NestFactory } from '@nestjs/core';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { Logger } from 'nestjs-pino';
import { AppModule } from './app.module.js';

/** Configuração comum (main e testes e2e): segurança, prefixo e no-store. */
export async function configureApp(app: NestFastifyApplication): Promise<void> {
  await app.register(helmet);
  // Upload de mídia do Acompanhamento: um arquivo por envio, até 20 MB (limite por rota).
  await app.register(multipart, { limits: { fileSize: 20 * 1024 * 1024, files: 1 } });
  app.setGlobalPrefix('api');
  // Importação do Acompanhamento aceita até 25 MB (R10); a lista de leads (NPAC-94), 6 MB (texto até 5 MB);
  // as demais rotas, o padrão (1 MB).
  app
    .getHttpAdapter()
    .getInstance()
    .addHook('onRoute', (route) => {
      if (/^\/api\/mentoria\/[^/]+\/importar(\/previa)?$/.test(route.url))
        route.bodyLimit = 25 * 1024 * 1024;
      else if (/^\/api\/leads\/import(\/preview|\/planilha)?$/.test(route.url))
        route.bodyLimit = 6 * 1024 * 1024;
    });
  // Respostas podem carregar dado pessoal: nada vai para cache. A rota que define o próprio
  // Cache-Control fica com ele (foto do perfil, com a versão na URL: NPAC-53).
  app
    .getHttpAdapter()
    .getInstance()
    .addHook('onSend', async (_req, reply) => {
      if (!reply.hasHeader('Cache-Control')) reply.header('Cache-Control', 'no-store');
    });
  app.enableShutdownHooks();
}

export async function createApp(opts: { logger?: false } = {}): Promise<NestFastifyApplication> {
  const app = await NestFactory.create<NestFastifyApplication>(
    AppModule,
    // Atrás do proxy (Caddy) o IP real vem do X-Forwarded-For.
    new FastifyAdapter({ trustProxy: process.env.TRUST_PROXY === 'true' }),
    { bufferLogs: opts.logger !== false, logger: opts.logger },
  );
  if (opts.logger !== false) app.useLogger(app.get(Logger));
  await configureApp(app);
  return app;
}
