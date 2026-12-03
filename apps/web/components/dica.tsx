'use client';
import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type FocusEvent,
  type PointerEvent,
  type ReactElement,
} from 'react';

/** O que o alvo recebe: a ligação acessível e os eventos que abrem e fecham a dica. */
export type AlvoDaDica = {
  'aria-describedby': string;
  onPointerEnter: (e: PointerEvent<HTMLElement>) => void;
  onPointerLeave: (e: PointerEvent<HTMLElement>) => void;
  onPointerUp: (e: PointerEvent<HTMLElement>) => void;
  onFocus: (e: FocusEvent<HTMLElement>) => void;
  onBlur: (e: FocusEvent<HTMLElement>) => void;
};

const MARGEM = 12;
const DISTANCIA = 9;
/** Quanto a dica começa antes do alvo: o texto dela alinha com o texto da etiqueta. */
const RECUO = 6;

/**
 * Dica curta ao passar o mouse, no foco do teclado e no toque: balão na cor do tema, com o bico no alvo.
 * No toque fica aberta, para dar tempo de ler: fecha ao tocar fora, tocar de novo no alvo ou rolar. Fica
 * na camada de cima do navegador (`popover`), acima de janelinha, e nunca passa da borda da tela: abaixo do
 * alvo (sem cobrir o nome ao lado dele), ou acima se não couber. O texto também é a descrição acessível do
 * alvo (`aria-describedby`), aberta ou não. O balão é `<span>`: a etiqueta fica dentro de `<p>` no Admin, e um
 * `<div>` ali fecha o parágrafo no HTML do servidor e faz o React refazer a tela ao abrir (erro #418).
 */
export function ComDica({
  texto,
  children,
}: {
  texto: string;
  children: (alvo: AlvoDaDica) => ReactElement;
}) {
  const id = useId();
  const dica = useRef<HTMLSpanElement>(null);
  const alvo = useRef<HTMLElement | null>(null);
  const [aberta, setAberta] = useState(false);

  const abrir = useCallback((el: HTMLElement) => {
    alvo.current = el;
    setAberta(true);
  }, []);
  const fechar = useCallback(() => setAberta(false), []);

  // Posição medida antes de pintar: sem pulo nem corte na borda.
  useLayoutEffect(() => {
    const d = dica.current;
    const el = alvo.current;
    if (!d || !el) return;
    // Sem `popover` (navegador antigo) a dica fica `position: fixed` comum, mostrada pelo `data-aberta`.
    const camada = typeof d.showPopover === 'function';
    if (!aberta) {
      if (camada && d.matches(':popover-open')) d.hidePopover();
      return;
    }
    if (camada && !d.matches(':popover-open')) d.showPopover();
    const r = el.getBoundingClientRect();
    const { width, height } = d.getBoundingClientRect();
    const abaixo = r.bottom + DISTANCIA;
    const cabe = abaixo + height <= window.innerHeight - MARGEM;
    const left = Math.round(
      Math.max(MARGEM, Math.min(r.left - RECUO, window.innerWidth - width - MARGEM)),
    );
    d.style.top = `${Math.round(cabe ? abaixo : r.top - height - DISTANCIA)}px`;
    d.style.left = `${left}px`;
    d.style.setProperty('--bico', `${Math.round(r.left + r.width / 2 - left)}px`);
    d.dataset.lado = cabe ? 'baixo' : 'cima';
  }, [aberta]);

  // Rolar, Esc ou tocar fora fecham.
  useEffect(() => {
    if (!aberta) return;
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && fechar();
    const fora = (e: globalThis.PointerEvent) =>
      !alvo.current?.contains(e.target as Node) && fechar();
    addEventListener('scroll', fechar, true);
    addEventListener('keydown', esc);
    addEventListener('pointerdown', fora, true);
    return () => {
      removeEventListener('scroll', fechar, true);
      removeEventListener('keydown', esc);
      removeEventListener('pointerdown', fora, true);
    };
  }, [aberta, fechar]);

  return (
    <>
      {children({
        'aria-describedby': id,
        onPointerEnter: (e) => e.pointerType === 'mouse' && abrir(e.currentTarget),
        onPointerLeave: (e) => e.pointerType === 'mouse' && fechar(),
        // Ao soltar, não ao encostar: começar a rolar com o dedo na tag não abre.
        onPointerUp: (e) => {
          if (e.pointerType === 'mouse') return;
          if (aberta) fechar();
          else abrir(e.currentTarget);
        },
        onFocus: (e) => e.currentTarget.matches(':focus-visible') && abrir(e.currentTarget),
        onBlur: fechar,
      })}
      <span
        ref={dica}
        id={id}
        role="tooltip"
        popover="manual"
        className="dica-tip"
        data-aberta={aberta || undefined}
      >
        {texto}
      </span>
    </>
  );
}
