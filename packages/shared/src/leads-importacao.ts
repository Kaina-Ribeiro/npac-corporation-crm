// Importar leads em lote (NPAC-94, Igor 01/12/2026: "o mais importante nome e telefone apenas, depois os dados o sdr
// acrescenta na ficha do lead"). Lógica pura, sem zod (a tela usa sem pesar): lê a lista colada ou o CSV da planilha e
// confere cada linha com as regras do cadastro (`leadCreateSchema`). Se o contato já está no CRM, quem diz é a API.

import { lerCsv, separadorDoCsv } from './csv-ler.js';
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

export const CAMPOS_IMPORTACAO = ['nome', 'telefone', 'instagram', 'email', 'descricao'] as const;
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
