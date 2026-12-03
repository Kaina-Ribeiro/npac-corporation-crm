// Onde ficam o menu da mensagem e a barra de reações (NPAC-102). Função pura (teste em `e2e/chat-mensagem.spec.ts`).

/** Respiro entre a bolha, o cartão e a barra (px). */
const VAO = 10;

/**
 * Altura na tela do cartão do menu e da barra de reações em volta da bolha. Na ordem: a barra em cima e o cartão
 * embaixo (o desenho); os dois embaixo; trocados; os dois em cima; e, se a bolha não deixa espaço, por cima
 * dela, sempre inteiros entre `min` e `max`. Altura 0 = não existe.
 */
export function lugarDoMenu({
  bolha,
  cartao,
  barra,
  min,
  max,
}: {
  bolha: { top: number; bottom: number };
  cartao: number;
  barra: number;
  min: number;
  max: number;
}): { cartao: number; barra: number } {
  const [c, b] = [cartao && cartao + VAO, barra && barra + VAO];
  const [cima, baixo] = [bolha.top, bolha.bottom + VAO];
  const sobe = (h: number) => cima - h >= min;
  const desce = (h: number) => baixo + h - VAO <= max;
  if (sobe(b) && desce(c)) return { barra: cima - b, cartao: baixo };
  if (desce(b + c)) return { barra: baixo, cartao: baixo + b };
  if (sobe(c) && desce(b)) return { barra: baixo, cartao: cima - c };
  if (sobe(b + c)) return { barra: cima - c - b, cartao: cima - c };
  const topo = Math.max(min, Math.min(baixo, max - (b + c - VAO)));
  return { barra: topo, cartao: topo + b };
}
