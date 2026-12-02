import { isLeader } from '@npac/shared/enums';
import { soCloser, soSdr } from '@npac/shared/permissions';
import type { LeadCatalog, TodayDTO } from '@npac/shared';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { Today } from '@/components/today';
import { apiGet, apiPost } from '@/lib/api';
import { getSession } from '@/lib/session';
import { getTeamPhotos } from '@/lib/team-photos';
import { parseTodayFilters, todayCookieName } from '@/lib/today-filters';
import { PushInvite } from '@/components/push-invite';

export const metadata = { title: 'Hoje' };
export default async function HojePage() {
  const me = await getSession();
  if (!me) redirect('/login');
  const head = isLeader(me.role);
  const cookie = todayCookieName(me.id);
  const [catalog, jar] = await Promise.all([apiGet<LeadCatalog>('/api/leads/catalog'), cookies()]);
  // O filtro salvo vale desde a primeira busca: a tela já chega filtrada.
  const filters = head ? parseTodayFilters(jar.get(cookie)?.value, catalog.team) : {};
  const [initial, photos] = await Promise.all([
    apiPost<TodayDTO>('/api/today/search', filters),
    getTeamPhotos(),
  ]);
  return (
    <>
      <PushInvite className="mb-5" />
      <Today
        initial={initial}
        catalog={catalog}
        name={me.name}
        head={head}
        quick={!soCloser(me)}
        charges={!soSdr(me)}
        canCreate={head || me.canProspect}
        cookie={cookie}
        initialFilters={filters}
        closerMarkFor={head && me.canClose ? me.id : undefined}
        photos={photos}
      />
    </>
  );
}
