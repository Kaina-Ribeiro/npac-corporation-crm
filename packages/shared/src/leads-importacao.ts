// Importar leads em lote (NPAC-94, Igor 01/12/2026: "o mais importante nome e telefone apenas, depois os dados o sdr
// acrescenta na ficha do lead"). Lógica pura, sem zod (a tela usa sem pesar): lê a lista colada ou o CSV da planilha e
// confere cada linha com as regras do cadastro (`leadCreateSchema`). Se o contato já está no CRM, quem diz é a API.

import { lerCsv, separadorDoCsv } from './csv-ler.js';
import type { IncomeBand } from './enums.js';
import { normalizeEmail, normalizeInstagram, normalizePhoneBR } from './normalize.js';

/** Linhas de dados por importação (suposição do NPAC-94: mais que isso, dividir o arquivo). */
export const IMPORT_MAX_LINHAS = 2000;
/** Mesmos limites do cadastro (`leadCreateSchema`). */
const NOME_MIN = 2;
const NOME_MAX = 120;
const DESCRICAO_MAX = 5000;
const EMAIL_MAX = 254;
// A mesma expressão do `z.email()` do cadastro: o e-mail que passa aqui passa lá.
const EMAIL =
  /^(?!\.)(?!.*\.\.)([A-Za-z0-9_'+\-.]*)[A-Za-z0-9_+-]@([A-Za-z0-9][A-Za-z0-9-]*\.)+[A-Za-z]{2,}$/;

export const CAMPOS_IMPORTACAO = [
  'nome',
  'telefone',
  'instagram',
  'email',
  'descricao',
  'renda',
] as const;
export type CampoImportacao = (typeof CAMPOS_IMPORTACAO)[number];

/** Títulos que a equipe escreve na planilha, já sem acento, minúsculos e com espaço no lugar de pontuação. */
const TITULOS: Record<CampoImportacao, readonly string[]> = {
  nome: ['nome', 'nome completo', 'nome do lead', 'name', 'cliente', 'lead'],
  telefone: [
    'telefone',
    'tel',
    'celular',
    'whatsapp',
    'whats',
    'wpp',
    'zap',
    'fone',
    'numero',
    'phone',
    'telefone celular',
    'telefone whatsapp',
  ],
  instagram: ['instagram', 'insta', 'ig', '@', 'arroba', 'perfil instagram', 'perfil do instagram'],
  email: ['email', 'e mail', 'mail'],
  descricao: [
    'descricao',
    'resumo',
    'resumo dor principal',
    'dor principal',
    'dor',
    'observacao',
    'observacoes',
    'obs',
    'anotacao',
    'anotacoes',
    'nota',
    'notas',
  ],
  renda: ['renda', 'renda mensal', 'faixa', 'faixa de renda', 'faixa renda'],
};

const chave = (t: string) =>
  t
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9@]+/g, ' ')
    .trim();

const CAMPO_DO_TITULO = new Map<string, CampoImportacao>(
  CAMPOS_IMPORTACAO.flatMap((campo) => TITULOS[campo].map((t) => [t, campo] as const)),
);

export type LinhaImportacao = {
  /** Linha do arquivo, a partir de 1 (com títulos, o primeiro lead é a linha 2): a que a pessoa acha na planilha. */
  linha: number;
  nome: string;
  /** E.164 (`+55…`), como o cadastro grava. */
  telefone: string | null;
  instagram: string | null;
  email: string | null;
  descricao: string | null;
  /** Faixa do cadastro; sem a coluna ou vazia, "Descobrindo renda" (6B). */
  renda: IncomeBand;
  /** Vazio = a linha pode entrar. */
  erros: string[];
  /** Linha anterior da lista com o mesmo telefone, Instagram ou e-mail. */
  repetidaDe?: number;
};

export type ListaDeLeads = {
  ok: true;
  /** Sem títulos: a coluna A é o nome e a B o telefone. */
  semTitulos: boolean;
  /** Campo → título da coluna como veio (sem títulos, "Coluna A"/"Coluna B"). */
  colunas: Partial<Record<CampoImportacao, string>>;
  /** Títulos das colunas que o CRM não usa (ex.: "Cidade"). */
  colunasIgnoradas: string[];
  linhas: LinhaImportacao[];
};

