import { BadRequestException, Inject, Injectable } from '@nestjs/common';
import { withUser, type Db, type Tx } from '@npac/db';
import type { AuthUser } from '@npac/shared';
import {
  lerListaDeLeads,
  PREVIA_DESCRICAO_MAX,
  type LinhaDaPrevia,
  type LinhaImportacao,
  type PreviaImportacao,
} from '@npac/shared/leads-importacao';
import { sql } from 'drizzle-orm';
import { FieldCrypto } from '../common/crypto/field-crypto.js';
import { DB } from '../common/db/db.module.js';

/** Texto da lista; a rota aceita o corpo até 6 MB (`app.setup.ts`). */
export const IMPORT_TEXTO_MAX = 5 * 1024 * 1024;

/**
 * Importar leads em lote (NPAC-94). A lista vem como texto (CSV da planilha ou células copiadas); a leitura e as regras
 * de cada linha são as do shared (`lerListaDeLeads`). Nada de contato em log ou auditoria.
 */
@Injectable()
export class LeadImportService {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly crypto: FieldCrypto,
  ) {}

  /** Prévia: o que é novo, o que já está no CRM e o que tem erro. Não grava nada. */
  async preview(u: AuthUser, texto: string): Promise<PreviaImportacao> {
    if (texto.length > IMPORT_TEXTO_MAX) {
      throw new BadRequestException('A lista passa de 5 MB. Divida em partes.');
    }
    const lista = lerListaDeLeads(texto);
    if (!lista.ok) throw new BadRequestException(lista.erro);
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
