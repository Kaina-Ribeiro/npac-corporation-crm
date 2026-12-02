/**
 * Painel comercial (NPAC-97, 01/12/2026): as contas da planilha "CONTROLE COMERCIAL" do gestor,
 * calculadas das reuniões do CRM. Uma linha por reunião não cancelada, pela **data da reunião**.
 * Feita = a primeira realizada do lead (NPAC-83), dividida pela etapa atual dele em Ganho (Venda),
 * Agendou (Agendou Pagamento) e Perda (o resto): sempre `feitas = ganhos + perdas + agendou`.
 * Sem zod e sem importar nada: vai ao cliente por `@npac/shared/painel`, fora do barril (o JS de
 * `/leads` está no teto).
 */

/** Contagens de um recorte (o mês, um closer, uma origem). */
export type Contagem = {
  /** Todas as reuniões não canceladas do mês, também as que ainda vão acontecer. */
  marcadas: number;
  feitas: number;
  ganhos: number;
  perdas: number;
  agendou: number;
  reagendou: number;
  noShow: number;
};

export type PainelDTO = {
  /** 'AAAA-MM'. */
  mes: string;
  mesAnterior: string;
  resumo: { atual: Contagem; anterior: Contagem };
  porCloser: (Contagem & { id: string; name: string })[];
  /** `origem` = chave de `LEAD_SOURCE_LABELS`. */
  porOrigem: (Contagem & { origem: string })[];
  /** P0, P1, P2 e DESCOBRINDO, nesta ordem, sempre as quatro linhas. */
  porPerfil: { perfil: string; feitas: number; ganhos: number }[];
  /** Conferência: reuniões passadas sem resultado e realizadas repetidas do mesmo lead. */
  conferencia: { semResultado: number; repetidas: number };
};

/** Pontos-base (1640 = 16,4%); `null` quando o divisor é zero (a tela mostra "-"). */
export function taxa(parte: number, todo: number): number | null {
  return todo > 0 ? Math.round((10000 * parte) / todo) : null;
}

/** % No Show (no show ÷ marcadas), resposta 4A. */
export const noShow = (c: Contagem) => taxa(c.noShow, c.marcadas);
/** % Conversão (ganhos ÷ feitas). */
export const conversao = (c: Contagem) => taxa(c.ganhos, c.feitas);
export const feitasPorMarcadas = (c: Contagem) => taxa(c.feitas, c.marcadas);
export const ganhosPorMarcadas = (c: Contagem) => taxa(c.ganhos, c.marcadas);
/** Conversão fechada: ganhos ÷ (ganhos + perdas), sem quem ainda vai pagar. */
export const conversaoFechada = (c: Contagem) => taxa(c.ganhos, c.ganhos + c.perdas);

/**
 * Mês analisado × mês anterior: "+12", "-15", "0". Com `pp` os dois lados são taxas em pontos-base
 * e a diferença sai em pontos percentuais ("+6,8 pp"). `null` de um dos lados devolve "-".
 */
export function variacao(atual: number | null, anterior: number | null, pp = false): string {
  if (atual === null || anterior === null) return '-';
  const dif = atual - anterior;
  if (!pp) return dif > 0 ? `+${dif}` : String(dif);
  // Décimos de ponto percentual, arredondados longe do zero dos dois lados.
  const decimos = Math.round(Math.abs(dif) / 10);
  const sinal = decimos === 0 ? '' : dif > 0 ? '+' : '-';
  return `${sinal}${Math.floor(decimos / 10)},${decimos % 10} pp`;
}
