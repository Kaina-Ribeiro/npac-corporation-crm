/**
 * Links no texto: arquivo do Google Drive (gravação da reunião, NPAC-78; Chat, NPAC-102) e os demais `https`. Sem zod e
 * sem importar nada: vai ao cliente por `@npac/shared/drive`, fora do barril.
 */
const DRIVE_ARQUIVO = /^https:\/\/drive\.google\.com\/file\/d\/([A-Za-z0-9_-]{10,})(?:[/?#].*)?$/;
const DRIVE_ABRIR =
  /^https:\/\/drive\.google\.com\/open\?(?:[^#]*&)?id=([A-Za-z0-9_-]{10,})(?:[&#].*)?$/;

/** Id do arquivo num link do Drive (`/file/d/<id>/…` ou `/open?id=<id>`); `null` para qualquer outro link. */
export function idDoDrive(url: string): string | null {
  const t = url.trim();
  return DRIVE_ARQUIVO.exec(t)?.[1] ?? DRIVE_ABRIR.exec(t)?.[1] ?? null;
}

/** Endereço do player do Drive (o `<iframe>` da reunião e do Chat). */
export const previewDoDrive = (id: string) => `https://drive.google.com/file/d/${id}/preview`;

export type ParteDoTexto = { texto: string } | { link: string };
export type LinkDoDrive = { id: string; url: string };

const PONTUACAO = /[.,;:!?…'"»”’]/;
const PARES: Record<string, string> = { ')': '(', ']': '[', '}': '{' };

/** A pontuação do fim não é do link; o parêntese só é quando ele também abre no link. */
function semPontuacao(url: string): string {
  let fim = url.length;
  while (fim > 0) {
    const c = url[fim - 1]!;
    const abre = PARES[c];
    if (abre) {
      const ate = url.slice(0, fim);
      if (ate.split(abre).length >= ate.split(c).length) break;
    } else if (!PONTUACAO.test(c)) break;
    fim -= 1;
  }
  return url.slice(0, fim);
}

/** Endereço com domínio de verdade, sem usuário antes do `@` (que esconde para onde o link vai). */
const ENDERECO = /^https:\/\/[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)+(?::\d+)?(?:[/?#]|$)/iu;

/** Só `https`: `javascript:`, `data:` e `http:` ficam como texto. */
function links(texto: string): { ini: number; url: string }[] {
  return [...texto.matchAll(/https:\/\/[^\s<>"]+/gi)]
    .map((m) => ({ ini: m.index, url: semPontuacao(m[0]) }))
    .filter((l) => ENDERECO.test(l.url));
}

/** O texto sem o link, com os espaços, a linha vazia e a pontuação que sobrariam no lugar dele arrumados. */
function semLink(texto: string, { ini, url }: { ini: number; url: string }): string {
  let antes = texto.slice(0, ini).replace(/[ \t]+$/, '');
  let depois = texto.slice(ini + url.length);
  const fecha = depois[0];
  if (fecha && PARES[fecha] && antes.endsWith(PARES[fecha])) {
    antes = antes.slice(0, -1).replace(/[ \t]+$/, '');
    depois = depois.slice(1);
  }
  if (/^[\s.,;:!?…]*$/.test(depois)) return antes.trim();
  if (!antes.trim()) return depois.replace(/^[\s.,;:!?…]+/, '').trim();
  if (/[,;:]$/.test(antes)) depois = depois.replace(/^[,;:]+/, '');
  const junta = antes.endsWith('\n')
    ? depois.replace(/^[ \t]*\n?/, '')
    : `${/^[\s.,;:!?…]/.test(depois) ? '' : ' '}${depois}`;
  return `${antes}${junta}`.trim();
}

/**
 * A mensagem do Chat em pedaços: texto e links que abrem em outra aba. O primeiro link de arquivo do Drive sai do
 * texto e vira o cartão "Google Drive" (um por mensagem).
 */
export function partesDaMensagem(body: string): {
  partes: ParteDoTexto[];
  drive: LinkDoDrive | null;
} {
  const doDrive = links(body).find((l) => idDoDrive(l.url));
  const texto = doDrive ? semLink(body, doDrive) : body;
  const partes: ParteDoTexto[] = [];
  let i = 0;
  for (const l of links(texto)) {
    if (l.ini > i) partes.push({ texto: texto.slice(i, l.ini) });
    partes.push({ link: l.url });
    i = l.ini + l.url.length;
  }
  if (i < texto.length) partes.push({ texto: texto.slice(i) });
  return { partes, drive: doDrive ? { id: idDoDrive(doDrive.url)!, url: doDrive.url } : null };
}
