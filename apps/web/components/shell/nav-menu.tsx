import { ACOMPANHAMENTO_ITEM, ADMIN_ITEM, SIDEBAR_ITEMS, svg, type NavItem } from './nav-items';

// Só o servidor importa este arquivo (sidebar e layout, que entrega o Ctrl+K pronto). Fica fora
// de nav-items.tsx, que a barra inferior leva para o cliente: o JS de /leads tem teto de 150 KB.

const icone = (d: string) => svg(<path d={d} />);

const item = (href: string, label: string, d: string, section?: NavItem['section']): NavItem => ({
  href: `/acompanhamento/${href}`,
  label,
  ready: true,
  icon: icone(d),
  section,
  // "Em breve" é uma tela de aviso, quase nunca aberta: não vale duas requisições a cada página.
  ...(section === 'Em breve' ? { semPrefetch: true } : {}),
});

/** As 11 abas do módulo (D8). Envios físicos saiu do "Em breve" no NPAC-56. */
const ACOMPANHAMENTO_ABAS: NavItem[] = [
  item('fila', 'Fila do dia', 'M4 6h16M4 12h16M4 18h10'),
  item(
    'mentorados',
    'Mentorados',
    'M16 19v-1a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v1M9 10a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7M22 19v-1a4 4 0 0 0-3-3.8M16 3.2a3.5 3.5 0 0 1 0 6.6',
  ),
  { ...item('ficha', 'Ficha do mentorado', 'M6 3h9l4 4v14H6zM9 12h7M9 16h7'), semPrefetch: true },
  // NPAC-75: a tela Onboarding virou Dashboard (indicadores no topo, funil embaixo); o endereço é o mesmo.
  item('onboarding', 'Dashboard', 'M4 4h7v9H4zM13 4h7v5h-7zM13 11h7v9h-7zM4 15h7v5H4z'),
  item('plano', 'Plano dos 12 meses', 'M4 6h16v15H4zM4 10h16M9 3v4M15 3v4'),
  item('reunioes', 'Reuniões', 'M3 7h13v10H3zM16 11l5-3v8l-5-3'),
  item('pmes', 'PMEs e ciclos', 'M12 3a9 9 0 1 0 9 9M12 7v5l3 2'),
  item('envios', 'Envios físicos', 'M3 8l9-5 9 5v8l-9 5-9-5zM3 8l9 5 9-5M12 13v8'),
  // NPAC-79: saiu do "Em breve"; só Admin e Acompanhamento.
  item(
    'renovacoes',
    'Renovações e gestão',
    'M4 12a8 8 0 0 1 14-5l2 2M20 12a8 8 0 0 1-14 5l-2-2M20 4v5h-5M4 20v-5h5',
  ),
  item(
    'em-breve/linha-do-tempo',
    'Linha do tempo e conquistas',
    'M4 6h16M4 12h10M4 18h7',
    'Em breve',
  ),
  item('em-breve/eventos', 'Eventos e agenda', 'M5 4h14v17H5zM5 9h14', 'Em breve'),
];

const PMES_HREF = '/acompanhamento/pmes';
const ENVIOS_HREF = '/acompanhamento/envios';
/** Abas da gestão (Admin, Acompanhamento e Operação): a 7 (E22) e Envios físicos (NPAC-56). */
const SO_GESTAO = [PMES_HREF, ENVIOS_HREF];
const RENOVACOES_HREF = '/acompanhamento/renovacoes';

const CONFIGURACOES = item(
  'configuracoes',
  'Configurações',
  'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6M12 3v3M12 18v3M3 12h3M18 12h3',
  'Admin',
);

/**
 * Painel comercial (NPAC-97): item próprio da liderança, logo abaixo de Relatórios (Gabriel, 02/12/2026).
 * O endereço fica embaixo de /relatorios; por isso Relatórios ganha `match: '/relatorios$'` (acende só
 * em /relatorios) quando o Painel aparece. Sem campo novo no NavLink: o JS de /leads está no teto.
 */
export const PAINEL_ITEM: NavItem = {
  href: '/relatorios/painel',
  label: 'Painel comercial',
  ready: true,
  icon: icone('M3 15a9 9 0 0 1 18 0M12 15l4.5-4.5M7 19h10'),
};

/** Relatórios (só o próprio endereço) seguido do Painel comercial, para a liderança. */
export function comPainel(itens: NavItem[]): NavItem[] {
  return itens.flatMap((i) =>
    i.href === '/relatorios' ? [{ ...i, match: '/relatorios$' }, PAINEL_ITEM] : [i],
  );
}

type Opcoes = {
  head: boolean;
  mentoria: boolean;
  commercial?: boolean;
  /** Selo de Admin no módulo: mostra Configurações. */
  mentoriaAdmin?: boolean;
  /** Admin, Acompanhamento e Operação: a aba 7 "PMEs e ciclos" (E22) e Envios físicos. */
  mentoriaCiclos?: boolean;
  /** Cargo Envios (NPAC-56): só a aba Envios físicos. */
  soEnvios?: boolean;
  /** Admin e Acompanhamento: a aba "Renovações e gestão" (NPAC-79). */
  mentoriaRenovacoes?: boolean;
};

/**
 * Itens da sidebar para a pessoa. Quem não usa o comercial (cargo Acompanhamento) vê só as telas
 * do módulo, soltas (Gabriel, 05/11/2026). Para a Diretoria, o item do módulo leva as telas como
 * sub-itens.
 */
export function navItems(opts: Opcoes): NavItem[] {
  const abas = opts.soEnvios
    ? ACOMPANHAMENTO_ABAS.filter((a) => a.href === ENVIOS_HREF)
    : [
        ...ACOMPANHAMENTO_ABAS.filter(
          (a) =>
            (opts.mentoriaCiclos || !SO_GESTAO.includes(a.href)) &&
            (opts.mentoriaRenovacoes || a.href !== RENOVACOES_HREF),
        ),
        ...(opts.mentoriaAdmin ? [CONFIGURACOES] : []),
      ];
  if (opts.commercial === false) return opts.mentoria ? abas : [];
  return [
    ...(opts.head ? comPainel(SIDEBAR_ITEMS) : SIDEBAR_ITEMS),
    ...(opts.mentoria ? [{ ...ACOMPANHAMENTO_ITEM, children: abas }] : []),
    ...(opts.head ? [ADMIN_ITEM] : []),
  ];
}

export type PaletteItem = { href: string; label: string; icon: React.ReactNode };

/**
 * Destinos do Ctrl+K: a navegação achatada. As telas do módulo aparecem como
 * "Acompanhamento · <tela>" (o pai some: abre a mesma tela que a primeira do módulo).
 */
export function paletteItems(opts: Opcoes): PaletteItem[] {
  const modulo = (n: NavItem) => ({
    href: n.href,
    label: `${ACOMPANHAMENTO_ITEM.label} · ${n.label}`,
    icon: n.icon,
  });
  return [
    ...navItems(opts).flatMap((n) =>
      n.children
        ? n.children.map(modulo)
        : n.href.startsWith(ACOMPANHAMENTO_ITEM.match!)
          ? [modulo(n)]
          : [{ href: n.href, label: n.label, icon: n.icon }],
    ),
    // Meu perfil (NPAC-53): para todos os cargos, fora do menu (fica no rodapé da sidebar).
    { href: '/conta/perfil', label: 'Meu perfil', icon: PERFIL_ICON },
  ];
}

const PERFIL_ICON = (
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.8"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <path d="M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 21a8 8 0 0 1 16 0" />
  </svg>
);
