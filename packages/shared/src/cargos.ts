/**
 * Cargo em um passo (spec 2026-11-11-cargos-design): um campo só, agrupado por área. Os cargos do
 * Acompanhamento gravam `role = ACOMPANHAMENTO` + o perfil do módulo (`mentoria_perfis`). Sem zod:
 * legível no cliente (`@npac/shared/cargos`). Fonte única dos rótulos e dicas do Admin, pedido de
 * acesso, Mais e Equipe.
 */
import { isLeader, type Role } from './enums.js';
import type { Perfil } from './mentoria/enums.js';

export const CARGOS = [
  'SDR',
  'CLOSER',
  'HEAD',
  'DIRETOR',
  'ACOMPANHAMENTO',
  'OPERACAO',
  'ESPECIALISTA',
  'MENTOR',
  'ENVIOS',
] as const;
export type Cargo = (typeof CARGOS)[number];

export const AREAS = ['COMERCIAL', 'ACOMPANHAMENTO'] as const;
export type Area = (typeof AREAS)[number];
export const AREA_LABEL: Record<Area, string> = {
  COMERCIAL: 'Comercial',
  ACOMPANHAMENTO: 'Acompanhamento',
};

export type CargoInfo = {
  label: string;
  area: Area;
  role: Role;
  perfil: Perfil | null;
};

export const CARGO_INFO: Record<Cargo, CargoInfo> = {
  SDR: {
    label: 'SDR',
    area: 'COMERCIAL',
    role: 'SDR',
    perfil: null,
  },
  CLOSER: {
    label: 'Closer',
    area: 'COMERCIAL',
    role: 'CLOSER',
    perfil: null,
  },
  HEAD: {
    label: 'Head',
    area: 'COMERCIAL',
    role: 'HEAD',
    perfil: null,
  },
  DIRETOR: {
    label: 'Diretoria',
    area: 'COMERCIAL',
    role: 'DIRETOR',
    perfil: null,
  },
  ACOMPANHAMENTO: {
    label: 'Acompanhamento',
    area: 'ACOMPANHAMENTO',
    role: 'ACOMPANHAMENTO',
    perfil: 'ACOMPANHAMENTO',
  },
  OPERACAO: {
    label: 'Operação',
    area: 'ACOMPANHAMENTO',
    role: 'ACOMPANHAMENTO',
    perfil: 'OPERACAO',
  },
  ESPECIALISTA: {
    label: 'Especialista',
    area: 'ACOMPANHAMENTO',
    role: 'ACOMPANHAMENTO',
    perfil: 'ESPECIALISTA',
  },
  MENTOR: {
    label: 'Mentor',
    area: 'ACOMPANHAMENTO',
    role: 'ACOMPANHAMENTO',
    perfil: 'MENTOR',
  },
  ENVIOS: {
    label: 'Envios',
    area: 'ACOMPANHAMENTO',
    role: 'ACOMPANHAMENTO',
    perfil: 'ENVIOS',
  },
};

/**
 * Dica de cada cargo no campo Cargo do Admin. Fora do `CARGO_INFO` para não pesar no JS de `/leads`
 * (o selo do cargo usa só rótulo e perfil).
 */
export const CARGO_DICA: Record<Cargo, string> = {
  SDR: 'Cadastra e trabalha os próprios leads e agenda reuniões. Não vê valores de venda.',
  CLOSER: 'Faz as reuniões e registra vendas e pagamentos.',
  HEAD: 'Vê e gerencia todo o comercial. Administra SDRs e Closers.',
  DIRETOR: 'Tudo do Head. Dá cargos de liderança e é Admin do Acompanhamento.',
  ACOMPANHAMENTO: 'Cuida da jornada de todos os mentorados.',
  OPERACAO: 'Cadastra inscrições, onboarding, Caixa e agenda de reuniões.',
  ESPECIALISTA: 'Vê só os mentorados das reuniões que conduz.',
  MENTOR: 'Aparece como condutor das reuniões. Ainda sem acesso: o painel chega depois.',
  ENVIOS: 'Envia caixas, presentes, kits e certificados.',
};

export const CARGOS_POR_AREA: Record<Area, Cargo[]> = {
  COMERCIAL: CARGOS.filter((c) => CARGO_INFO[c].area === 'COMERCIAL'),
  ACOMPANHAMENTO: CARGOS.filter((c) => CARGO_INFO[c].area === 'ACOMPANHAMENTO'),
};

/** Selo do módulo: sempre com o nome inteiro (C5). */
export const MODULO_ADMIN_LABEL = 'Admin do Acompanhamento';

