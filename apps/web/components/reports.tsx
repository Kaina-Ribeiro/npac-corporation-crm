'use client';
import type {
  LeadCatalog,
  ProductDTO,
  ReportDTO,
  ReportRow,
  Role,
  TeamActivityDTO,
} from '@npac/shared';
import {
  LEAD_SOURCE_LABELS,
  LEAD_SOURCE_OPTIONS,
  LEGACY_LEAD_SOURCES,
  FORM_LEAD_SOURCE,
  TIER_LABELS,
  TIERS,
  type Tier,
} from '@npac/shared/enums';
import { money } from '@npac/shared/money';
import { dashboardMesRules, mesLembrado } from '@npac/shared/dashboard-mes';
import {
  brasiliaDay,
  dashboardRules,
  readPrefs,
  reportRules,
  writePrefs,
} from '@npac/shared/screen-prefs';
import Link from 'next/link';
import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { clientApi } from '@/lib/client-api';
import { DASH_CARDS } from '@/lib/dashboard-layout';
import { mesFechado, periodFilters, periodPrefs, type Periodo } from '@/lib/report-presets';
import { rememberPrefs } from '@/lib/screen-prefs';
import { readPreference } from '@/lib/user-cookie';
import { control, Field, FormError, quietButton } from './crm-ui';
import {
  ChartCard,
  DailyBars,
  Funnel,
  RankBars,
  RevenueHero,
  Sparkline,
  TierDonut,
  chartColors,
} from './dashboard-charts';
import { BoardProvider, DashboardBoard, RestoreOrder, type BoardCard } from './dashboard-board';
import { CsvExport, downloadCsv } from './csv-export';
import type { TeamPhotos } from './avatar';
import { CloserDesk, SdrTable, TeamFeed } from './dashboard-team';
import { CountUp } from './count-up';
import { useCrmRefresh } from './shell/live-updates';

/**
 * % No Show = no show ÷ reuniões marcadas, pela data da reunião (NPAC-97, 4A), no formato do Painel comercial
 * ("16,4%"); sem reunião marcada, "-".
 */
const noShowPct = (bps: number | null | undefined) =>
  bps === null || bps === undefined ? '-' : `${(bps / 100).toFixed(1).replace('.', ',')}%`;

