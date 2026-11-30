import { isLeader } from '@npac/shared/enums';
import type { LeadCatalog, ProductDTO, ReportDTO, TeamActivityDTO } from '@npac/shared';
import { dashboardMesRules, mesesAnteriores, mesLembrado } from '@npac/shared/dashboard-mes';
import { brasiliaDay, dashboardRules, readPrefs, writePrefs } from '@npac/shared/screen-prefs';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { Reports } from '@/components/reports';
import { apiGet, apiPost } from '@/lib/api';
import { dashCookieName } from '@/lib/dashboard-layout';
import { periodFilters, periodPrefs, type Periodo } from '@/lib/report-presets';
import { prefsCookie } from '@/lib/screen-prefs';
import { getSession } from '@/lib/session';
import { getTeamPhotos } from '@/lib/team-photos';
import { PushInvite } from '@/components/push-invite';
export const metadata = { title: 'Dashboard' };
export default async function DashboardPage() {
  const me = await getSession();
  if (!me) redirect('/login');
  const head = isLeader(me.role);
  const cookie = dashCookieName(me.id);
  const [catalog, products, activity, jar, photos, months] = await Promise.all([
    apiGet<LeadCatalog>('/api/leads/catalog'),
    apiGet<ProductDTO[]>('/api/finance/products'),
    head ? apiGet<TeamActivityDTO>('/api/reports/activity') : undefined,
    cookies(),
    getTeamPhotos(),
    apiGet<{ first: string | null }>('/api/reports/months'),
  ]);
  // Período (Hoje, 7 dias ou um mês fechado, NPAC-88) e SDR lembrados (NPAC-46): o servidor já
  // busca com eles. O mês fechado só vale no dia em que foi escolhido (2A).
  const hoje = brasiliaDay();
  const prefs = prefsCookie('dashboard', me.id);
  const rules = dashboardMesRules(dashboardRules(catalog, head));
  const saved = readPrefs(jar.get(prefs)?.value, rules);
  const periodo: Periodo = mesLembrado(saved, hoje) ?? saved.preset ?? 'MONTH';
  const sdr: Record<string, string> = saved.sdrId ? { sdrId: saved.sdrId } : {};
  const lembrado: Record<string, string> = { ...periodPrefs(periodo, hoje), ...sdr };
  const initial = await apiPost<ReportDTO>('/api/reports/search', {
    ...periodFilters(periodo),
    ...sdr,
  });
  return (
    <>
      <PushInvite className="mb-5" />
      <Reports
        initial={initial}
        catalog={catalog}
        products={products}
        role={me.role}
        head={head}
        dashboard
        name={me.name}
        activity={activity}
        layout={{ cookie, saved: jar.get(cookie)?.value }}
        prefs={{ cookie: prefs, value: writePrefs(lembrado, rules) }}
        initialFilters={lembrado}
        months={mesesAnteriores(months.first, hoje)}
        photos={photos}
      />
    </>
  );
}
