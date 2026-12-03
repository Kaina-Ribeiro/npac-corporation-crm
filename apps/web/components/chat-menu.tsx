'use client';
import { useEffect, useLayoutEffect, useRef, type KeyboardEvent, type ReactNode } from 'react';
import { CHAT_REACOES, type ChatReacao } from '@npac/shared/chat';
import { lugarDoMenu } from '@/lib/chat-lugar';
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
/** O botão que abriu: o foco volta para ele. */
const focarAtalho = (id: number, modo: ModoMenu) =>
  daMensagem(id, ` .ch-atalhos [data-abre="${modo === 'reagir' ? 'reagir' : 'menu'}"]`)?.focus({
    preventScroll: true,
  });

/**
 * Setas, Home e End andam no menu; Esc e Tab fecham. Vale para o da mensagem e o do clipe. A fila de reações é
 * uma linha só: para os lados entre elas, para baixo e para cima sai dela.
 */
export function teclaDoMenu(e: KeyboardEvent, menu: HTMLElement, fechar: () => void) {
  const todos = [...menu.querySelectorAll('button')];
  const reacoes = todos.filter((b) => b.matches('.ch-emojis button'));
  const foco = document.activeElement as HTMLButtonElement;
  const naFila = reacoes.indexOf(foco);
  const passo = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
  if (naFila >= 0 && passo) {
    e.preventDefault();
    reacoes[(naFila + passo + reacoes.length) % reacoes.length]?.focus();
    return;
  }
  const daFila = reacoes.find((b) => b.ariaChecked === 'true') ?? reacoes[0];
  const botoes = [...(daFila ? [daFila] : []), ...todos.filter((b) => !reacoes.includes(b))];
  const atual = naFila >= 0 ? 0 : botoes.indexOf(foco);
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

/** As seis reações; a minha fica dourada, e tocar nela tira. */
function Emojis({
  minha,
  modo,
  onReagir,
}: {
  minha: ChatReacao | null;
  modo: ModoMenu;
  onReagir: (emoji: ChatReacao) => void;
}) {
  return CHAT_REACOES.map((emoji) => (
    <button
      key={emoji}
      type="button"
      role="menuitemradio"
      aria-checked={emoji === minha}
      aria-label={`Reagir com ${emoji}`}
      onMouseEnter={(e) => modo !== 'toque' && e.currentTarget.focus({ preventScroll: true })}
      onClick={() => onReagir(emoji)}
    >
      {emoji}
    </button>
  ));
}

/**
 * Menu da mensagem (NPAC-102). Fica na camada de cima do navegador (`popover`), fora do recorte da
 * rolagem, encostado na bolha: embaixo dela ou, sem espaço, em cima (`lugarDoMenu`). As reações vão no topo do
 * cartão (mouse), numa barra solta do outro lado da bolha (toque) ou sozinhas (o atalho "Reagir"). Com teclado:
 * setas, Enter e Esc, e o foco volta para a mensagem.
 */
export function ChatMenu({
  id,
  eu,
  modo,
  itens,
  nota,
  minha,
  onReagir,
  onClose,
}: {
  id: number;
  /** Mensagem minha: o menu alinha à direita da bolha. */
  eu: boolean;
  modo: ModoMenu;
  itens: ItemDoMenu[];
  nota: string;
  /** A minha reação nesta mensagem. */
  minha: ChatReacao | null;
  onReagir: (emoji: ChatReacao) => void;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  /** Fora do computador as reações ficam soltas, do outro lado da bolha. */
  const barra = useRef<HTMLDivElement>(null);
  const colocar = () => {
    const bolha = daMensagem(id)?.getBoundingClientRect();
    if (!bolha) return;
    const vv = window.visualViewport;
    const [topo, esq] = [vv?.offsetTop ?? 0, vv?.offsetLeft ?? 0];
    const [alt, larg] = [vv?.height ?? window.innerHeight, vv?.width ?? window.innerWidth];
    // As reações que a mensagem já tem ficam penduradas embaixo dela.
    const etiquetas = daMensagem(id, ' > .ch-reacoes')?.getBoundingClientRect().bottom ?? 0;
    const y = lugarDoMenu({
      bolha: { top: bolha.top, bottom: Math.max(bolha.bottom, etiquetas) },
      cartao: ref.current?.offsetHeight ?? 0,
      barra: barra.current?.offsetHeight ?? 0,
      min: topo + 12,
      max: topo + alt - (modo === 'toque' ? 28 : 12),
    });
    for (const [el, top] of [
      [ref.current, y.cartao],
      [barra.current, y.barra],
    ] as const) {
      if (!el) continue;
      const w = el.offsetWidth;
      const x = eu ? bolha.right - w : bolha.left;
      el.style.top = `${top}px`;
      el.style.left = `${Math.max(esq + 10, Math.min(x, esq + larg - w - 10))}px`;
      el.style.transformOrigin = `${eu ? 'right' : 'left'} ${top < bolha.top ? 'bottom' : 'top'}`;
    }
  };
  // A conversa muda embaixo (mensagem nova, edição): o menu acompanha a bolha.
  useLayoutEffect(colocar);

  const fechar = useRef(onClose);
  useEffect(() => {
    fechar.current = onClose;
  });
  useLayoutEffect(() => {
    // Sem `popover` no navegador o cartão aparece do mesmo jeito, só que dentro da conversa.
    for (const el of [barra.current, ref.current]) {
      if (!el) continue;
      if (el.isConnected && !el.matches('[data-aberto]')) el.showPopover?.();
      el.dataset.aberto = '';
    }
    colocar();
    const el = (ref.current ?? barra.current)!;
    if (modo !== 'toque') {
      const primeiro =
        modo === 'mouse' ? ':scope > button' : `button${minha ? '[aria-checked="true"]' : ''}`;
      el.querySelector<HTMLElement>(primeiro)?.focus({ preventScroll: true });
      return;
    }
    // No toque com o teclado aberto o foco fica no campo: o teclado não fecha e nada pula.
    if (!document.activeElement?.matches('textarea, input')) el.focus({ preventScroll: true });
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
      if ([ref, barra].some((r) => r.current?.contains(alvo)) || alvo.closest('.ch-atalhos'))
        return;
      fechar.current();
    };
    rola?.addEventListener('scroll', aoRolar, { passive: true });
    window.addEventListener('resize', acompanhar);
    window.visualViewport?.addEventListener('resize', acompanhar);
    if (modo !== 'toque') document.addEventListener('pointerdown', fora, true);
    return () => {
      rola?.removeEventListener('scroll', aoRolar);
      window.removeEventListener('resize', acompanhar);
      window.visualViewport?.removeEventListener('resize', acompanhar);
      document.removeEventListener('pointerdown', fora, true);
    };
  }, [id, modo]);

  const aoTeclar = (e: KeyboardEvent<HTMLDivElement>) =>
    teclaDoMenu(e, e.currentTarget, () => {
      onClose();
      focarAtalho(id, modo);
    });
  const reagir = (emoji: ChatReacao) => {
    onClose();
    if (modo !== 'toque') focarAtalho(id, modo);
    onReagir(emoji);
  };
  const emojis = <Emojis minha={minha} modo={modo} onReagir={reagir} />;

  return (
    <>
      {modo !== 'mouse' && (
        <div
          ref={barra}
          role="menu"
          tabIndex={-1}
          aria-label="Reagir"
          popover="manual"
          className="ch-emojis solta"
          onKeyDown={aoTeclar}
        >
          {emojis}
        </div>
      )}
      {modo !== 'reagir' && (
        <div
          ref={ref}
          role="menu"
          tabIndex={-1}
          aria-label="Opções da mensagem"
          popover="manual"
          className="ch-acoes"
          onKeyDown={aoTeclar}
        >
          {modo === 'mouse' && (
            <div role="group" aria-label="Reagir" className="ch-emojis">
              {emojis}
            </div>
          )}
          {itens.map((i) => (
            <button
              key={i.rotulo}
              type="button"
              role="menuitem"
              className={i.perigo ? 'perigo' : undefined}
              // O mouse leva o destaque junto, como as setas.
              onMouseEnter={(e) =>
                modo === 'mouse' && e.currentTarget.focus({ preventScroll: true })
              }
              onClick={() => {
                onClose();
                // Quem veio pelo teclado volta para a mensagem; responder, editar e apagar levam o foco depois.
                if (modo === 'mouse') focarAtalho(id, modo);
                i.fazer();
              }}
            >
              {i.icone}
              {i.rotulo}
            </button>
          ))}
          {nota && <p>{nota}</p>}
        </div>
      )}
    </>
  );
}