function Breakdown({ title, rows }: { title: string; rows: ReportRow[] }) {
  const columns = (
    [
      ['leads', 'Leads'],
      ['meetings', 'Agendados'],
      ['done', 'Realizadas'],
      ['noShow', 'No-show'],
      ['sales', 'Vendas'],
      ['soldCents', 'Faturamento'],
      ['ticketCents', 'Ticket médio'],
      ['conversionBps', 'Conversão'],
      ['noShowBps', 'No-show %'],
    ] as const
  ).filter(([key]) => rows.some((r) => r[key] !== undefined));
  return (
    <section className="glass-card min-w-0 p-5">
      <h2 className="mb-4 text-lg font-bold">{title}</h2>
      {rows.length ? (
        // Só a tabela rola para o lado: o título fica parado (NPAC-51; no celular ele sumia junto).
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs text-ink2">
                <th className="py-2 pr-4">Nome</th>
                {rows.some((r) => r.p0 !== undefined) && (
                  <th className="px-3">P0 / P1 / P2 / Descobrindo</th>
                )}
                {rows.some((r) => r.direct !== undefined) && (
                  <th className="px-3">Direto / Follow</th>
                )}
                {columns.map(([key, label]) => (
                  <th key={key} className="whitespace-nowrap px-3">
                    {label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={`${r.id}:${r.name}`} className="border-t border-line">
                  <td className="py-3 pr-4">{r.name}</td>
                  {rows.some((v) => v.p0 !== undefined) && (
                    <td className="whitespace-nowrap px-3">
                      {r.p0 ?? 0} / {r.p1 ?? 0} / {r.p2 ?? 0} / {r.descobrindo ?? 0}
                    </td>
                  )}
                  {rows.some((v) => v.direct !== undefined) && (
                    <td className="whitespace-nowrap px-3">
                      {r.direct ?? 0} / {r.follow ?? 0}
                    </td>
                  )}
                  {columns.map(([key]) => (
                    <td
                      key={key}
                      className={`whitespace-nowrap px-3 ${key === 'soldCents' ? 'text-gold-deep' : ''}`}
                    >
                      {key.endsWith('Cents')
                        ? money(r[key] ?? 0)
                        : key.endsWith('Bps')
                          ? r[key] === null
                            ? '-'
                            : `${((r[key] ?? 0) / 100).toFixed(2)}%`
                          : (r[key] ?? 0)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="text-sm text-ink2">Nenhum resultado no período.</p>
      )}
    </section>
  );
}
const SP = 'America/Sao_Paulo';

/**
 * Balão preto da renda extra (NPAC-48, Igor 17/11/2026: "outro balão desse preto das reuniões
 * realizadas, só que das vendas feitas"): o mesmo card do valor por reunião, com a renda extra das
 * vendas marcadas, acumulada por dia. O SDR vê a dele; a liderança, a de todos (ou do SDR filtrado).
 * Valor = renda extra do SDR, nunca o R$ da venda (o SDR não vê preço).
 */
function SaleBonusHero({
  bonus,
  vendas,
  daily,
  team,
  monthly,
  ateHoje,
}: {
  bonus: NonNullable<ReportDTO['saleBonus']>;
  /** Vendas do período, também as que não pagam; a marcada e ainda não registrada vem em `bonus.semValor`. */
  vendas: number;
  daily: ReportDTO['daily'];
  team: boolean;
  monthly: boolean;
  ateHoje: boolean;
}) {
  const byDay = new Map(bonus.daily.map((d) => [d.date, d.cents]));
  const parts = team
    ? (bonus.bySdr ?? []).map((r) => `${r.name} ${money(r.cents)}`)
    : bonus.byProduct.map((r) => `${r.name} ${r.count}×`);
  return (
    <RevenueHero
      daily={daily}
      previous={[]}
      monthly={monthly}
      ateHoje={ateHoje}
      title="Valor a receber por venda feita"
      value={(d) => byDay.get(d.date) ?? 0}
      dayLabel="Valor do dia"
      foot={
        bonus.count ? (
          <>
            {parts.join(' · ')} · {bonus.count}{' '}
            {bonus.count === 1 ? 'venda feita' : 'vendas feitas'}
          </>
        ) : vendas || bonus.semValor ? (
          'Nenhuma venda com valor a receber no período'
        ) : (
          'Nenhuma venda feita no período'
        )
      }
    />
  );
}

function greeting(name?: string) {
  const h = Number(
    new Intl.DateTimeFormat('pt-BR', { timeZone: SP, hour: 'numeric', hourCycle: 'h23' }).format(
      new Date(),
    ),
  );
  const hi = h < 12 ? 'Bom dia' : h < 18 ? 'Boa tarde' : 'Boa noite';
  return name ? `${hi}, ${name.split(' ')[0]}` : hi;
}

const todayLabel = () =>
  new Intl.DateTimeFormat('pt-BR', {
    timeZone: SP,
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  }).format(new Date());
const monthName = () => {
  const m = new Intl.DateTimeFormat('pt-BR', { timeZone: SP, month: 'long' }).format(new Date());
  return m.charAt(0).toUpperCase() + m.slice(1);
};

export function Reports({
  initial,
  catalog,
  products,
  head,
  role,
  dashboard = false,
  name,
  activity,
  layout,
  prefs,
  initialFilters = {},
  months = [],
  photos,
  comoSdr = false,
  soSdr = false,
}: {
  initial: ReportDTO;
  catalog: LeadCatalog;
  products: ProductDTO[];
  head: boolean;
  role: Role;
  /** Quem atua como SDR (também o SDR e Closer, NPAC-90): baixa o próprio relatório em Excel (NPAC-95). */
  comoSdr?: boolean;
  /** Só SDR (sem "Atua como Closer"): o Excel substitui o CSV do período. */
  soSdr?: boolean;
  dashboard?: boolean;
  /** Primeiro nome para a saudação do dashboard. */
  name?: string;
  /** Feed da equipe; só vem para Head. */
  activity?: TeamActivityDTO;
  /** Ordem salva dos cards do dashboard (cookie da pessoa). */
  layout?: { cookie: string; saved?: string };
  /** Filtros lembrados (NPAC-46): cookie da tela, valor que o servidor usou e se ele vence. */
  prefs?: { cookie: string; value: string; force?: boolean };
  /** Filtros lembrados já aplicados na busca do servidor (sem o período padrão). */
  initialFilters?: Record<string, string>;
  /** Meses fechados de "Outro mês" no Dashboard (NPAC-88, 1A), do mais recente ao primeiro. */
  months?: { mes: string; rotulo: string }[];
  /** Fotos da equipe (NPAC-53) para a mesa dos closers, a tabela por SDR e o feed. */
  photos?: TeamPhotos;
}) {
  const [data, setData] = useState(initial),
    [periodo, setPeriodo] = useState<Periodo>(
      initialFilters.mes ?? initialFilters.preset ?? 'MONTH',
    ),
    [sdrId, setSdrId] = useState(initialFilters.sdrId ?? ''),
    [filters, setFilters] = useState<Record<string, string>>(() =>
      dashboard
        ? { ...periodFilters(periodo), ...(sdrId ? { sdrId } : {}) }
        : { period: 'MONTH', ...initialFilters },
    ),
    [formKey, setFormKey] = useState(0),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [copied, setCopied] = useState(false);
  const productIds = useMemo(() => products.map((p) => p.id), [products]);
  /** Regras do cookie da tela: o que o Dashboard ou o formulário dos Relatórios mostram. */
  const rules = dashboard
    ? dashboardMesRules(dashboardRules(catalog, head))
    : reportRules(catalog, productIds);
  const screen = dashboard ? 'dashboard' : 'reports';
  const remember = (values: Record<string, string>) => {
    if (prefs?.cookie) rememberPrefs(screen, prefs.cookie, writePrefs(values, rules));
  };
  async function load(selected = filters) {
    setData(await clientApi<ReportDTO>('/api/reports/search', 'POST', selected));
  }
  useCrmRefresh(() => load());
  /** Dashboard: troca o período (atalho ou mês fechado); o SDR escolhido pela liderança acompanha. */
  async function pick(p: Periodo, sdr = sdrId) {
    const f = { ...periodFilters(p), ...(sdr ? { sdrId: sdr } : {}) };
    setPeriodo(p);
    setSdrId(sdr);
    setFilters(f);
    remember({ ...periodPrefs(p, brasiliaDay()), sdrId: sdr });
    setBusy(true);
    setError('');
    try {
      await load(f);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const form = useRef<HTMLFormElement>(null);
  const read = (el: HTMLFormElement) =>
    Object.fromEntries([...new FormData(el)].map(([k, v]) => [k, String(v)]).filter(([, v]) => v));
  /** Exportações usam o que está selecionado no formulário, mesmo sem clicar em "Atualizar". */
  const selected = () => (form.current ? read(form.current) : filters);
  async function exportPeriod() {
    setBusy(true);
    setError('');
    try {
      await downloadCsv('/api/reports/export', selected(), 'npac-relatorio-periodo.csv');
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  // Relatório do SDR em Excel (NPAC-95): a liderança baixa o do SDR escolhido ou o da equipe; o SDR, o dele.
  const relatorioSdr = head
    ? filters.sdrId
      ? 'Exportar relatório do SDR (Excel)'
      : 'Exportar relatório da equipe (Excel)'
    : comoSdr
      ? 'Exportar meu relatório (Excel)'
      : null;
  async function exportSdr() {
    setBusy(true);
    setError('');
    try {
      await downloadCsv('/api/reports/sdr-xlsx', selected(), 'relatorio-sdr.xlsx');
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  // Só a resposta da última busca vale (o filtro aplica a cada mudança).
  const seq = useRef(0);
  async function apply(f: Record<string, string>) {
    const mine = ++seq.current;
    setFilters(f);
    remember(f);
    setBusy(true);
    setError('');
    try {
      const fresh = await clientApi<ReportDTO>('/api/reports/search', 'POST', f);
      if (mine === seq.current) setData(fresh);
    } catch (e) {
      if (mine === seq.current) setError((e as Error).message);
    } finally {
      if (mine === seq.current) setBusy(false);
    }
  }
  /** Relatórios: o filtro vale ao escolher (NPAC-46); intervalo só com as duas datas. */
  function changed(el: HTMLFormElement) {
    const f = read(el);
    if (f.period === 'RANGE' && !(f.from && f.to)) return;
    void apply(f);
  }
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    changed(e.currentTarget);
  }
  function clearFilters() {
    setFormKey((k) => k + 1);
    void apply({ period: 'MONTH' });
  }
  // Voltar do navegador reaproveita a página antiga: o cookie tem a escolha mais recente.
  const boot = useRef({ prefs, rules, dashboard, pick, apply });
  useEffect(() => {
    const { prefs, rules, dashboard, pick, apply } = boot.current;
    if (!prefs?.cookie) return;
    if (prefs.force) {
      rememberPrefs(dashboard ? 'dashboard' : 'reports', prefs.cookie, prefs.value);
      return;
    }
    const saved = readPreference(prefs.cookie, prefs.value) ?? '';
    if (saved === prefs.value) return;
    const f = readPrefs(saved, rules);
    if (dashboard) {
      // Mês fechado só no dia em que foi escolhido (NPAC-88, 2A): o de outro dia é o mês atual.
      const hoje = brasiliaDay();
      const p: Periodo = mesLembrado(f, hoje) ?? f.preset ?? 'MONTH';
      const sdr = f.sdrId ?? '';
      if (writePrefs({ ...periodPrefs(p, hoje), sdrId: sdr }, rules) === prefs.value)
        rememberPrefs('dashboard', prefs.cookie, prefs.value);
      else void pick(p, sdr);
      return;
    }
    if (f.period === 'RANGE' && !(f.from && f.to)) {
      delete f.period;
      delete f.from;
      delete f.to;
    }
    if (writePrefs(f, rules) === prefs.value) {
      rememberPrefs('reports', prefs.cookie, prefs.value);
      return;
    }
    setFormKey((k) => k + 1);
    void apply({ period: 'MONTH', ...f });
  }, []);
  const filtered = !dashboard && !!writePrefs(filters, rules);
  async function copy() {
    setError('');
    try {
      const { text } = await clientApi<{ text: string }>(
        '/api/reports/summary',
        'POST',
        selected(),
      );
      await navigator.clipboard.writeText(text);
      setCopied(true);
    } catch (e) {
      setError((e as Error).message);
    }
  }
  const m = data.metrics;
  // Pedido do cliente (04/11): SDR vê comparecimento, não venda; Closer segue igual; liderança vê os dois.
  // Quem é SDR e Closer (NPAC-90) vê a tela do closer e o que ganha como SDR (`asSdr`, só dele).
  const asSdr = data.asSdr;
  const sdr = role === 'SDR' && !asSdr;
  const hiddenCards = new Set<string>(
    sdr
      ? ['kpi-sold', 'kpi-received', 'revenue', 'products']
      : asSdr
        ? ['kpi-done', 'kpi-missed']
        : role === 'CLOSER'
          ? // Renda extra (NPAC-48): o SDR vê a dele e a liderança a de todos; o closer não.
            ['kpi-done', 'kpi-missed', 'meeting-value', 'sale-bonus']
          : [],
  );
  // Valor por reunião realizada: o do relatório, ou só o dos leads dele para quem é SDR e Closer.
  const ganhoDia = new Map(asSdr?.daily.map((d) => [d.date, d.meetingValueCents]));
  const meetingDaily = asSdr
    ? data.daily.map((d) => ({ ...d, meetingValueCents: ganhoDia.get(d.date) ?? 0 }))
    : data.daily;
  const realizadas = asSdr ? asSdr.done : (m.done ?? 0);
  const valorReunioes = (asSdr ?? m).meetingValueCents;
  const bonus: NonNullable<ReportDTO['saleBonus']> = data.saleBonus ?? {
    cents: 0,
    count: 0,
    byProduct: [],
    daily: [],
  };
  /** Mês fechado (NPAC-88): os balões mostram o mês inteiro, sem o "Hoje" no fim da linha. */
  const fechado = mesFechado(periodo);
  const mensal = periodo === 'MONTH' || fechado;
  const dashCards: BoardCard[] = !dashboard
    ? []
    : [
        ...(
          [
            [
              'kpi-leads',
              'Leads novos',
              m.leads ?? 0,
              `P0 ${m.p0 ?? 0} · P1 ${m.p1 ?? 0} · P2 ${m.p2 ?? 0} · Descobrindo ${m.descobrindo ?? 0}`,
              'leads',
              chartColors.volume,
            ],
            [
              'kpi-meetings',
              'Reuniões agendadas',
              m.meetings ?? 0,
              `${m.direct ?? 0} diretas · ${m.follow ?? 0} do follow`,
              'meetings',
              chartColors.volume,
            ],
            [
              'kpi-sold',
              'Vendido',
              m.soldCents ?? 0,
              `${m.sales ?? 0} vendas · conversão ${((m.conversionBps ?? 0) / 100).toFixed(0)}%`,
              'soldCents',
              chartColors.money,
            ],
            [
              'kpi-received',
              'Recebido',
              m.receivedCents ?? 0,
              `A receber: ${money(m.outstandingCents ?? 0)}`,
              'receivedCents',
              chartColors.money,
            ],
            [
              'kpi-done',
              'Reuniões realizadas',
              m.done ?? 0,
              `Comparecimento ${((m.attendanceBps ?? 0) / 100).toFixed(0)}% das reuniões decididas`,
              'meetings',
              chartColors.volume,
            ],
            [
              'kpi-missed',
              'No-show / Remarcados',
              (m.noShow ?? 0) + (m.rescheduled ?? 0),
              `${m.noShow ?? 0} no-show · ${m.rescheduled ?? 0} remarcados`,
              'meetings',
              chartColors.volume,
            ],
          ] as const
        ).map(([id, label, value, foot, key, color], i): BoardCard => ({
          id,
          title: label,
          size: 'kpi',
          node: (
            <article className="glass-card flex flex-col gap-1 p-5">
              <p className="text-sm text-ink2">{label}</p>
              <p
                className={`text-3xl font-bold tracking-tight tabular-nums ${key.endsWith('Cents') ? 'text-gold-deep' : ''}`}
              >
                <CountUp
                  value={value}
                  format={key.endsWith('Cents') ? money : undefined}
                  delay={230 + i * 70}
                />
              </p>
              <p className="text-xs text-ink2">{foot}</p>
              <Sparkline values={data.daily.map((d) => d[key] ?? 0)} color={color} />
            </article>
          ),
        })),
        {
          id: 'revenue',
          title: 'Faturamento acumulado',
          size: 'wide',
          node: (
            <RevenueHero
              daily={data.daily}
              previous={data.previousDaily}
              receivedCents={m.receivedCents ?? 0}
              outstandingCents={m.outstandingCents ?? 0}
              monthly={mensal}
              ateHoje={!fechado}
            />
          ),
        },
        {
          id: 'meeting-value',
          title: 'Valor a receber por reunião realizada',
          size: 'wide',
          node: (
            <RevenueHero
              daily={meetingDaily}
              previous={[]}
              monthly={mensal}
              ateHoje={!fechado}
              title="Valor a receber por reunião realizada"
              value={(d) => d.meetingValueCents ?? 0}
              dayLabel="Valor do dia"
              foot={
                <>
                  P0 R$ 9 · P1 R$ 7 · P2 R$ 5 · Descobrindo renda R$ 0 por reunião realizada ·{' '}
                  {realizadas} {realizadas === 1 ? 'realizada' : 'realizadas'}
                  {asSdr && ' nos seus leads'}
                  {realizadas > 0 && !valorReunioes && ', sem valor a receber'}
                </>
              }
            />
          ),
        },
        {
          id: 'sale-bonus',
          title: 'Valor a receber por venda feita',
          size: 'wide',
          node: (
            <SaleBonusHero
              bonus={bonus}
              vendas={m.sales ?? 0}
              daily={data.daily}
              team={head && !sdrId}
              monthly={mensal}
              ateHoje={!fechado}
            />
          ),
        },
        {
          id: 'funnel',
          title: 'Funil',
          size: 'narrow',
          node: (
            <ChartCard
              title="Funil"
              subtitle={`No-show ${noShowPct(m.noShowBps)} das reuniões marcadas`}
            >
              <Funnel metrics={m} />
            </ChartCard>
          ),
        },
        {
          id: 'daily-leads',
          title: 'Leads novos por dia',
          size: 'wide',
          node: (
            <ChartCard title="Leads novos por dia">
              <DailyBars daily={data.daily} field="leads" label="Leads" />
            </ChartCard>
          ),
        },
        {
          id: 'tiers',
          title: 'Perfil dos leads',
          size: 'narrow',
          node: (
            <ChartCard title="Perfil dos leads">
              <TierDonut
                p0={m.p0 ?? 0}
                p1={m.p1 ?? 0}
                p2={m.p2 ?? 0}
                descobrindo={m.descobrindo ?? 0}
              />
            </ChartCard>
          ),
        },
        {
          id: 'closers',
          title: 'Mesa dos closers',
          size: 'half',
          node: <CloserDesk rows={data.byCloser} photos={photos} />,
        },
        {
          id: 'sdrs',
          title: 'Pré-vendas',
          size: 'half',
          node: (
            <SdrTable
              photos={photos}
              rows={data.bySdr}
              period={
                periodo === 'TODAY'
                  ? 'Hoje'
                  : periodo === 'WEEK'
                    ? 'Últimos 7 dias'
                    : fechado
                      ? (months.find((x) => x.mes === periodo)?.rotulo ?? periodo)
                      : monthName()
              }
            />
          ),
        },
        {
          id: 'products',
          title: 'Produtos',
          size: 'narrow',
          node: (
            <ChartCard title="Produtos" subtitle="Vendido por produto">
              <RankBars
                rows={data.byProduct}
                value={(r) => r.soldCents ?? 0}
                format={money}
                color={chartColors.money}
                detail={(r) => `${r.sales}×`}
              />
            </ChartCard>
          ),
        },
        ...(activity
          ? [
              {
                id: 'feed',
                title: 'Atividade da equipe',
                size: 'wide',
                node: <TeamFeed initial={activity} photos={photos} />,
              } satisfies BoardCard,
            ]
          : []),
      ];
  // Ordem padrão: estável entre renderizações (o feed só existe para a liderança).
  const hasFeed = !!activity;
  const dashIds = useMemo(
    () =>
      DASH_CARDS.filter((id) => dashboard && (id !== 'feed' || hasFeed) && !hiddenCards.has(id)),
    [dashboard, hasFeed, role],
  );
  const cards = sdr
    ? [
        ['Leads novos', String(m.leads ?? 0)],
        ['Agendamentos', String(m.meetings ?? 0)],
        ['Reuniões realizadas', String(m.done ?? 0)],
        ['No-show / Remarcados', String((m.noShow ?? 0) + (m.rescheduled ?? 0))],
        ['Valor a receber por reunião realizada', money(m.meetingValueCents ?? 0)],
        // Renda extra das vendas que o SDR marcou (NPAC-51): o mesmo valor do balão do Dashboard.
        ['Valor a receber por venda feita', money(bonus.cents)],
      ]
    : [
        ['Leads novos', String(m.leads ?? 0)],
        ['Agendamentos', String(m.meetings ?? 0)],
        ['Vendas', String(m.sales ?? 0)],
        ['Vendido', money(m.soldCents ?? 0)],
        ['Recebido no período', money(m.receivedCents ?? 0)],
        ['A receber das vendas do período', money(m.outstandingCents ?? 0)],
        ...(asSdr
          ? [
              ['Valor a receber por reunião realizada', money(asSdr.meetingValueCents)],
              ['Valor a receber por venda feita', money(bonus.cents)],
            ]
          : []),
      ];
  const page = (
    <div className="flex w-full flex-col gap-5">
      {dashboard ? (
        <header className="reveal flex flex-wrap items-end justify-between gap-4">
          <div className="min-w-0">
            <h1 className="text-[34px] font-bold tracking-tight">{greeting(name)}</h1>
            <p className="text-sm text-ink2 first-letter:uppercase">
              {head
                ? (catalog.team.find((u) => u.id === sdrId)?.name ?? 'Toda a equipe')
                : 'Seu escopo'}{' '}
              · {todayLabel()}
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-end gap-2">
            <RestoreOrder />
            {head && (
              <select
                aria-label="SDR"
                value={sdrId}
                disabled={busy}
                onChange={(e) => void pick(periodo, e.target.value)}
                className="min-h-11 rounded-full border border-line bg-[var(--on)] px-4 text-sm font-semibold text-ink transition-colors hover:border-ink2/40"
              >
                <option value="">Todos os SDRs</option>
                {catalog.team
                  .filter((u) => u.canProspect)
                  .map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.name}
                    </option>
                  ))}
              </select>
            )}
            {months.length > 0 && (
              // "Outro mês" (NPAC-88): mês já fechado ao lado dos atalhos; escolhido, fica dourado.
              <label
                className={`flex min-h-11 items-center gap-2 rounded-full border bg-[var(--on)] pl-3.5 text-sm font-semibold text-ink transition-colors ${
                  fechado
                    ? 'border-gold-deep shadow-[0_2px_10px_rgba(0,0,0,.08)]'
                    : 'border-line hover:border-ink2/40'
                }`}
              >
                <svg
                  viewBox="0 0 16 16"
                  aria-hidden="true"
                  className={`size-4 flex-none ${fechado ? 'text-gold-deep' : 'text-ink2'}`}
                >
                  <rect
                    x="2.25"
                    y="3.25"
                    width="11.5"
                    height="10.5"
                    rx="2.25"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.5"
                  />
                  <path
                    d="M2.5 6.75h11M5.5 1.75v3M10.5 1.75v3"
                    stroke="currentColor"
                    strokeWidth="1.5"
                    strokeLinecap="round"
                  />
                </svg>
                <select
                  aria-label="Outro mês"
                  value={fechado ? periodo : ''}
                  disabled={busy}
                  onChange={(e) => e.target.value && void pick(e.target.value)}
                  className="min-h-11 cursor-pointer rounded-full border-0 bg-transparent pr-4 font-semibold text-ink outline-none [field-sizing:content]"
                >
                  <option value="" disabled hidden>
                    Outro mês
                  </option>
                  {months.map((x) => (
                    <option key={x.mes} value={x.mes}>
                      {x.rotulo}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <div
              role="group"
              aria-label="Período"
              aria-busy={busy}
              className="grid grid-cols-3 gap-1 rounded-full bg-black/5 p-1 dark:bg-white/10"
            >
              {(['TODAY', 'WEEK', 'MONTH'] as const).map((p) => (
                <button
                  key={p}
                  type="button"
                  aria-pressed={periodo === p}
                  disabled={busy}
                  onClick={() => void pick(p)}
                  className={`toque min-h-9 rounded-full px-4 text-sm font-semibold whitespace-nowrap transition-all first-letter:uppercase ${
                    periodo === p
                      ? 'bg-[var(--on)] text-ink shadow-[0_2px_10px_rgba(0,0,0,.08)]'
                      : 'text-ink2'
                  }`}
                >
                  {p === 'TODAY' ? 'Hoje' : p === 'WEEK' ? '7 dias' : monthName()}
                </button>
              ))}
            </div>
          </div>
        </header>
      ) : (
        <>
          <h1 className="text-[34px] font-bold tracking-tight">Relatórios</h1>
          <p className="text-sm text-ink2">
            Resultados no seu escopo. Datas e períodos no horário de Brasília.
          </p>
        </>
      )}
      {!dashboard && (
        <form
          key={formKey}
          ref={form}
          className="glass-card p-4"
          onSubmit={submit}
          onChange={(e) => changed(e.currentTarget)}
        >
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4 3xl:grid-cols-5">
            <Field label="Período do relatório">
              <select name="period" className={control} defaultValue={filters.period ?? 'MONTH'}>
                <option value="MONTH">Mês até hoje</option>
                <option value="TODAY">Hoje</option>
                <option value="RANGE">Intervalo</option>
              </select>
            </Field>
            <Field label="De">
              <input name="from" type="date" className={control} defaultValue={filters.from} />
            </Field>
            <Field label="Até">
              <input name="to" type="date" className={control} defaultValue={filters.to} />
            </Field>
            {
              <>
                <Field label="SDR do relatório">
                  <select name="sdrId" className={control} defaultValue={filters.sdrId ?? ''}>
                    {/* SDR vê só ele (NPAC-66): o vazio é o escopo dele, a API já fica nele. */}
                    <option value="">{catalog.sdrFixo ?? 'Todos no meu escopo'}</option>
                    {!catalog.sdrFixo &&
                      catalog.team
                        .filter((u) => u.canProspect)
                        .map((u) => (
                          <option key={u.id} value={u.id}>
                            {u.name}
                          </option>
                        ))}
                  </select>
                </Field>
                <Field label="Closer do relatório">
                  <select name="closerId" className={control} defaultValue={filters.closerId ?? ''}>
                    <option value="">Todos no meu escopo</option>
                    {catalog.team
                      .filter((u) => u.canClose)
                      .map((u) => (
                        <option key={u.id} value={u.id}>
                          {u.name}
                        </option>
                      ))}
                  </select>
                </Field>
                <Field label="Etapa do relatório">
                  <select name="stage" className={control} defaultValue={filters.stage ?? ''}>
                    <option value="">Todas</option>
                    {catalog.stages.map((s) => (
                      <option key={s.id} value={s.key}>
                        {s.label}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field label="Perfil do relatório">
                  <select name="tier" className={control} defaultValue={filters.tier ?? ''}>
                    <option value="">Todos</option>
                    {TIERS.map((t) => (
                      <option key={t} value={t}>
                        {TIER_LABELS[t]}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field label="Origem do relatório">
                  <select name="source" className={control} defaultValue={filters.source ?? ''}>
                    <option value="">Todas</option>
                    {[...LEAD_SOURCE_OPTIONS, ...LEGACY_LEAD_SOURCES, FORM_LEAD_SOURCE].map((s) => (
                      <option key={s} value={s}>
                        {LEAD_SOURCE_LABELS[s]}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field label="Produto do relatório">
                  <select
                    name="productId"
                    className={control}
                    defaultValue={filters.productId ?? ''}
                  >
                    <option value="">Todos</option>
                    {products.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </Field>
              </>
            }
          </div>
          <div className="mt-4 flex flex-wrap items-start gap-3">
            {filtered && (
              <button type="button" className={quietButton} onClick={clearFilters}>
                Limpar filtros
              </button>
            )}
            {relatorioSdr && (
              <button
                type="button"
                className={quietButton}
                disabled={busy}
                onClick={() => void exportSdr()}
              >
                {relatorioSdr}
              </button>
            )}
            {/* O só SDR tem tudo isso (e mais) no relatório em Excel; liderança e closer seguem com o CSV. */}
            {!soSdr && (
              <button
                type="button"
                className={quietButton}
                disabled={busy}
                onClick={() => void exportPeriod()}
              >
                Exportar relatório do período
              </button>
            )}
            <button
              type="button"
              className={quietButton}
              disabled={busy}
              onClick={() => void copy()}
            >
              {copied ? 'Resumo copiado' : 'Copiar resumo sem telefone'}
            </button>
            <button type="button" className={quietButton} onClick={() => window.print()}>
              Imprimir / salvar PDF
            </button>
            {head && (
              <CsvExport
                label="CSV com contatos"
                align="left"
                endpoint="/api/reports/csv"
                filename="npac-relatorio.csv"
                options={[
                  {
                    label: 'Só o período',
                    body: () => {
                      const f = selected();
                      return { period: f.period, from: f.from, to: f.to };
                    },
                  },
                  { label: 'Com os filtros atuais', body: () => selected() },
                  { label: 'Tudo', body: () => ({ period: 'ALL' }) },
                ]}
              />
            )}
          </div>
        </form>
      )}
      <FormError message={error} />
      {dashboard ? (
        <DashboardBoard cards={dashCards.filter((c) => !hiddenCards.has(c.id))} />
      ) : (
        <>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3 4xl:grid-cols-6">
            {cards.map(([label, value], i) => (
              <article key={label} className="glass-card p-5">
                <p className="text-sm text-ink2">{label}</p>
                <p
                  className={`mt-2 text-3xl font-bold tracking-tight ${(sdr ? i >= 4 : i >= 3) ? 'text-gold-deep' : ''}`}
                >
                  {value}
                </p>
              </article>
            ))}
          </div>
          <section className="glass-card flex flex-wrap gap-x-8 gap-y-3 p-5 text-sm">
            <span>
              P0: <b>{m.p0}</b> · P1: <b>{m.p1}</b> · P2: <b>{m.p2}</b> · Descobrindo renda:{' '}
              <b>{m.descobrindo ?? 0}</b>
            </span>
            <span>
              Direto: <b>{m.direct}</b> · Follow: <b>{m.follow}</b>
            </span>
            <span>
              Realizadas: <b>{m.done}</b> · No-show: <b>{m.noShow}</b>
            </span>
            <span>
              Comparecimento: <b>{((m.attendanceBps ?? 0) / 100).toFixed(2)}%</b> das decididas ·
              No-show: <b>{noShowPct(m.noShowBps)}</b> das marcadas
            </span>
            {m.conversionBps !== undefined && (
              <span>
                Conversão: <b>{(m.conversionBps / 100).toFixed(2)}%</b>
              </span>
            )}
          </section>
          <div className="grid items-start gap-5 2xl:grid-cols-2">
            <Breakdown title="Por SDR" rows={data.bySdr} />
            <Breakdown title="Por closer" rows={data.byCloser} />
            <Breakdown title="Por produto" rows={data.byProduct} />
          </div>
        </>
      )}
      {!dashboard && (
        <>
          <section className="glass-card p-5">
            <h2 className="mb-4 text-lg font-bold">
              Leads novos do período · página {data.page} de{' '}
              {Math.max(1, Math.ceil(data.totalLeads / data.pageSize))}
            </h2>
            <ul className="divide-y divide-line">
              {data.leads.map((l) => (
                <li key={l.id} className="flex flex-wrap justify-between gap-2 py-3 text-sm">
                  <Link className="font-semibold" href={`/leads/${l.id}`}>
                    {l.name}
                  </Link>
                  <span className="text-ink2">
                    {l.stage} · {TIER_LABELS[l.tier as Tier] ?? l.tier}
                  </span>
                </li>
              ))}
            </ul>
            {data.totalLeads > data.pageSize && (
              <nav aria-label="Páginas do relatório" className="mt-4 flex gap-3">
                {[data.page - 1, data.page + 1]
                  .filter((p) => p >= 1 && (p - 1) * data.pageSize < data.totalLeads)
                  .map((p) => (
                    <button
                      key={p}
                      className={quietButton}
                      disabled={busy}
                      onClick={async () => {
                        const next = { ...filters, page: String(p) };
                        setBusy(true);
                        setError('');
                        try {
                          await load(next);
                          setFilters(next);
                        } catch (e) {
                          setError((e as Error).message);
                        } finally {
                          setBusy(false);
                        }
                      }}
                    >
                      {p < data.page ? 'Anterior' : 'Próxima'}
                    </button>
                  ))}
              </nav>
            )}
          </section>
        </>
      )}
    </div>
  );
  return dashboard ? (
    <BoardProvider defaults={dashIds} saved={layout?.saved} cookie={layout?.cookie ?? ''}>
      {page}
    </BoardProvider>
  ) : (
    page
  );
}
