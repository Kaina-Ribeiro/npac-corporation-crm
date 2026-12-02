import type { LeadCatalog } from '@npac/shared';
import { isLeader } from '@npac/shared/enums';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { ImportarLeads } from '@/components/importar-leads';
import { apiGet } from '@/lib/api';
import { getSession } from '@/lib/session';

export const metadata = { title: 'Importar leads' };

/** Importar leads em lote (NPAC-94): quem cadastra lead (liderança e quem atua como SDR). */
export default async function ImportarLeadsPage() {
  const me = await getSession();
  if (!me) redirect('/login');
  const lider = isLeader(me.role);
  if (!lider && !me.canProspect) redirect('/leads');
  const sdrs = lider
    ? (await apiGet<LeadCatalog>('/api/leads/catalog')).team
        .filter((u) => u.canProspect)
        .map((u) => ({ id: u.id, name: u.name }))
    : [];
  return (
    <div className="flex w-full flex-col gap-5">
      <Link href="/leads" className="toque text-sm text-ink2">
        ‹ Leads
      </Link>
      <h1 className="text-3xl font-bold tracking-tight">Importar leads</h1>
      <ImportarLeads sdrs={sdrs} lider={lider} />
    </div>
  );
}
