import { BadRequestException, ForbiddenException, Inject, Injectable } from '@nestjs/common';
import { withUser, type Db, type Tx } from '@npac/db';
import {
  isLeader,
  spDayRange,
  TIER_BY_INCOME_BAND,
  type AuthUser,
  type LeadSource,
} from '@npac/shared';
import {
  lerListaDeLeads,
  PREVIA_DESCRICAO_MAX,
  type LinhaDaPrevia,
  type LinhaImportacao,
  type ListaDeLeads,
  type PreviaImportacao,
  type ResultadoImportacao,
} from '@npac/shared/leads-importacao';
import { sql } from 'drizzle-orm';
import { AuditService } from '../audit/audit.service.js';
import { FieldCrypto } from '../common/crypto/field-crypto.js';
import { DB } from '../common/db/db.module.js';
import { recordActivity } from './activity.js';
import { LeadsRepository } from './leads.repository.js';
import type { RequestMeta } from './leads.service.js';

/** Texto da lista; a rota aceita o corpo até 6 MB (`app.setup.ts`). */
export const IMPORT_TEXTO_MAX = 5 * 1024 * 1024;

export type PedidoImportacao = {
  texto: string;
  sdrId?: string;
  source: LeadSource;
  sourceOther?: string;
};

/**
 * Importar leads em lote (NPAC-94, Igor 01/12/2026: "1C, 2A, 3A, 4A, 5A, 6B"). A lista vem como texto (o CSV da
 * planilha; o .xlsx a tela manda convertido); a leitura e as regras de cada linha são as do shared (`lerListaDeLeads`).
 * Nada de contato em log ou auditoria.
 */
