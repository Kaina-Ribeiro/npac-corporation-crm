/**
 * Rolagem leve (NPAC-106). Com o mouse parado e a página rolando, o conteúdo passa embaixo do
 * ponteiro e entra e sai do hover dezenas de vezes por segundo. Cada troca iniciava as transições
 * de hover (sombra e escala do card do Dashboard, fundo da linha em Hoje e Leads), que redesenham
 * a camada inteira a cada quadro: no Dashboard, ~900 repinturas por segundo e a GPU de 0% a 12%
 * numa placa nova (90% numa antiga).
 *
 * Este script marca o `<html>` com `data-rolando` enquanto o conteúdo rola (a página, uma área
 * com rolagem própria dentro do `<main>` ou uma caixa em volta dele) e até 300 ms depois; o CSS
 * (`html[data-rolando] main *` em `globals.css`) desliga as transições do conteúdo nesse
 * intervalo, e toda regra `:hover` do site espera a marca sair (passo do build
 * `postcss-hover-parado.mjs`): trocar o hover sem animar ainda redesenhava cada linha que passava
 * embaixo do mouse. Nada muda no clique nem no arrastar.
 *
 * Rolagem de fora do conteúdo (a barra lateral, que rola sozinha até o item ativo na carga direta
 * e a cada Tab pelo menu) não liga a marca: nada passa embaixo do mouse no `<main>`, e ligar
 * custaria o recálculo de estilo à toa. O controle com foco do teclado (`:focus-visible`) fica
 * fora da regra do CSS: o Tab pode rolar a página e o anel de foco continua animando.
 *
 * Sem mouse (celular, tablet) a marca não liga: não há hover para segurar, só o recálculo.
 *
 * Custo da própria regra: ligar e desligar a marca recalcula o estilo do conteúdo (3 a 25 ms por
 * vez nas telas com mais elementos, medido na Fila e no Hoje), uma vez no começo e outra 300 ms
 * depois do fim da rolagem. Tirar o ponteiro do conteúdo (`pointer-events: none`) custa o mesmo e
 * ainda engole o clique dado logo depois de rolar; por isso a escolha foi mexer só no CSS do hover e das transições.
 *
 * Vai embutido no HTML pelo layout raiz (com o nonce da CSP), fora dos pacotes de JS: o `/leads`
 * está no teto de 150 KB. Texto puro, sem depender de nada. Medir a GPU:
 * `apps/web/scripts/gpu-rolagem.mjs`; e2e `rolagem-leve.spec.ts`.
 */
export const ROLANDO_SCRIPT = `(function(){var r=document.documentElement,t=0,m=matchMedia('(hover: hover) and (pointer: fine)');addEventListener('scroll',function(e){if(!m.matches)return;var n=e.target;if(n.nodeType===1&&!n.closest('main')&&!n.querySelector('main'))return;if(t)clearTimeout(t);else r.setAttribute('data-rolando','');t=setTimeout(function(){t=0;r.removeAttribute('data-rolando')},300)},{passive:true,capture:true})})()`;
