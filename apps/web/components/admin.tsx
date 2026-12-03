'use client';
import type { Role } from '@npac/shared';
import type { Perfil } from '@npac/shared/mentoria';
import {
  AREAS,
  ATUA_COMO,
  cargoDe,
  CARGO_INFO,
  MODULO_ADMIN_LABEL,
  type Cargo,
} from '@npac/shared/cargos';
import { entrouHa } from '@npac/shared/acessos';
import { MOTIVO } from '@npac/shared/areas';
import { isLeader } from '@npac/shared/enums';
import { money, parseCents } from '@npac/shared/money';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { readPrefs, writePrefs } from '@npac/shared/screen-prefs';
import {
  ADMIN_PREFS_RULE,
  ADMIN_TABS as TABS,
  type AdminTab,
  type FiltroArea,
} from '@/lib/admin-tabs';
import { rememberPrefs } from '@/lib/screen-prefs';
import { useLatestPrefs } from '@/lib/use-latest-prefs';
import { clientApi } from '@/lib/client-api';
import { convitePorEmail, type ContaEquipe } from '@/lib/equipe';
import { AccessRequests, type AccessRequest } from './access-requests';
import { AcessosCard, type AcessosPagina } from './acessos-card';
import {
  CargoDica,
  CargoExtras,
  CargoSelect,
  cargosQuePodeDar,
  pedidoDoCargo,
  SEM_EXTRAS,
  type Extras,
} from './cargo-field';
import { AdicionarArea, CargosPorArea, pedidoDeArea, type MudancaDeArea } from './areas-conta';
import { Avatar, AVATAR_OUTRO } from './avatar';
import { CargoTag } from './cargo-tag';
import { PassarReunioes, type SaidaDeCloser } from './passar-reunioes';
import { showToast } from './toast';
import { button, control, Field, FormError, quietButton } from './crm-ui';

type User = ContaEquipe;
type Product = {
  id: string;
  code: string;
  name: string;
  closerId: string;
  closerName: string;
  priceCents: number;
  /** Renda extra do SDR por venda deste produto (NPAC-48). */
  sdrBonusCents: number;
  /** Mentoria que a venda cria no Acompanhamento (NPAC-56); nulo = não vira mentorado. */
  mentoria: 'RDV' | '2M' | '6M' | null;
  active: boolean;
};
type Stage = {
  id: string;
  key: string;
  label: string;
  position: number;
  system: boolean;
  /** NPAC-87: "Ligar para a pessoa" leva para esta etapa. */
  callTarget: boolean;
  /** NPAC-87: aceita lead em "Descobrindo renda". */
  unknownIncome: boolean;
};
type Lgpd = {
  id: string;
  kind: 'ACCESS' | 'CORRECTION' | 'DELETION';
  status: 'OPEN' | 'DONE' | 'REJECTED';
  leadId: string | null;
  description: string;
  resolution: string | null;
  createdAt: string;
  dueAt: string;
  createdByName: string;
};
type AuditItem = {
  id: number;
  at: string;
  action: string;
  entityType: string;
  entityId: string | null;
  actorName: string | null;
};
export type AdminData = {
  users: User[];
  products: Product[];
  stages: Stage[];
  lgpd: Lgpd[];
  requests: AccessRequest[];
};

const ADMIN_TAB_RULE = ADMIN_PREFS_RULE;
const FILTROS: [FiltroArea, string][] = [
  ['COMERCIAL', 'Comercial'],
  ['ACOMPANHAMENTO', 'Acompanhamento'],
  [undefined, 'Todas'],
];
const KIND: Record<Lgpd['kind'], string> = {
  ACCESS: 'Acesso',
  CORRECTION: 'Correção',
  DELETION: 'Eliminação',
};
const date = (at: string) =>
  new Date(at).toLocaleString('pt-BR', {
    timeZone: 'America/Sao_Paulo',
    dateStyle: 'short',
    timeStyle: 'short',
  });

/** Coluna lateral (formulário) + conteúdo principal; empilha abaixo de xl. */
const split =
  'grid items-start gap-5 xl:grid-cols-[minmax(320px,400px)_minmax(0,1fr)] 4xl:grid-cols-[460px_minmax(0,1fr)]';

function Card({
  title,
  extra,
  children,
}: {
  title: string;
  extra?: ReactNode;
  children: ReactNode;
}) {
  return (
    // @container: o formulário escolhe 1 ou 2 colunas pela largura do card, não da tela.
    <section className="glass-card @container flex min-w-0 flex-col gap-3 p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-bold tracking-[-0.03em]">{title}</h2>
        {extra}
      </div>
      {children}
    </section>
  );
}

/** Mensagem de sucesso das caixas: "Ana agora atua como SDR", "…não é mais Admin do Acompanhamento". */
/** "Vira mentorado" (NPAC-56): a venda do produto cria a inscrição no Acompanhamento. */
function ViraMentoradoOptions() {
  return (
    <>
      <option value="">Não</option>
      <option value="RDV">RDV</option>
      <option value="2M">2M</option>
      <option value="6M">6M</option>
    </>
  );
}
const viraMentorado = (f: FormData) =>
  (String(f.get('mentoria') ?? '') || null) as Product['mentoria'];

