'use client';
import { faixaDaMini, RECUSA, reduzir } from './chat-anexo';
import type { ArquivoPronto } from './chat-mensagem';

/** PNG e WebP até aqui sobem como são (o print fica nítido); acima disso, recodificados. */
const COMO_VEIO = 2 * 1024 * 1024;
/** Foto deste tamanho já é a miniatura dela. */
const JA_PEQUENA = 150 * 1024;

const comoData = (b: Blob) =>
  new Promise<string>((ok, falhou) => {
    const r = new FileReader();
    r.onload = () => ok(r.result as string);
    r.onerror = () => falhou(new Error(RECUSA.outro));
    r.readAsDataURL(b);
  });

/** A CSP só aceita imagem do próprio site e `data:`. O `<img>` já põe a foto do celular em pé. */
async function abrir(arquivo: Blob): Promise<HTMLImageElement> {
  const img = new Image();
  img.src = await comoData(arquivo);
  await img.decode().catch(() => {
    throw new Error(RECUSA.outro);
  });
  return img;
}

type Corte = { x: number; y: number; w: number; h: number; largura: number; altura: number };

/** WebP; onde o navegador não gera WebP (Safari), JPEG com fundo branco. */
async function desenhar(img: HTMLImageElement, c: Corte, tipo: string, qualidade: number) {
  const canvas = document.createElement('canvas');
  canvas.width = c.largura;
  canvas.height = c.altura;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error(RECUSA.outro);
  ctx.imageSmoothingQuality = 'high';
  const pintar = () => ctx.drawImage(img, c.x, c.y, c.w, c.h, 0, 0, c.largura, c.altura);
  const gerar = (t: string) => new Promise<Blob | null>((ok) => canvas.toBlob(ok, t, qualidade));
  pintar();
  let blob = await gerar(tipo);
  if (blob?.type !== tipo) {
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, c.largura, c.altura);
    pintar();
    blob = await gerar('image/jpeg');
  }
  // O iPhone guarda a memória do canvas até ele encolher.
  canvas.width = canvas.height = 0;
  if (!blob) throw new Error(RECUSA.outro);
  return blob;
}

/**
 * Foto pronta para subir: até 2560 px, com a miniatura que a conversa mostra. O JPEG é sempre
 * recodificado: a API tira os metadados, e com eles ia embora o lado certo da foto do celular.
 */
export async function prepararFoto(arquivo: File): Promise<ArquivoPronto> {
  const img = await abrir(arquivo);
  const [w, h] = [img.naturalWidth, img.naturalHeight];
  const medidas = reduzir(w, h);
  const jpeg = arquivo.type === 'image/jpeg' || /\.jpe?g$/i.test(arquivo.name);
  const inteira = { x: 0, y: 0, w, h, ...medidas };
  const dados =
    !jpeg && medidas.largura === w && arquivo.size <= COMO_VEIO
      ? arquivo
      : await desenhar(img, inteira, jpeg ? 'image/jpeg' : 'image/webp', jpeg ? 0.86 : 0.9);
  const faixa = faixaDaMini(w, h);
  const inteiraNaMini = faixa.w === w && faixa.h === h && faixa.largura === medidas.largura;
  const mini =
    inteiraNaMini && dados.size <= JA_PEQUENA
      ? null
      : await desenhar(img, faixa, 'image/webp', 0.82);
  return {
    tipo: 'FOTO',
    nome: arquivo.name,
    bytes: dados.size,
    ...medidas,
    dados,
    mini,
    previa: await comoData(mini ?? dados),
  };
}

export const prepararPdf = (arquivo: File): ArquivoPronto => ({
  tipo: 'PDF',
  nome: arquivo.name,
  bytes: arquivo.size,
  largura: null,
  altura: null,
  dados: arquivo,
  mini: null,
});