export type ResultadoLista = ListaDeLeads | { ok: false; erro: string };

/** Na prévia (`POST /leads/import/preview`): já no CRM = o contato está num lead de qualquer SDR (sem dizer de quem). */
export type SituacaoImportacao = 'NOVO' | 'JA_NO_CRM' | 'ERRO';
export type LinhaDaPrevia = LinhaImportacao & { situacao: SituacaoImportacao };
export type PreviaImportacao = Omit<ListaDeLeads, 'ok' | 'linhas'> & {
  total: number;
  novos: number;
  jaNoCrm: number;
  comErro: number;
  linhas: LinhaDaPrevia[];
};
/** Resposta de `POST /leads/import`: só o que a tela precisa para o resumo (sem ecoar contato). */
export type ResultadoImportacao = {
  criados: number;
  jaNoCrm: number;
  comErro: number;
  linhas: {
    linha: number;
    nome: string;
    situacao: 'CRIADO' | 'JA_NO_CRM' | 'ERRO';
    erros: string[];
  }[];
};
/** A prévia mostra só o começo da descrição; a importação grava ela inteira. */
export const PREVIA_DESCRICAO_MAX = 140;

const limpo = (t: string | undefined) => (t ?? '').replace(/\s+/g, ' ').trim();
const vazia = (cels: string[]) => cels.every((c) => c.trim() === '');
const milhar = (n: number) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, '.');

/** Lê a lista (CSV com vírgula ou ponto e vírgula, ou células copiadas da planilha) e confere cada linha. */
export function lerListaDeLeads(texto: string): ResultadoLista {
  const tabela = lerCsv(texto, separadorDoCsv(texto));
  const inicio = tabela.findIndex((cels) => !vazia(cels));
  if (inicio < 0) return { ok: false, erro: 'A lista está vazia.' };

  const primeira = tabela[inicio]!;
  const indices: Partial<Record<CampoImportacao, number>> = {};
  const colunas: Partial<Record<CampoImportacao, string>> = {};
  const colunasIgnoradas: string[] = [];
  primeira.forEach((titulo, i) => {
    const campo = CAMPO_DO_TITULO.get(chave(titulo));
    if (campo && indices[campo] === undefined) {
      indices[campo] = i;
      colunas[campo] = limpo(titulo);
    } else if (limpo(titulo)) colunasIgnoradas.push(limpo(titulo));
  });
  const semTitulos = Object.keys(indices).length === 0;
  if (semTitulos) {
    indices.nome = 0;
    indices.telefone = 1;
    colunas.nome = 'Coluna A';
    colunas.telefone = 'Coluna B';
    colunasIgnoradas.length = 0;
  } else if (indices.nome === undefined) {
    return { ok: false, erro: 'A lista precisa de uma coluna "Nome".' };
  } else if (indices.telefone === undefined && indices.instagram === undefined) {
    return { ok: false, erro: 'A lista precisa de uma coluna "Telefone".' };
  }

  const dados = tabela
    .map((cels, i) => ({ cels, linha: i + 1 }))
    .slice(semTitulos ? inicio : inicio + 1)
    .filter(({ cels }) => !vazia(cels));
  if (dados.length === 0) return { ok: false, erro: 'A lista está vazia.' };
  if (dados.length > IMPORT_MAX_LINHAS) {
    return {
      ok: false,
      erro: `A lista tem ${milhar(dados.length)} linhas; o limite é ${milhar(IMPORT_MAX_LINHAS)} por vez. Divida em partes.`,
    };
  }

  const comInstagram = indices.instagram !== undefined;
  const vistos = new Map<string, number>();
  const linhas = dados.map(({ cels, linha }): LinhaImportacao => {
    const cel = (campo: CampoImportacao) => {
      const i = indices[campo];
      return i === undefined ? '' : (cels[i] ?? '').trim();
    };
    const erros: string[] = [];
    const nome = limpo(cel('nome'));
    if (!nome) erros.push('Falta o nome');
    else if (nome.length < NOME_MIN) erros.push('Nome muito curto');
    else if (nome.length > NOME_MAX) erros.push(`Nome muito longo (até ${NOME_MAX} letras)`);

    const telefoneBruto = cel('telefone');
    const telefone = telefoneBruto ? normalizePhoneBR(telefoneBruto) : null;
    if (telefoneBruto && !telefone) erros.push('Telefone inválido');
    const instagramBruto = cel('instagram');
    const instagram = instagramBruto ? normalizeInstagram(instagramBruto) : null;
    if (instagramBruto && !instagram) erros.push('Instagram inválido');
    if (!telefoneBruto && !instagramBruto) {
      erros.push(comInstagram ? 'Falta o telefone ou o Instagram' : 'Falta o telefone');
    }
    const emailBruto = cel('email');
    const email = emailBruto ? normalizeEmail(emailBruto) : null;
    if (email !== null && (email.length > EMAIL_MAX || !EMAIL.test(email)))
      erros.push('E-mail inválido');
    const descricao = cel('descricao') || null;
    const faixa = lerRenda(cel('renda'));
    if (typeof faixa !== 'string') erros.push(faixa.erro);
    const renda: IncomeBand = typeof faixa === 'string' ? faixa : 'DESCOBRINDO';
    if (descricao && descricao.length > DESCRICAO_MAX) {
      erros.push(`Descrição muito longa (até ${milhar(DESCRICAO_MAX)} letras)`);
    }

    const resultado: LinhaImportacao = {
      linha,
      nome,
      telefone,
      instagram,
      email,
      descricao,
      renda,
      erros,
    };
    if (erros.length) return resultado;
    // Repetido na própria lista: só conta contra uma linha que pode entrar.
    const contatos = [
      telefone && `telefone:${telefone}`,
      instagram && `instagram:${instagram}`,
      email && `email:${email}`,
    ].filter((c): c is string => Boolean(c));
    const anterior = contatos.map((c) => vistos.get(c)).find((n) => n !== undefined);
    if (anterior !== undefined) {
      return { ...resultado, erros: [`Repetido da linha ${anterior}`], repetidaDe: anterior };
    }
    for (const c of contatos) vistos.set(c, linha);
    return resultado;
  });

  return { ok: true, semTitulos, colunas, colunasIgnoradas, linhas };
}

