/**
 * Para onde o login leva depois de entrar (NPAC-92). O "Abrir no CRM" do Telegram abre o navegador
 * do próprio Telegram, que não tem a sessão do CRM: o `proxy.ts` manda ao login com `?volta=<tela>`
 * e o login segue para ela. Só vale caminho do próprio CRM (nunca outro site), fora da raiz, da tela
 * de entrada e da API; o resto vira `null` e o login vai para a tela do cargo, como antes.
 * Arquivo à parte, sem dependências: entra só no JS da tela de login.
 */
export const VOLTA_PARAM = 'volta';

/** Segmento "." ou ".." (também escrito `%2e`): o navegador sobe de pasta e o caminho muda. */
const PONTOS = /^(?:\.|%2e){1,2}$/i;

export function voltaSegura(valor: string | null | undefined): string | null {
  if (!valor || valor.length > 512) return null;
  // Uma barra só no começo: "//site" e "/\site" o navegador lê como outro site. Só ASCII visível:
  // tab e quebra de linha o leitor de URL descarta (e "/\t/site" vira "//site").
  if (!valor.startsWith('/') || valor.startsWith('//')) return null;
  if (!/^[\x21-\x7e]+$/.test(valor) || valor.includes('\\')) return null;
  const semFragmento = valor.split('#')[0]!;
  const corte = semFragmento.indexOf('?');
  const caminho = corte < 0 ? semFragmento : semFragmento.slice(0, corte);
  if (caminho.split('/').some((parte) => PONTOS.test(parte))) return null;
  if (caminho === '/') return null; // a raiz já escolhe a tela do cargo
  if (caminho === '/login' || caminho.startsWith('/login/')) return null;
  if (caminho === '/api' || caminho.startsWith('/api/')) return null;
  return semFragmento;
}
