// Hover só com a página parada (NPAC-106). Com o mouse parado e a página rolando, o conteúdo passa
// embaixo do ponteiro e cada linha, botão ou card ganha e perde o hover na hora; cada troca redesenha
// um pedaço da tela e era boa parte do trabalho da placa de vídeo ao rolar. Este passo do build
// acrescenta a toda regra `:hover` (as dos arquivos `.css` e as `hover:` do Tailwind) a condição "a
// página não está rolando": a marca `data-rolando` do `<html>`, de `lib/rolando.ts`. Vale sozinho
// para regra nova. `:where()` não muda a especificidade, e nada muda no clique, no foco nem no
// arrastar. Guardado por `e2e/rolagem-leve.spec.ts`.
const PARADO = ':not(:where(html[data-rolando] *))';
// `:hover` de verdade: nem `:hover-algo`, nem o `\:hover\:` do nome de uma classe do Tailwind.
const HOVER = /(?<!\\):hover(?![\w-])/;
// Pseudo-elemento no fim (`::before`, `:after` como o minificador escreve, `::picker-icon`): a
// condição entra antes dele.
const PSEUDO_FINAL = /(?:::[\w-]+(?:\([^)]*\))?|:(?:before|after|first-line|first-letter))+$/;

/** Um seletor sem vírgula de fora. `:not(:hover)` quer dizer "sem o mouse", que é como fica rolando. */
export function hoverParado(seletor) {
  if (!HOVER.test(seletor) || seletor.includes(PARADO)) return seletor;
  if (/:not\(:hover\)/.test(seletor))
    return seletor.replaceAll(':not(:hover)', `:not(:hover${PARADO})`);
  const fim = PSEUDO_FINAL.exec(seletor)?.[0] ?? '';
  return seletor.slice(0, seletor.length - fim.length) + PARADO + fim;
}

const plugin = () => ({
  postcssPlugin: 'npac-hover-parado',
  OnceExit(raiz) {
    raiz.walkRules(HOVER, (regra) => {
      regra.selectors = regra.selectors.map(hoverParado);
    });
  },
});
plugin.postcss = true;
export default plugin;