@Injectable()
export class LeadImportService {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly crypto: FieldCrypto,
    private readonly repo: LeadsRepository,
    private readonly audit: AuditService,
  ) {}

  /** Prévia: o que é novo, o que já está no CRM e o que tem erro. Não grava nada. */
  async preview(u: AuthUser, texto: string): Promise<PreviaImportacao> {
    const lista = this.ler(texto);
    const validas = lista.linhas.filter((l) => l.erros.length === 0);
    const tomadas = await withUser(this.db, u.id, (tx) => this.jaNoCrm(tx, validas));

    const linhas = lista.linhas.map((l): LinhaDaPrevia => ({
      ...l,
      descricao:
        l.descricao && l.descricao.length > PREVIA_DESCRICAO_MAX
          ? `${l.descricao.slice(0, PREVIA_DESCRICAO_MAX)}…`
          : l.descricao,
      situacao: l.erros.length ? 'ERRO' : tomadas.has(l.linha) ? 'JA_NO_CRM' : 'NOVO',
    }));
    const conta = (s: LinhaDaPrevia['situacao']) => linhas.filter((l) => l.situacao === s).length;
    return {
      semTitulos: lista.semTitulos,
      colunas: lista.colunas,
      colunasIgnoradas: lista.colunasIgnoradas,
      total: linhas.length,
      novos: conta('NOVO'),
      jaNoCrm: conta('JA_NO_CRM'),
      comErro: conta('ERRO'),
      linhas,
    };
  }

  /**
   * Importar: refaz a leitura e a conferência dentro da transação (com o lock de cada contato, na mesma ordem do
   * cadastro) e grava só os novos, em Criando Relacionamento, com a origem escolhida (3A) e o próximo contato às 23:59
   * de hoje, para aparecerem no Hoje do SDR o dia todo (5A). O histórico registra `lead.imported`, que não gera aviso: a
   * liderança importar 500 leads para um SDR não vira 500 pushes.
   */
  async importar(
    u: AuthUser,
    pedido: PedidoImportacao,
    meta: RequestMeta,
  ): Promise<ResultadoImportacao> {
    if (pedido.source === 'OUTRO' && !pedido.sourceOther?.trim()) {
      throw new BadRequestException('Escreva qual é a origem');
    }
    const sdrId = this.dono(u, pedido.sdrId);
    const lista = this.ler(pedido.texto);
    const validas = lista.linhas.filter((l) => l.erros.length === 0);
    const proximoContato = new Date(spDayRange(new Date()).end.getTime() - 60_000);

    const resultado = await withUser(this.db, u.id, async (tx) => {
      if (isLeader(u.role) && !(await this.repo.activeUserFlags(tx, sdrId))?.canProspect) {
        throw new BadRequestException('O responsável precisa ser um SDR ativo que prospecta');
      }
      // Os mesmos locks do cadastro (`phone:`, `instagram:`, `email:`), em ordem: um cadastro ao mesmo tempo espera.
      const chaves = [...new Set(validas.flatMap((l) => this.chaves(l)))].sort();
      if (chaves.length) {
        await tx.execute(
          sql`select pg_advisory_xact_lock(hashtextextended(k, 0)) from unnest(${sql.param(chaves)}::text[]) as k order by k`,
        );
      }
      const tomadas = await this.jaNoCrm(tx, validas);
      const stageId = await this.repo.stageId(tx, 'SONDAGEM');
      if (!stageId) throw new BadRequestException('Etapa inexistente');
      const criadas = new Set<number>();
      for (const l of validas) {
        if (tomadas.has(l.linha)) continue;
        const id = await this.repo.insert(tx, {
          name: l.nome,
          phoneEnc: l.telefone ? this.crypto.encrypt(l.telefone) : null,
          phoneBidx: l.telefone ? this.crypto.blindIndex(l.telefone) : null,
          instagram: l.instagram,
          emailEnc: l.email ? this.crypto.encrypt(l.email) : null,
          emailBidx: l.email ? this.crypto.blindIndex(l.email) : null,
          incomeBand: l.renda,
          source: pedido.source,
          sourceOther: pedido.source === 'OUTRO' ? pedido.sourceOther!.trim() : null,
          // O gatilho do banco garante o mesmo perfil; aqui só preenche a coluna obrigatória.
          tier: TIER_BY_INCOME_BAND[l.renda],
          stageId,
          sdrId,
          summary: l.descricao,
          nextContactAt: proximoContato,
          createdBy: u.id,
        });
        await recordActivity(tx, u, id, 'lead.imported', [], undefined, meta);
        criadas.add(l.linha);
      }
      return { criadas, tomadas };
    });

    const linhas = lista.linhas.map((l) => ({
      linha: l.linha,
      nome: l.nome,
      situacao: l.erros.length
        ? ('ERRO' as const)
        : resultado.criadas.has(l.linha)
          ? ('CRIADO' as const)
          : ('JA_NO_CRM' as const),
      erros: l.erros,
    }));
    const conta = (s: (typeof linhas)[number]['situacao']) =>
      linhas.filter((l) => l.situacao === s).length;
    const total = { criados: conta('CRIADO'), jaNoCrm: conta('JA_NO_CRM'), comErro: conta('ERRO') };
    // Só as contagens: nem nome nem contato na auditoria.
    await this.audit.record({
      actorId: u.id,
      action: 'lead.import',
      entityType: 'lead',
      data: total,
    });
    return { ...total, linhas };
  }

  /** Dono dos leads: a liderança escolhe; o SDR importa só para si (1C, as regras do cadastro). */
  private dono(u: AuthUser, pedido: string | undefined): string {
    if (isLeader(u.role)) {
      if (!pedido) throw new BadRequestException('Escolha o SDR responsável');
      return pedido;
    }
    if (pedido && pedido !== u.id) {
      throw new ForbiddenException('SDR só importa leads em nome próprio');
    }
    return u.id;
  }

  private ler(texto: string): ListaDeLeads {
    if (texto.length > IMPORT_TEXTO_MAX) {
      throw new BadRequestException('A lista passa de 5 MB. Divida em partes.');
    }
    const lista = lerListaDeLeads(texto);
    if (!lista.ok) throw new BadRequestException(lista.erro);
    return lista;
  }

  private chaves(l: LinhaImportacao): string[] {
    return [
      l.telefone && `phone:${this.crypto.blindIndex(l.telefone)}`,
      l.instagram && `instagram:${l.instagram}`,
      l.email && `email:${this.crypto.blindIndex(l.email)}`,
    ].filter((c): c is string => Boolean(c));
  }

  /**
   * Linhas cujo telefone, Instagram ou e-mail já está num lead de qualquer SDR, numa consulta só. A função responde
   * só sim/não (SECURITY DEFINER, a mesma do cadastro): não revela de quem é o lead.
   */
  private async jaNoCrm(tx: Tx, linhas: LinhaImportacao[]): Promise<Set<number>> {
    if (linhas.length === 0) return new Set();
    const numeros = linhas.map((l) => l.linha);
    const telefones = linhas.map((l) => (l.telefone ? this.crypto.blindIndex(l.telefone) : null));
    const instagrams = linhas.map((l) => l.instagram);
    const emails = linhas.map((l) => (l.email ? this.crypto.blindIndex(l.email) : null));
    const rows = await tx.execute<{ n: number }>(sql`
      select t.n
        from unnest(${sql.param(numeros)}::int[], ${sql.param(telefones)}::text[],
                    ${sql.param(instagrams)}::text[], ${sql.param(emails)}::text[]) as t(n, b, i, e)
       where lead_contact_taken(t.b, t.i, t.e)`);
    return new Set(rows.map((r) => Number(r.n)));
  }
}
