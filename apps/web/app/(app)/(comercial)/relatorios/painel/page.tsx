import { MES_RE, mesesAnteriores, rotuloMes } from '@npac/shared/dashboard-mes';
import { isLeader } from '@npac/shared/enums';
import type { PainelDTO } from '@npac/shared/painel';
import { brasiliaDay } from '@npac/shared/screen-prefs';
import { notFound, redirect } from 'next/navigation';
import { PainelComercial } from '@/components/painel-comercial';
import { apiGet, apiPost } from '@/lib/api';
import { getSession } from '@/lib/session';
import { getTeamPhotos } from '@/lib/team-photos';
import './painel.css';

export const metadata = { title: 'Painel comercial' };

/** "Novembro de 2026": o ano sempre (o `rotuloMes` tira o ano do ano de hoje). */
const mesLongo = (mes: string) => rotuloMes(mes, '');

/**
 * Painel comercial (NPAC-97, Parte 2; opção D aprovada pelo Gabriel em 02/12/2026): as contas da
 * planilha "CONTROLE COMERCIAL" para a Diretoria e o Head. Os demais recebem a tela de 404, como a
 * rota da API (`report:all`). `?mes=` fora da lista de meses cai no mês atual.
 */
export default async function PainelPage({
  searchParams,
}: {
  searchParams: Promise<{ mes?: string }>;
}) {
  const me = await getSession();
  if (!me) redirect('/login');
  if (!isLeader(me.role)) notFound();
  const hoje = brasiliaDay();
  const atual = hoje.slice(0, 7);
  const [{ mes: pedido }, { first }, photos] = await Promise.all([
    searchParams,
    apiGet<{ first: string | null }>('/api/reports/months'),
    getTeamPhotos(),
  ]);
  const opcoes = [atual, ...mesesAnteriores(first, hoje).map((m) => m.mes)].map((m) => ({
    mes: m,
    rotulo: mesLongo(m),
  }));
  const mes =
    pedido && MES_RE.test(pedido) && opcoes.some((o) => o.mes === pedido) ? pedido : atual;
  const dados = await apiPost<PainelDTO>('/api/reports/painel', { month: mes });
  return (
    <PainelComercial
      dados={dados}
      mesLongo={mesLongo(dados.mes)}
      anteriorLongo={mesLongo(dados.mesAnterior)}
      opcoes={opcoes}
      photos={photos.photos}
    />
  );
}
