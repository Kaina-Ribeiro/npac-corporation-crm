import { join } from 'node:path';
import { Global, Inject, Module, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import type { Db } from '@npac/db';
import { ENV, type Env } from '../../config/env.js';
import { DB } from '../db/db.module.js';
import { MEDIA_STORE, VolumeMediaStore, type MediaStore } from './media-store.js';
import { apagarPendentes } from './media-worker.js';

/** Arquivos fora do banco (`MEDIA_DIR`): as mídias do Acompanhamento e os anexos do Chat (NPAC-102). */
@Global()
@Module({
  providers: [
    {
      provide: MEDIA_STORE,
      inject: [ENV],
      // Fora de produção, sem MEDIA_DIR: pasta local ignorada pelo git.
      useFactory: (env: Env) =>
        new VolumeMediaStore(env.MEDIA_DIR ?? join(process.cwd(), '.media')),
    },
  ],
  exports: [MEDIA_STORE],
})
export class MediaModule implements OnModuleInit, OnModuleDestroy {
  private timer?: NodeJS.Timeout;

  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(MEDIA_STORE) private readonly store: MediaStore,
    @Inject(ENV) private readonly env: Env,
  ) {}

  /** Worker da fila de exclusão de mídia a cada minuto (nos testes roda sob demanda). */
  onModuleInit() {
    if (this.env.NODE_ENV === 'test') return;
    this.timer = setInterval(() => {
      void apagarPendentes(this.db, this.store).catch(() => {});
    }, 60_000);
    this.timer.unref();
  }
  onModuleDestroy() {
    clearInterval(this.timer);
  }
}
