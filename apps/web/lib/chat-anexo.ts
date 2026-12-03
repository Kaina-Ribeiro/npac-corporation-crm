// Foto e PDF do Chat (NPAC-102, Parte 2): o que entra, as frases e as medidas. Só funções puras, sem
// 'use client' (testes em `e2e/chat-anexo.spec.ts`). Quem confere o arquivo de verdade é a API, pelos bytes.

/** O mesmo limite da API. */
export const LIMITE_ARQUIVO = 20 * 1024 * 1024;
export const MAX_ARQUIVOS = 5;

export const ACEITA = {
  FOTO: 'image/jpeg,image/png,image/webp',
  PDF: 'application/pdf',
} as const;
export type TipoDoAnexo = keyof typeof ACEITA;

export const RECUSA = {
  video: 'Vídeo vai pelo link do Google Drive. Cole o link na mensagem.',
  outro: 'Esse arquivo não dá para enviar. Mande foto ou PDF.',
  grande: 'O arquivo passou de 20 MB.',
  muitos: `Até ${MAX_ARQUIVOS} arquivos por vez.`,
} as const;

type Arquivo = { name: string; type: string; size: number };

/** Alguns aparelhos não dizem o tipo: aí vale o fim do nome. */
const PELO_NOME: [RegExp, TipoDoAnexo | 'VIDEO'][] = [
  [/\.(jpe?g|png|webp)$/i, 'FOTO'],
  [/\.pdf$/i, 'PDF'],
  [/\.(mp4|mov|m4v|webm|avi|mkv)$/i, 'VIDEO'],
];

export function tipoDoArquivo({ name, type }: Pick<Arquivo, 'name' | 'type'>) {
  if (!type) return PELO_NOME.find(([fim]) => fim.test(name))?.[1] ?? null;
  if (type.startsWith('video/')) return 'VIDEO';
  if (type === ACEITA.PDF) return 'PDF';
  return ACEITA.FOTO.split(',').includes(type) ? 'FOTO' : null;
}

/** Os que entram na cápsula e, se algum ficou de fora, a frase que diz por quê. */
export function escolher<A extends Arquivo>(arquivos: A[], jaTem: number) {
  const entram: { arquivo: A; tipo: TipoDoAnexo }[] = [];
  let recusa: string | null = null;
  for (const arquivo of arquivos) {
    const tipo = tipoDoArquivo(arquivo);
    if (tipo === 'VIDEO') recusa ??= RECUSA.video;
    else if (!tipo) recusa ??= RECUSA.outro;
    else if (arquivo.size > LIMITE_ARQUIVO) recusa ??= RECUSA.grande;
    else if (jaTem + entram.length >= MAX_ARQUIVOS) recusa ??= RECUSA.muitos;
    else entram.push({ arquivo, tipo });
  }
  return { entram, recusa };
}

export type Medidas = { largura: number; altura: number };
const vezes = (largura: number, altura: number, k: number): Medidas => ({
  largura: Math.max(1, Math.round(largura * k)),
  altura: Math.max(1, Math.round(altura * k)),
});

/** Lado maior da foto enviada; o da miniatura; e o mais comprido que todo navegador desenha. */
const LADO = 2560;
const LADO_MINI = 800;
const LADO_MAX = 16_000;
/** Área de uma foto 4:3 nesse lado: o print comprido encolhe por ela, senão virava uma tira ilegível. */
const AREA = LADO * LADO * 0.75;

export function reduzir(largura: number, altura: number): Medidas {
  const maior = Math.max(largura, altura);
  const k = Math.max(LADO / maior, Math.sqrt(AREA / (largura * altura)));
  return vezes(largura, altura, Math.min(1, k, LADO_MAX / maior));
}

/** Proporção do quadro na conversa: de um print de celular em pé a uma faixa deitada. */
const [EM_PE, DEITADA] = [0.46, 2.4];
export const proporcao = (largura: number, altura: number) =>
  Math.min(DEITADA, Math.max(EM_PE, largura / altura));

/**
 * A miniatura é exatamente o que o quadro mostra: da foto comprida demais, o começo; da larga demais, o
 * meio. `x`, `y`, `w`, `h` na foto; `largura` × `altura` da miniatura.
 */
export function faixaDaMini(largura: number, altura: number) {
  const p = proporcao(largura, altura);
  const w = Math.min(largura, Math.round(altura * p));
  const h = Math.min(altura, Math.round(largura / p));
  return {
    x: Math.round((largura - w) / 2),
    y: 0,
    w,
    h,
    ...vezes(w, h, Math.min(1, LADO_MINI / Math.max(w, h))),
  };
}

/** "PDF, 1,8 MB". */
export function resumoDoPdf(bytes: number) {
  const mb = bytes / (1024 * 1024);
  const numero = (n: number, casas: number) =>
    n.toLocaleString('pt-BR', { maximumFractionDigits: casas });
  return `PDF, ${mb >= 1 ? `${numero(mb, 1)} MB` : `${numero(Math.max(1, bytes / 1024), 0)} KB`}`;
}
