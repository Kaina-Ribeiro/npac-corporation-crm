import { Module } from '@nestjs/common';
import { ENV, type Env } from '../config/env.js';
import { FichaService } from './ficha.service.js';
import { CronogramaImportacaoController } from './importacao/cronograma-importacao.controller.js';
import { CronogramaImportacaoService } from './importacao/cronograma-importacao.service.js';
import { ImportacaoController } from './importacao/importacao.controller.js';
import { ImportacaoService } from './importacao/importacao.service.js';
import { InscricoesController } from './inscricoes.controller.js';
import { InscricoesService } from './inscricoes.service.js';
import { MentoriaCrypto } from './mentoria-crypto.js';
import { MentoriaGuard } from './mentoria.guard.js';
import { MidiaController } from './midia.controller.js';
import { OnboardingController } from './onboarding.controller.js';
import { OnboardingService } from './onboarding.service.js';
import { PausaService } from './pausa.service.js';
import { PerfilGuard } from './perfil.guard.js';
import { PerfisController } from './perfis.controller.js';
import { PerfisService } from './perfis.service.js';
import { PlanoController } from './plano.controller.js';
import { PlanoService } from './plano.service.js';
import { CiclosController } from './ciclos.controller.js';
import { CiclosService } from './ciclos.service.js';
import {
  CronogramaBancoController,
  CronogramaController,
  CronogramaService,
} from './cronograma.controller.js';
import { CheckinsController } from './checkins.controller.js';
import { CheckinsService } from './checkins.service.js';
import { EvolucaoController } from './evolucao.controller.js';
import { EvolucaoLegado } from './evolucao-legado.js';
import { EvolucaoService } from './evolucao.service.js';
import { MetasController } from './metas.controller.js';
import { MetasService } from './metas.service.js';
import { ContatosController } from './contatos.controller.js';
import { PmesController, PmesService } from './pmes.controller.js';
import { EnviosController, EnviosService } from './envios.controller.js';
import { PmesCiclosController, PmesCiclosService } from './pmes-ciclos.controller.js';
import { FilaController, Pme1Controller } from './fila.controller.js';
import { FilaService } from './fila.service.js';
import { MensagensController, MensagensService } from './mensagens.controller.js';
import { AvisosRearme, AvisosScheduler } from './avisos.scheduler.js';
import { CarteiraController, CarteiraService, ExclusaoController } from './carteira.controller.js';
import { ExportacaoController, ExportacaoService } from './exportacao.controller.js';
import { MENTORIA_CLOCK, systemClock } from './relogio.js';
import { ReunioesController } from './reunioes.controller.js';
import { ReunioesService } from './reunioes.service.js';
import { RenovacoesController, RenovacoesService } from './renovacoes.controller.js';
import { InscricaoDaVenda } from './venda/inscricao-da-venda.js';

/** Acompanhamento de mentorados: base à parte do comercial, só Diretoria e Acompanhamento. */
@Module({
  controllers: [
    CronogramaController,
    CronogramaBancoController,
    PerfisController,
    InscricoesController,
    MidiaController,
    OnboardingController,
    ImportacaoController,
    CronogramaImportacaoController,
    PlanoController,
    ReunioesController,
    ContatosController,
    FilaController,
    Pme1Controller,
    MensagensController,
    ExportacaoController,
    ExclusaoController,
    CarteiraController,
    PmesController,
    CiclosController,
    MetasController,
    EvolucaoController,
    CheckinsController,
    PmesCiclosController,
    EnviosController,
    RenovacoesController,
  ],
  providers: [
    MentoriaGuard,
    PerfilGuard,
    PerfisService,
    PlanoService,
    PausaService,
    ReunioesService,
    InscricoesService,
    FichaService,
    OnboardingService,
    ImportacaoService,
    CronogramaImportacaoService,
    FilaService,
    MensagensService,
    AvisosScheduler,
    AvisosRearme,
    ExportacaoService,
    CarteiraService,
    PmesCiclosService,
    PmesService,
    CiclosService,
    MetasService,
    EvolucaoService,
    EvolucaoLegado,
    CheckinsService,
    CronogramaService,
    InscricaoDaVenda,
    EnviosService,
    RenovacoesService,
    { provide: MENTORIA_CLOCK, useValue: systemClock },
    {
      provide: MentoriaCrypto,
      inject: [ENV],
      useFactory: (env: Env) => new MentoriaCrypto(env.MENTORADO_ENCRYPTION_KEY),
    },
  ],
  // O comercial cria a inscrição pela venda e rearma os avisos depois do commit (NPAC-56).
  exports: [InscricaoDaVenda, AvisosScheduler],
})
export class MentoriaModule {}