function avisoDaCaixa(nome: string, campo: keyof Extras, on: boolean) {
  if (campo === 'moduloAdmin')
    return `${nome} ${on ? 'agora é' : 'não é mais'} ${MODULO_ADMIN_LABEL}`;
  const papel = ATUA_COMO[campo].label.replace('Atua como ', '');
  return `${nome} ${on ? 'agora atua' : 'não atua mais'} como ${papel}`;
}

/** Administração da liderança; toda escrita é validada e auditada na API. */
export function Admin({
  initial,
  meId,
  meRole,
  prefs,
  abaDoLink = false,
  initialTab = 'Usuários',
  initialArea,
  acessos,
  agora,
}: {
  /** A aba veio do link (`?aba=`): vence a lembrada e vira a lembrada. */
  abaDoLink?: boolean;
  initial: AdminData;
  meId: string;
  meRole: Role;
  /** Filtro de área lembrado (só a Diretoria). */
  initialArea?: FiltroArea;
  /** Quadro "Acessos" (só a Diretoria, D10). */
  acessos?: { inicial: AcessosPagina; vistoAte: number; cookie: string };
  /** Hora do servidor para o "entrou há X" (igual no servidor e no navegador). */
  agora: string;
  /** Aba lembrada (NPAC-46): cookie da pessoa e o valor que o servidor usou. */
  prefs: { cookie: string; value: string };
  initialTab?: AdminTab;
}) {
  // Mesma regra da API: só a Diretoria dá cargo de liderança ou mexe em conta de Head/Diretoria.
  // Acompanhamento lê dados sensíveis de mentorados: também só a Diretoria concede (D10).
  const diretor = meRole === 'DIRETOR';
  const cargos = cargosQuePodeDar(diretor);
  const [convite, setConvite] = useState<{ cargo: Cargo; extras: Extras }>({
    cargo: 'SDR',
    extras: SEM_EXTRAS,
  });
  const router = useRouter();
  const [tab, setTab] = useState<AdminTab>(initialTab);
  const [area, setArea] = useState<FiltroArea>(diretor ? initialArea : undefined);
  const hora = new Date(agora);
  const [data, setData] = useState(initial);
  /** Caixas das etapas (NPAC-87): mudam no clique; o valor provisório sai quando a resposta chega. */
  const [flagPendente, setFlagPendente] = useState<Record<string, boolean>>({});
  const [error, setError] = useState<string>();
  const [notice, setNotice] = useState<string>();
  /** Linha extra do convite: o usuário e a senha também foram por e-mail. */
  const [noticeEmail, setNoticeEmail] = useState('');
  const [audit, setAudit] = useState<{ items: AuditItem[]; page: number; hasMore: boolean }>();
  /** Closer com reuniões marcadas que vai deixar de ser closer: a janelinha pergunta quem assume. */
  const [saida, setSaida] = useState<(SaidaDeCloser & { id: string }) | null>(null);

  async function run(fn: () => Promise<unknown>, done?: string) {
    setError(undefined);
    setNotice(undefined);
    setNoticeEmail('');
    try {
      await fn();
      const [users, products, stages, lgpd, requests] = await Promise.all([
        clientApi<User[]>('/api/admin/users'),
        clientApi<Product[]>('/api/admin/products'),
        clientApi<Stage[]>('/api/admin/stages'),
        clientApi<Lgpd[]>('/api/admin/lgpd'),
        clientApi<AccessRequest[]>('/api/admin/access-requests'),
      ]);
      setData({ users, products, stages, lgpd, requests });
      // Contador de pedidos no item Admin da navegação.
      if (requests.length !== data.requests.length) router.refresh();
      if (done) setNotice(done);
    } catch (e) {
      setError((e as Error).message);
    }
  }
  /** Troca de aba; a Auditoria só carrega quando abre. */
  function openTab(t: AdminTab, a: FiltroArea = area) {
    setTab(t);
    rememberPrefs('admin', prefs.cookie, writePrefs({ tab: t, area: a }, ADMIN_TAB_RULE));
    if (t === 'Auditoria' && !audit) void loadAudit(1);
  }
  // Ao montar: aba do cookie (voltar do navegador traz a página antiga) e Auditoria já aberta. Com a
  // aba do link, o cookie não a troca: ela é gravada como a lembrada.
  useEffect(() => {
    if (abaDoLink) rememberPrefs('admin', prefs.cookie, prefs.value);
  }, []);
  useLatestPrefs(abaDoLink ? '' : prefs.cookie, prefs.value, (saved) => {
    const lido = readPrefs(saved, ADMIN_TAB_RULE);
    const a = diretor ? (lido.area as FiltroArea) : undefined;
    setArea(a);
    openTab((lido.tab as AdminTab | undefined) ?? 'Usuários', a);
  });
  const auditFirst = useRef(initialTab === 'Auditoria');
  useEffect(() => {
    if (auditFirst.current) void loadAudit(1);
  }, []);
  const temp = (r: unknown) =>
    `Senha temporária (mostrada uma única vez): ${(r as { temporaryPassword: string }).temporaryPassword}`;

  async function loadAudit(page: number, action?: string) {
    try {
      setAudit(
        await clientApi('/api/admin/audit/search', 'POST', { page, ...(action ? { action } : {}) }),
      );
    } catch (e) {
      setError((e as Error).message);
    }
  }

  /** Head só altera SDR e Closer; liderança e Acompanhamento, só a Diretoria. */
  const podeAlterar = (u: User) =>
    diretor || (!isLeader(u.role) && u.role !== 'ACOMPANHAMENTO' && !u.outraArea);
  const equipe = area ? data.users.filter((u) => u.areas.some((v) => v.area === area)) : data.users;
  /** Regra 8 do spec: trocar não bloqueia, mas lembra de passar os leads. */
  const confirmarLeads = (u: User) =>
    u.leads === 0 ||
    confirm(
      `${u.name} tem ${u.leads} ${u.leads === 1 ? 'lead' : 'leads'}. Depois, passe em "Passar leads para…".`,
    );
  /**
   * Deixa de ser closer (NPAC-108, "2A"): com reuniões marcadas, pergunta quem assume antes de fazer;
   * sem elas, faz direto. `fazer` recebe o que vai junto no corpo.
   */
  function aoDeixarDeSerCloser(
    u: User,
    janela: Pick<SaidaDeCloser, 'titulo' | 'texto' | 'rotulo'>,
    fazer: (corpo: { meetingsTo?: string }) => void,
  ) {
    if (!u.active || !u.canClose || u.meetings === 0) return fazer({});
    setSaida({
      id: u.id,
      nome: u.name,
      reunioes: u.meetings,
      ...janela,
      fazer: (meetingsTo) => fazer({ meetingsTo }),
    });
  }
  /** Conta com as duas áreas, vista pela Diretoria: cargo por área (Fase 4). */
  const duasAreas = (u: User) => diretor && !u.mestre && u.areas.length > 1;
  /** Pôr, trocar ou tirar uma área (só a Diretoria; a API repete a regra). */
  function mudarArea(u: User, m: MudancaDeArea) {
    const nova = m.tipo === 'definir' && !u.areas.some((v) => v.area === m.area);
    const p = pedidoDeArea(u.name, m, nova);
    if (p.confirmar && !confirm(p.confirmar)) return;
    if (m.tipo === 'tirar' && m.area === 'COMERCIAL' && !confirmarLeads(u)) return;
    const fazer = (corpo: { meetingsTo?: string }) =>
      void run(
        () =>
          clientApi(`/api/admin/users/${u.id}/areas/${m.area}`, p.metodo, { ...p.corpo, ...corpo }),
        p.aviso,
      );
    if (m.area === 'COMERCIAL' && (m.tipo === 'tirar' || m.cargo === 'SDR'))
      aoDeixarDeSerCloser(
        u,
        {
          titulo: `${u.name} deixa de ser Closer`,
          rotulo: m.tipo === 'tirar' ? 'Tirar do Comercial' : 'Trocar cargo',
        },
        fazer,
      );
    else fazer({});
  }
  const closers = data.users.filter((u) => u.active && u.canClose);
  const sdrs = data.users.filter((u) => u.active && u.canProspect);

  return (
    <div className="flex w-full flex-col gap-5">
      <h1 className="mt-1.5 text-[34px] leading-tight font-bold tracking-[-0.04em]">Admin</h1>
      <AccessRequests
        requests={data.requests}
        cargos={cargos}
        onApprove={(r, cargo, extras) =>
          void run(
            () =>
              clientApi(
                `/api/admin/access-requests/${r.id}/approve`,
                'POST',
                pedidoDoCargo(cargo, extras),
              ),
            `${r.name} aprovado como ${CARGO_INFO[cargo].label}.`,
          )
        }
        onReject={(r) =>
          void run(
            () => clientApi(`/api/admin/access-requests/${r.id}`, 'DELETE'),
            `Pedido de ${r.name} recusado.`,
          )
        }
      />
      <div role="tablist" aria-label="Seções do admin" className="flex flex-wrap gap-2">
        {TABS.map((t) => (
          <button
            key={t}
            role="tab"
            type="button"
            aria-selected={tab === t}
            className={tab === t ? button : quietButton}
            onClick={() => openTab(t)}
          >
            {t}
          </button>
        ))}
      </div>
      <FormError message={error} />
      {notice && (
        <p role="status" className="rounded-xl bg-gold/20 p-3 text-sm font-semibold break-all">
          {notice}
        </p>
      )}
      {notice && noticeEmail && <p className="-mt-3 text-sm text-ink2">{noticeEmail}</p>}

      {tab === 'Usuários' && acessos && (
        <AcessosCard
          inicial={acessos.inicial}
          euId={meId}
          vistoAte={acessos.vistoAte}
          cookie={acessos.cookie}
          agora={agora}
        />
      )}
      {tab === 'Usuários' && (
        <div className={split}>
          <div className="xl:sticky xl:top-6">
            <Card title="Convidar">
              <form
                className="grid gap-3 @lg:grid-cols-2"
                onSubmit={(e: FormEvent<HTMLFormElement>) => {
                  e.preventDefault();
                  const f = new FormData(e.currentTarget);
                  const form = e.currentTarget;
                  void run(async () => {
                    const r = await clientApi('/api/admin/users', 'POST', {
                      name: String(f.get('name')),
                      email: String(f.get('email')),
                      username: String(f.get('username')).trim().toLowerCase(),
                      ...pedidoDoCargo(convite.cargo, convite.extras),
                    });
                    form.reset();
                    setConvite({ cargo: 'SDR', extras: SEM_EXTRAS });
                    setTimeout(() => {
                      setNotice(temp(r));
                      setNoticeEmail(convitePorEmail(r));
                    });
                  });
                }}
              >
                <Field label="Nome">
                  <input name="name" className={control} required maxLength={120} />
                </Field>
                <Field label="E-mail">
                  <input name="email" type="email" className={control} required />
                </Field>
                <Field label="Usuário">
                  <input
                    name="username"
                    className={control}
                    required
                    minLength={3}
                    maxLength={30}
                    pattern="[a-zA-Z0-9_.]+"
                    title="3 a 30 letras, números, ponto ou _"
                    placeholder="ex.: maria.silva"
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                  />
                </Field>
                <div className="flex flex-col gap-2 @lg:col-span-2">
                  <Field label="Cargo">
                    <CargoSelect
                      className={control}
                      value={convite.cargo}
                      permitidos={cargos}
                      onChange={(cargo) => setConvite({ cargo, extras: SEM_EXTRAS })}
                    />
                  </Field>
                  <CargoDica cargo={convite.cargo} />
                  <CargoExtras
                    cargo={convite.cargo}
                    value={convite.extras}
                    onChange={(campo, v) =>
                      setConvite((c) => ({ ...c, extras: { ...c.extras, [campo]: v } }))
                    }
                  />
                </div>
                <button className={`${button} @lg:col-span-2 @lg:justify-self-start`}>
                  Convidar
                </button>
              </form>
            </Card>
          </div>
          <Card
            title="Equipe"
            extra={
              diretor && (
                <div
                  role="group"
                  aria-label="Área"
                  className="inline-flex rounded-xl bg-black/[0.06] p-[3px] dark:bg-white/10"
                >
                  {FILTROS.map(([a, label]) => (
                    <button
                      key={label}
                      type="button"
                      aria-pressed={area === a}
                      className={`toque h-8 rounded-[9px] px-3 text-[13px] font-semibold ${area === a ? 'bg-white text-ink shadow-sm dark:bg-white/20' : 'text-ink2'}`}
                      onClick={() => {
                        setArea(a);
                        rememberPrefs(
                          'admin',
                          prefs.cookie,
                          writePrefs({ tab, area: a }, ADMIN_TAB_RULE),
                        );
                      }}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              )
            }
          >
            <ul className="divide-y divide-line">
              {equipe.map((u) => (
                <li key={u.id} className="flex flex-wrap items-center justify-between gap-2 py-3">
                  <div className="flex min-w-0 items-center gap-3">
                    <Avatar
                      name={u.name}
                      photo={u.photo}
                      className={`${AVATAR_OUTRO} size-9 text-sm`}
                    />
                    <div className="min-w-0">
                      <p className="flex flex-wrap items-center gap-2 font-semibold">
                        {u.name}{' '}
                        {u.areas.length > 1 ? (
                          // Duas áreas (só a Diretoria vê as duas): o cargo de cada uma.
                          [...u.areas]
                            .sort((a, b) => AREAS.indexOf(a.area) - AREAS.indexOf(b.area))
                            .map((v) => (
                              <CargoTag
                                key={v.area}
                                role={v.area === 'COMERCIAL' ? (v.cargo as Role) : 'ACOMPANHAMENTO'}
                                perfil={
                                  v.area === 'ACOMPANHAMENTO' ? (v.cargo as Perfil | null) : null
                                }
                                moduloAdmin={v.area === 'ACOMPANHAMENTO' && v.head}
                                alcance={v.area === 'ACOMPANHAMENTO' ? v.alcance : null}
                                faltaPerfil={v.area === 'ACOMPANHAMENTO' && !v.cargo}
                              />
                            ))
                        ) : (
                          <CargoTag
                            role={u.role}
                            perfil={u.perfil}
                            moduloAdmin={u.moduloAdmin}
                            alcance={u.alcance}
                            faltaPerfil={diretor && u.role === 'ACOMPANHAMENTO' && !u.perfil}
                          />
                        )}
                        {!u.active && <span className="text-xs text-danger">inativo</span>}
                        {u.outraArea && (
                          <span className="text-xs font-normal text-ink2">
                            também no{' '}
                            {u.areas.some((v) => v.area === 'COMERCIAL')
                              ? 'Acompanhamento'
                              : 'Comercial'}
                          </span>
                        )}
                      </p>
                      <p className="text-xs text-ink2">
                        {u.username && <b className="font-semibold text-ink">{u.username} · </b>}
                        {u.email}
                        {u.twoFactorEnabled ? ' · MFA ativo' : ''}
                        {u.leads > 0 && ` · ${u.leads} ${u.leads === 1 ? 'lead' : 'leads'}`}
                        {u.active && ` · ${entrouHa(u.ultimoUso, hora)}`}
                      </p>
                    </div>
                  </div>
                  {u.id !== meId && !podeAlterar(u) && (
                    <p className="text-xs text-ink3">
                      {u.outraArea ? MOTIVO.DUAS_AREAS : 'Só a Diretoria altera esta conta'}
                    </p>
                  )}
                  {u.id !== meId && podeAlterar(u) && (
                    <div className="flex flex-wrap items-center gap-2">
                      {/* SDR e Closer: a caixa da outra função (NPAC-90); Acompanhamento: o selo. */}
                      <CargoExtras
                        compacto
                        nome={u.name}
                        cargo={
                          duasAreas(u)
                            ? ((u.areas.find((v) => v.area === 'COMERCIAL')?.cargo as Cargo) ??
                              null)
                            : cargoDe(u.role, u.perfil)
                        }
                        value={{
                          canProspect: u.canProspect,
                          canClose: u.canClose,
                          moduloAdmin: u.moduloAdmin ?? false,
                        }}
                        onChange={(campo, on) => {
                          if (campo === 'canProspect' && !on && !confirmarLeads(u)) return;
                          // Otimista: a caixa responde na hora e volta se a API recusar.
                          const show = (v: boolean) =>
                            setData((d) => ({
                              ...d,
                              users: d.users.map((x) => (x.id === u.id ? { ...x, [campo]: v } : x)),
                            }));
                          const fazer = (corpo: { meetingsTo?: string }) => {
                            show(on);
                            void run(
                              () =>
                                clientApi(`/api/admin/users/${u.id}`, 'PATCH', {
                                  [campo]: on,
                                  ...corpo,
                                }).catch((err: unknown) => {
                                  show(!on);
                                  throw err;
                                }),
                              avisoDaCaixa(u.name, campo, on),
                            );
                          };
                          if (campo === 'canClose' && !on)
                            aoDeixarDeSerCloser(
                              u,
                              { titulo: `${u.name} não atua mais como Closer`, rotulo: 'Salvar' },
                              fazer,
                            );
                          else fazer({});
                        }}
                      />
                      {duasAreas(u) ? (
                        <CargosPorArea
                          nome={u.name}
                          areas={u.areas}
                          className={`${quietButton} bg-transparent`}
                          onMudar={(m) => mudarArea(u, m)}
                        />
                      ) : (
                        <CargoSelect
                          ariaLabel={`Cargo de ${u.name}`}
                          value={cargoDe(u.role, u.perfil)}
                          permitidos={cargos}
                          className={`${quietButton} bg-transparent`}
                          onChange={(cargo) => {
                            const info = CARGO_INFO[cargo];
                            if (
                              isLeader(info.role) &&
                              !confirm(`Dar cargo de ${info.label} para ${u.name}?`)
                            )
                              return;
                            if (
                              info.perfil &&
                              u.role !== 'ACOMPANHAMENTO' &&
                              !confirm(
                                `Dar o cargo ${info.label} para ${u.name}? Esse cargo lê dados sensíveis de mentorados.`,
                              )
                            )
                              return;
                            // Quem deixa de atuar como SDR fica com os leads (a liderança vê); avisa.
                            // Trocar de cargo tira a caixa extra do SDR e do Closer (NPAC-90).
                            const atuaSdr =
                              info.role === 'SDR' || (isLeader(info.role) && u.canProspect);
                            if (!atuaSdr && !confirmarLeads(u)) return;
                            const fazer = (corpo: { meetingsTo?: string }) =>
                              void run(
                                () =>
                                  clientApi(`/api/admin/users/${u.id}`, 'PATCH', {
                                    role: info.role,
                                    ...(info.perfil ? { perfil: info.perfil } : {}),
                                    ...corpo,
                                  }),
                                `${u.name} agora é ${info.label}`,
                              );
                            if (info.role === 'SDR' || info.role === 'ACOMPANHAMENTO')
                              aoDeixarDeSerCloser(
                                u,
                                {
                                  titulo: `${u.name} deixa de ser Closer`,
                                  rotulo: 'Trocar cargo',
                                },
                                fazer,
                              );
                            else fazer({});
                          }}
                        />
                      )}
                      {diretor && !u.mestre && u.areas.length === 1 && (
                        <AdicionarArea
                          nome={u.name}
                          areas={u.areas}
                          className={`${quietButton} bg-transparent`}
                          onEscolher={(m) => mudarArea(u, m)}
                        />
                      )}
                      <button
                        type="button"
                        className={quietButton}
                        onClick={() => {
                          const titulo = `Desativar ${u.name}?`;
                          const texto =
                            'A pessoa sai na hora.' +
                            (u.leads
                              ? ` Depois, passe os ${u.leads} lead(s) dela em "Passar leads para…".`
                              : '');
                          const perguntaQuemAssume = u.active && u.canClose && u.meetings > 0;
                          if (u.active && !perguntaQuemAssume && !confirm(`${titulo} ${texto}`))
                            return;
                          aoDeixarDeSerCloser(
                            u,
                            { titulo, texto, rotulo: 'Desativar' },
                            (corpo) =>
                              void run(
                                () =>
                                  clientApi(`/api/admin/users/${u.id}`, 'PATCH', {
                                    active: !u.active,
                                    ...corpo,
                                  }),
                                u.active ? `${u.name} desativado` : `${u.name} reativado`,
                              ),
                          );
                        }}
                      >
                        {u.active ? 'Desativar' : 'Reativar'}
                      </button>
                      <button
                        type="button"
                        className={quietButton}
                        onClick={() => {
                          // A senha atual para de valer na hora e a pessoa é desconectada.
                          if (
                            !confirm(
                              `Gerar nova senha para ${u.name}? A senha atual deixa de valer.`,
                            )
                          )
                            return;
                          void run(async () => {
                            const r = await clientApi(
                              `/api/admin/users/${u.id}/reset-password`,
                              'POST',
                              {},
                            );
                            setTimeout(() => setNotice(temp(r)));
                          });
                        }}
                      >
                        Nova senha
                      </button>
                      {u.twoFactorEnabled && (
                        <button
                          type="button"
                          className={quietButton}
                          onClick={() => {
                            if (
                              !confirm(
                                `Resetar o MFA de ${u.name}? Será preciso configurar o app de novo.`,
                              )
                            )
                              return;
                            void run(
                              () => clientApi(`/api/admin/users/${u.id}/reset-mfa`, 'POST', {}),
                              `MFA de ${u.name} redefinido`,
                            );
                          }}
                        >
                          Resetar MFA
                        </button>
                      )}
                      {u.leads > 0 && (
                        <select
                          aria-label={`Passar leads de ${u.name}`}
                          value=""
                          className={`${quietButton} bg-transparent`}
                          onChange={(e) => {
                            const to = sdrs.find((s) => s.id === e.target.value);
                            if (
                              !to ||
                              !confirm(`Passar ${u.leads} lead(s) de ${u.name} para ${to.name}?`)
                            )
                              return;
                            void run(
                              () =>
                                clientApi(`/api/admin/users/${u.id}/transfer-leads`, 'POST', {
                                  to: to.id,
                                }),
                              `Leads de ${u.name} agora são de ${to.name}`,
                            );
                          }}
                        >
                          <option value="">Passar leads para…</option>
                          {sdrs
                            .filter((s) => s.id !== u.id)
                            .map((s) => (
                              <option key={s.id} value={s.id}>
                                {s.name}
                              </option>
                            ))}
                        </select>
                      )}
                    </div>
                  )}
                </li>
              ))}
            </ul>
          </Card>
        </div>
      )}

      {tab === 'Produtos' && (
        <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(320px,400px)] 4xl:grid-cols-[minmax(0,1fr)_460px]">
          <Card title="Produtos e preços">
            <p className="text-xs text-ink2">
              Vendas antigas guardam nome e preço da época; mudar o catálogo não as altera. A renda
              extra do SDR vale para as vendas marcadas daqui em diante.
            </p>
            <ul className="divide-y divide-line">
              {data.products.map((p) => (
                <li key={p.id} className="py-3">
                  <form
                    className="flex flex-wrap items-end gap-2"
                    aria-label={`Produto ${p.name}`}
                    onSubmit={(e: FormEvent<HTMLFormElement>) => {
                      e.preventDefault();
                      const f = new FormData(e.currentTarget);
                      void run(
                        () =>
                          clientApi(`/api/admin/products/${p.id}`, 'PATCH', {
                            name: String(f.get('name')),
                            priceCents: parseCents(String(f.get('price'))),
                            sdrBonusCents: parseCents(String(f.get('bonus') || '0')),
                            mentoria: viraMentorado(f),
                            closerId: String(f.get('closerId')),
                          }),
                        `${p.name} atualizado`,
                      );
                    }}
                  >
                    <Field label="Nome">
                      <input name="name" className={control} defaultValue={p.name} required />
                    </Field>
                    <Field label="Preço (R$)">
                      <input
                        name="price"
                        className={control}
                        inputMode="decimal"
                        defaultValue={(p.priceCents / 100).toFixed(2).replace('.', ',')}
                        required
                      />
                    </Field>
                    <Field label="Renda extra do SDR (R$)">
                      <input
                        name="bonus"
                        className={control}
                        inputMode="decimal"
                        defaultValue={(p.sdrBonusCents / 100).toFixed(2).replace('.', ',')}
                      />
                    </Field>
                    <Field label="Vira mentorado">
                      <select name="mentoria" className={control} defaultValue={p.mentoria ?? ''}>
                        <ViraMentoradoOptions />
                      </select>
                    </Field>
                    <Field label="Closer">
                      <select name="closerId" className={control} defaultValue={p.closerId}>
                        {closers.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.name}
                          </option>
                        ))}
                      </select>
                    </Field>
                    <button className={quietButton}>Salvar</button>
                    <button
                      type="button"
                      className={quietButton}
                      onClick={() =>
                        void run(() =>
                          clientApi(`/api/admin/products/${p.id}`, 'PATCH', { active: !p.active }),
                        )
                      }
                    >
                      {p.active ? 'Desativar' : 'Reativar'}
                    </button>
                    <span className="pb-2 text-xs text-ink2">
                      {p.code} · {money(p.priceCents)} · renda extra do SDR {money(p.sdrBonusCents)}
                      {p.mentoria && ` · vira mentorado ${p.mentoria}`}
                      {!p.active && ' · inativo'}
                    </span>
                  </form>
                </li>
              ))}
            </ul>
          </Card>
          <Card title="Novo produto">
            <form
              className="grid gap-3 @lg:grid-cols-2"
              aria-label="Novo produto"
              onSubmit={(e: FormEvent<HTMLFormElement>) => {
                e.preventDefault();
                const f = new FormData(e.currentTarget);
                const form = e.currentTarget;
                void run(async () => {
                  await clientApi('/api/admin/products', 'POST', {
                    code: String(f.get('code')).toUpperCase(),
                    name: String(f.get('name')),
                    priceCents: parseCents(String(f.get('price'))),
                    sdrBonusCents: parseCents(String(f.get('bonus') || '0')),
                    mentoria: viraMentorado(f),
                    closerId: String(f.get('closerId')),
                  });
                  form.reset();
                }, 'Produto criado');
              }}
            >
              <Field label="Código">
                <input name="code" className={control} required pattern="[A-Za-z0-9_]{2,40}" />
              </Field>
              <Field label="Nome">
                <input name="name" className={control} required />
              </Field>
              <Field label="Preço (R$)">
                <input name="price" className={control} inputMode="decimal" required />
              </Field>
              <Field label="Renda extra do SDR (R$)">
                <input name="bonus" className={control} inputMode="decimal" placeholder="0,00" />
              </Field>
              <Field label="Vira mentorado">
                <select name="mentoria" className={control} defaultValue="">
                  <ViraMentoradoOptions />
                </select>
              </Field>
              <Field label="Closer">
                <select name="closerId" className={control}>
                  {closers.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </Field>
              <button className={`${button} @lg:col-span-2 @lg:justify-self-start`}>
                Criar produto
              </button>
            </form>
          </Card>
        </div>
      )}

      {tab === 'Etapas' && (
        <Card title="Etapas do pipeline">
          <p className="text-xs text-ink2">
            O nome exibido pode mudar; a ordem e as regras (ex.: Venda) seguem a chave.
          </p>
          <div className="grid gap-x-6 gap-y-3 md:grid-cols-2 2xl:grid-cols-3 4xl:grid-cols-4">
            {data.stages.map((s) => (
              <div key={s.id} className="flex flex-col gap-2">
                <form
                  className="flex items-end gap-2 [&>div]:flex-1"
                  onSubmit={(e: FormEvent<HTMLFormElement>) => {
                    e.preventDefault();
                    const label = String(new FormData(e.currentTarget).get('label'));
                    void run(
                      () => clientApi(`/api/admin/stages/${s.id}`, 'PATCH', { label }),
                      'Etapa renomeada',
                    );
                  }}
                >
                  <Field label={`${s.position}. ${s.key}`}>
                    <input name="label" className={control} defaultValue={s.label} required />
                  </Field>
                  <button className={quietButton}>Salvar</button>
                </form>
                {/* NPAC-87 (Igor, 30/11/2026): a etapa criada pela liderança diz para que serve. */}
                {!s.system && (
                  <div className="flex flex-col gap-1 text-sm">
                    {(
                      [
                        ['callTarget', '“Ligar para a pessoa” leva para esta etapa'],
                        ['unknownIncome', 'Aceita lead sem renda'],
                      ] as const
                    ).map(([field, text]) => (
                      <label key={field} className="toque flex items-center gap-2">
                        <input
                          type="checkbox"
                          className="size-4 accent-[var(--gold-deep)]"
                          checked={flagPendente[`${s.id}:${field}`] ?? s[field]}
                          onChange={(e) => {
                            const value = e.currentTarget.checked;
                            const k = `${s.id}:${field}`;
                            setFlagPendente((o) => ({ ...o, [k]: value }));
                            // "Salvo" no canto (`showToast`): o aviso do topo empurrava a tela e o
                            // clique seguinte caía fora da caixa. Erro segue no topo, pela `run`.
                            void run(() =>
                              clientApi(`/api/admin/stages/${s.id}`, 'PATCH', {
                                [field]: value,
                              }).then(() => showToast()),
                            ).finally(() =>
                              setFlagPendente((o) => {
                                const resto = { ...o };
                                delete resto[k];
                                return resto;
                              }),
                            );
                          }}
                        />
                        {text}
                      </label>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>
        </Card>
      )}

      {tab === 'Auditoria' && (
        <Card title="Log de auditoria">
          <form
            className="flex items-end gap-2"
            onSubmit={(e: FormEvent<HTMLFormElement>) => {
              e.preventDefault();
              void loadAudit(1, String(new FormData(e.currentTarget).get('action') || ''));
            }}
          >
            <Field label="Ação">
              <input name="action" className={control} placeholder="ex.: lead.view" />
            </Field>
            <button className={quietButton}>Filtrar</button>
          </form>
          <ol className="divide-y divide-line text-sm">
            {audit?.items.map((i) => (
              <li key={i.id} className="flex flex-wrap justify-between gap-2 py-2">
                <span className="font-mono">{i.action}</span>
                <span className="text-ink2">
                  {i.actorName ?? 'sistema'} · {i.entityType}
                  {i.entityId ? ` ${i.entityId.slice(0, 8)}` : ''} · {date(i.at)}
                </span>
              </li>
            ))}
          </ol>
          {audit && (
            <div className="flex gap-2">
              <button
                type="button"
                className={quietButton}
                disabled={audit.page <= 1}
                onClick={() => void loadAudit(audit.page - 1)}
              >
                Anterior
              </button>
              <button
                type="button"
                className={quietButton}
                disabled={!audit.hasMore}
                onClick={() => void loadAudit(audit.page + 1)}
              >
                Próxima
              </button>
            </div>
          )}
        </Card>
      )}

      {tab === 'LGPD' && (
        <div className={split}>
          <div className="xl:sticky xl:top-6">
            <Card title="Novo pedido do titular">
              <form
                className="grid gap-3 @lg:grid-cols-2"
                onSubmit={(e: FormEvent<HTMLFormElement>) => {
                  e.preventDefault();
                  const f = new FormData(e.currentTarget);
                  const form = e.currentTarget;
                  const leadId = String(f.get('leadId') ?? '').trim();
                  void run(async () => {
                    await clientApi('/api/admin/lgpd', 'POST', {
                      kind: String(f.get('kind')),
                      description: String(f.get('description')),
                      ...(leadId ? { leadId } : {}),
                    });
                    form.reset();
                  }, 'Pedido registrado; prazo de 15 dias');
                }}
              >
                <Field label="Tipo">
                  <select name="kind" className={control}>
                    {Object.entries(KIND).map(([k, v]) => (
                      <option key={k} value={k}>
                        {v}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field label="ID do lead (copie da ficha)">
                  <input name="leadId" className={control} pattern="[0-9a-fA-F-]{36}" />
                </Field>
                <div className="@lg:col-span-2">
                  <Field label="Descrição (sem telefone ou documentos)">
                    <textarea name="description" className={control} required maxLength={2000} />
                  </Field>
                </div>
                <button className={`${button} @lg:justify-self-start`}>Registrar</button>
              </form>
            </Card>
          </div>
          <Card title="Pedidos">
            {data.lgpd.length === 0 && <p className="text-sm text-ink2">Nenhum pedido.</p>}
            <ul className="divide-y divide-line">
              {data.lgpd.map((r) => (
                <li key={r.id} className="flex flex-col gap-2 py-3">
                  <p className="font-semibold">
                    {KIND[r.kind]} · {r.status === 'OPEN' ? `prazo ${date(r.dueAt)}` : r.status}
                  </p>
                  <p className="max-w-prose text-sm text-ink2">{r.description}</p>
                  {r.resolution && <p className="text-sm">Resposta: {r.resolution}</p>}
                  <div className="flex flex-wrap gap-2">
                    {r.leadId && r.kind === 'ACCESS' && (
                      <a className={quietButton} href={`/api/admin/lgpd/${r.id}/export`} download>
                        Exportar dados
                      </a>
                    )}
                    {r.status === 'OPEN' &&
                      (['DONE', 'REJECTED'] as const).map((status) => (
                        <button
                          key={status}
                          type="button"
                          className={quietButton}
                          onClick={() => {
                            const resolution = window.prompt(
                              status === 'DONE'
                                ? r.kind === 'DELETION'
                                  ? 'Concluir anonimiza o titular de forma irreversível. Resposta ao titular:'
                                  : 'Resposta ao titular:'
                                : 'Motivo da recusa:',
                            );
                            if (resolution)
                              void run(
                                () =>
                                  clientApi(`/api/admin/lgpd/${r.id}/resolve`, 'POST', {
                                    status,
                                    resolution,
                                  }),
                                'Pedido encerrado',
                              );
                          }}
                        >
                          {status === 'DONE' ? 'Concluir' : 'Recusar'}
                        </button>
                      ))}
                  </div>
                </li>
              ))}
            </ul>
          </Card>
        </div>
      )}
      {saida && (
        <PassarReunioes
          saida={saida}
          closers={closers.filter((c) => c.id !== saida.id)}
          onClose={() => setSaida(null)}
        />
      )}
    </div>
  );
}