/** Caixas da liderança (C3): rótulo e dica de cada uma. */
export const ATUA_COMO = {
  canProspect: { label: 'Atua como SDR', dica: 'Pode ser dono de leads.' },
  canClose: { label: 'Atua como Closer', dica: 'Aparece nas listas de closer.' },
} as const;

/** Cargo na tela a partir do que está gravado. Acompanhamento sem perfil (conta antiga): `null`. */
export function cargoDe(role: Role, perfil: Perfil | null | undefined): Cargo | null {
  if (role !== 'ACOMPANHAMENTO') return role;
  return perfil ?? null;
}

type Caixas = { canProspect: boolean; canClose: boolean };
type Caixa = keyof Caixas;

/**
 * Caixas "Atua como" que o cargo deixa escolher. Head e Diretoria, as duas (C3). SDR e Closer, só a
 * da outra função (NPAC-90, Igor 30/11/2026: "colocar o murilo como closer também"): o SDR já
 * prospecta e o Closer já fecha, pelo cargo. Acompanhamento, nenhuma.
 */
export function caixasDoCargo(role: Role): Caixa[] {
  if (isLeader(role)) return ['canProspect', 'canClose'];
  if (role === 'SDR') return ['canClose'];
  if (role === 'CLOSER') return ['canProspect'];
  return [];
}

export const temCaixas = (role: Role) => caixasDoCargo(role).length > 0;

/** O que o cargo marca e não sai (C4): o SDR prospecta, o Closer fecha; o Acompanhamento, nada. */
const FIXAS: Partial<Record<Role, Caixas>> = {
  SDR: { canProspect: true, canClose: false },
  CLOSER: { canProspect: false, canClose: true },
  ACOMPANHAMENTO: { canProspect: false, canClose: false },
};

export type CargoPedido = {
  role: Role;
  perfil?: Perfil;
  moduloAdmin?: boolean;
  canProspect?: boolean;
  canClose?: boolean;
};
export type CargoGravado = Caixas & { role: Role; perfil: Perfil | null; moduloAdmin: boolean };
export type CargoErro = 'OPCAO_INVALIDA' | 'PERFIL_OBRIGATORIO';
export type CargoResultado = { ok: true; valor: CargoGravado } | { ok: false; erro: CargoErro };

/** Mensagens da API para cada recusa do resolvedor. */
export const CARGO_ERRO_MSG: Record<CargoErro, string> = {
  OPCAO_INVALIDA: 'Esse cargo não aceita essa opção',
  PERFIL_OBRIGATORIO: 'Escolha o perfil do Acompanhamento',
};

/**
 * Regras de gravação do cargo (spec, "Regras de gravação" 1–3). `atual` = o que a pessoa tem hoje
 * (troca de cargo); sem ele, conta nova.
 */
export function resolverCargo(pedido: CargoPedido, atual?: CargoGravado): CargoResultado {
  const { role } = pedido;
  const acomp = role === 'ACOMPANHAMENTO';
  if (!acomp && (pedido.perfil !== undefined || pedido.moduloAdmin !== undefined))
    return { ok: false, erro: 'OPCAO_INVALIDA' };

  const escolhe = caixasDoCargo(role);
  const caixas: Caixas = { canProspect: false, canClose: false };
  for (const c of ['canProspect', 'canClose'] as const) {
    if (escolhe.includes(c)) {
      // Sem vir no pedido: a liderança mantém o que a pessoa tinha (C3); no SDR e no Closer a
      // caixa extra só fica no mesmo cargo (trocar de cargo volta ao padrão do novo, NPAC-90).
      const antes = isLeader(role) || atual?.role === role ? atual?.[c] : undefined;
      caixas[c] = pedido[c] ?? antes ?? false;
    } else {
      const fixa = FIXAS[role]?.[c] ?? false;
      if (pedido[c] !== undefined && pedido[c] !== fixa)
        return { ok: false, erro: 'OPCAO_INVALIDA' };
      caixas[c] = fixa;
    }
  }

  if (!acomp) return { ok: true, valor: { role, ...caixas, perfil: null, moduloAdmin: false } };

  const continua = atual?.role === 'ACOMPANHAMENTO';
  const perfil = pedido.perfil ?? (continua ? atual.perfil : null);
  if (!perfil) return { ok: false, erro: 'PERFIL_OBRIGATORIO' };
  const moduloAdmin = pedido.moduloAdmin ?? (continua ? atual.moduloAdmin : false);
  return { ok: true, valor: { role, ...caixas, perfil, moduloAdmin } };
}