const RENDA_ERRO =
  'Renda não reconhecida (use 5 a 8 mil, 8 a 15 mil, 15 a 50 mil, 50 mil+ ou deixe vazio)';

/** Número escrito no Brasil: "12.000,50", "12.000", "12,5", "12000". */
function numeroBr(t: string): number {
  if (t.includes(',')) return Number(t.replace(/\./g, '').replace(',', '.'));
  if (/^\d{1,3}(\.\d{3})+$/.test(t)) return Number(t.replace(/\./g, ''));
  return Number(t);
}

/**
 * Renda da planilha → faixa do cadastro (6B). Vazia ou "Descobrindo renda" = DESCOBRINDO. Faixa ("5 a 8 mil",
 * "R$ 5–8 mil", "50 mil+") vale pelo começo; valor ("10 mil", "R$ 12.000", "12k") cai na faixa dele. Abaixo de R$ 5 mil o
 * CRM não cadastra (a mesma regra do formulário do Google, NPAC-42).
 */
export function lerRenda(texto: string): IncomeBand | { erro: string } {
  const t = chave(texto);
  if (!t || t.startsWith('descobrindo') || t === 'nao sei' || t === 'nao informou')
    return 'DESCOBRINDO';
  const numeros = [...texto.matchAll(/\d+(?:[.,]\d+)*/g)].map((m) => numeroBr(m[0]));
  if (numeros.length === 0 || numeros.some((n) => !Number.isFinite(n))) return { erro: RENDA_ERRO };
  const milhar = /\bmil\b|\d\s*k\b/.test(t) ? 1000 : 1;
  const reais = numeros[0]! < 1000 ? numeros[0]! * milhar : numeros[0]!;
  if (reais < 1000 && milhar === 1) return { erro: RENDA_ERRO };
  if (reais < 5000) return { erro: 'Renda abaixo de R$ 5 mil (o CRM não cadastra)' };
  if (reais < 8000) return 'R5_8K';
  if (reais < 15000) return 'R8_15K';
  if (reais < 50000) return 'R15_50K';
  return 'R50K_PLUS';
}
