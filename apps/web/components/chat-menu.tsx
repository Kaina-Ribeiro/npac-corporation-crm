'use client';
import { useEffect, useLayoutEffect, useRef, type KeyboardEvent, type ReactNode } from 'react';
import type { ModoMenu } from './chat-bolha';

export type ItemDoMenu = {
  rotulo: string;
  icone: ReactNode;
  /** Apagar: em vermelho, separado dos outros. */
  perigo?: boolean;
  fazer: () => void;
};

const daMensagem = (id: number, dentro = '') =>
  document.querySelector<HTMLElement>(`[data-msg="${id}"]${dentro}`);

/** Setas, Home e End andam no menu; Esc e Tab fecham. Vale para o da mensagem e o do clipe. */
export function teclaDoMenu(e: KeyboardEvent, menu: HTMLElement, fechar: () => void) {
  const botoes = [...menu.querySelectorAll('button')];
  const atual = botoes.indexOf(document.activeElement as HTMLButtonElement);
  const ir = (i: number) => {
    e.preventDefault();
    botoes[(i + botoes.length) % botoes.length]?.focus();
  };
  if (e.key === 'ArrowDown') ir(atual + 1);
  else if (e.key === 'ArrowUp') ir(atual < 0 ? -1 : atual - 1);
  else if (e.key === 'Home') ir(0);
  else if (e.key === 'End') ir(-1);
  else if (e.key === 'Escape' || e.key === 'Tab') {
    e.preventDefault();
    e.stopPropagation();
    fechar();
  }
}

/**
 * Menu da mensagem (NPAC-102). Fica na camada de cima do navegador (`popover`), fora do recorte da
 * rolagem, encostado na bolha: embaixo dela ou, sem espaço, em cima. Com teclado: setas, Enter e Esc,
 * e o foco volta para a mensagem.
 */
export function ChatMenu({
  id,
  eu,
  modo,
  itens,
  nota,
  onClose,
}: {
  id: number;
  /** Mensagem minha: o menu alinha à direita da bolha. */
  eu: boolean;
  modo: ModoMenu;
  itens: ItemDoMenu[];
  nota: string;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const colocar = () => {
    const el = ref.current;
    const bolha = daMensagem(id)?.getBoundingClientRect();
    if (!el || !bolha) return;
    const vv = window.visualViewport;
    const [topo, esq] = [vv?.offsetTop ?? 0, vv?.offsetLeft ?? 0];
    const [alt, larg] = [vv?.height ?? window.innerHeight, vv?.width ?? window.innerWidth];
    const [h, w] = [el.offsetHeight, el.offsetWidth];
    const min = topo + 12;
    const max = topo + alt - h - (modo === 'toque' ? 28 : 12);
    const embaixo = bolha.bottom + 10;
    const emCima = bolha.top - 10 - h;
    const y =
      embaixo <= max ? embaixo : emCima >= min ? emCima : Math.max(min, Math.min(embaixo, max));
    const x = eu ? bolha.right - w : bolha.left;
    el.style.top = `${y}px`;
    el.style.left = `${Math.max(esq + 10, Math.min(x, esq + larg - w - 10))}px`;
    el.style.transformOrigin = `${eu ? 'right' : 'left'} ${y < bolha.top ? 'bottom' : 'top'}`;
  };
  // A conversa muda embaixo (mensagem nova, edição): o menu acompanha a bolha.
  useLayoutEffect(colocar);

  const fechar = useRef(onClose);
  useEffect(() => {
    fechar.current = onClose;
  });
  useLayoutEffect(() => {
    const el = ref.current!;
    // Sem `popover` no navegador o cartão aparece do mesmo jeito, só que dentro da conversa.
    if (el.isConnected && !el.matches('[data-aberto]')) el.showPopover?.();
    el.dataset.aberto = '';
    colocar();
    // No toque com o teclado aberto o foco fica no campo: o teclado não fecha e nada pula.
    const digitando = document.activeElement?.matches('textarea, input');
    if (modo === 'mouse') el.querySelector('button')?.focus({ preventScroll: true });
    else if (!digitando) el.focus({ preventScroll: true });
  }, []);

  useEffect(() => {
    const acompanhar = () => colocar();
    const rola = daMensagem(id)?.closest('.ch-rola');
    const aoRolar = () => {
      const [b, r] = [daMensagem(id)?.getBoundingClientRect(), rola?.getBoundingClientRect()];
      if (!b || !r || b.bottom < r.top || b.top > r.bottom) fechar.current();
      else colocar();
    };
    const fora = (e: PointerEvent) => {
      const alvo = e.target as Element;
      // O "…" abre e fecha sozinho; o toque fora é do véu.
      if (ref.current?.contains(alvo) || alvo.closest('.ch-atalhos')) return;
      fechar.current();
    };
    rola?.addEventListener('scroll', aoRolar, { passive: true });
    window.addEventListener('resize', acompanhar);
    window.visualViewport?.addEventListener('resize', acompanhar);
    if (modo === 'mouse') document.addEventListener('pointerdown', fora, true);
    return () => {
      rola?.removeEventListener('scroll', aoRolar);
      window.removeEventListener('resize', acompanhar);
      window.visualViewport?.removeEventListener('resize', acompanhar);
      document.removeEventListener('pointerdown', fora, true);
    };
  }, [id, modo]);

  const aoTeclar = (e: KeyboardEvent) =>
    teclaDoMenu(e, ref.current!, () => {
      onClose();
      daMensagem(id, ' .ch-atalhos button')?.focus({ preventScroll: true });
    });

  return (
    <div
      ref={ref}
      role="menu"
      tabIndex={-1}
      aria-label="Opções da mensagem"
      popover="manual"
      className="ch-acoes"
      onKeyDown={aoTeclar}
    >
      {itens.map((i) => (
        <button
          key={i.rotulo}
          type="button"
          role="menuitem"
          className={i.perigo ? 'perigo' : undefined}
          // O mouse leva o destaque junto, como as setas.
          onMouseEnter={(e) => modo === 'mouse' && e.currentTarget.focus({ preventScroll: true })}
          onClick={() => {
            onClose();
            // Quem veio pelo teclado volta para a mensagem; editar e apagar levam o foco depois.
            if (modo === 'mouse')
              daMensagem(id, ' .ch-atalhos button')?.focus({ preventScroll: true });
            i.fazer();
          }}
        >
          {i.icone}
          {i.rotulo}
        </button>
      ))}
      {nota && <p>{nota}</p>}
    </div>
  );
}
