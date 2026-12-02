'use client';
import Link from 'next/link';
import { memo, useEffect, useRef, type MouseEvent, type PointerEvent } from 'react';
import type { Mensagem } from '@/lib/chat-mensagem';
import { Canal, icCadeado, icPontos, icSeta } from './chat-icons';

/** Com mouse (ou teclado) o menu é um cartão; no toque, a bolha sobe e o resto clareia. */
export type ModoMenu = 'mouse' | 'toque';

/** Segurar a mensagem (ms) e quanto o dedo pode andar (px) sem virar rolagem. */
const SEGURAR_MS = 450;
const FOLGA = 10;

/**
 * Uma mensagem da conversa (NPAC-102): o texto, o "editada", a menção e as portas do menu: "…" ao
 * passar o mouse (também pelo Tab), botão direito e segurar no toque. `memo` porque digitar na
 * cápsula e abrir o menu não mudam as outras bolhas.
 */
export const Bolha = memo(function Bolha({
  m,
  cauda,
  menu,
  editando = false,
  onMenu,
}: {
  m: Mensagem;
  /** Última do bloco: leva o rabinho. */
  cauda: boolean;
  /** Menu desta mensagem aberto, e como. */
  menu?: ModoMenu;
  editando?: boolean;
  /** Abre o menu desta mensagem, ou fecha o que estiver aberto (`null`). */
  onMenu: (aberto: { id: number; modo: ModoMenu } | null) => void;
}) {
  const toque = useRef<{ timer: number; x: number; y: number } | null>(null);
  /** O dedo ainda está na tela depois de abrir o menu: o clique desse toque não abre a ficha. */
  const segurou = useRef(false);
  const soltar = () => {
    if (toque.current) window.clearTimeout(toque.current.timer);
    toque.current = null;
  };
  useEffect(() => soltar, []);

  const abrirSegurando = () => {
    soltar();
    if (segurou.current) return;
    segurou.current = true;
    navigator.vibrate?.(8);
    onMenu({ id: m.id, modo: 'toque' });
  };
  const gestos = {
    onPointerDown: (e: PointerEvent) => {
      segurou.current = false;
      if (e.pointerType === 'mouse' || !e.isPrimary || menu) return;
      soltar();
      toque.current = {
        timer: window.setTimeout(abrirSegurando, SEGURAR_MS),
        x: e.clientX,
        y: e.clientY,
      };
    },
    onPointerMove: (e: PointerEvent) => {
      const t = toque.current;
      if (t && Math.hypot(e.clientX - t.x, e.clientY - t.y) > FOLGA) soltar();
    },
    onPointerUp: soltar,
    onPointerCancel: soltar,
    onContextMenu: (e: MouseEvent) => {
      const tipo = (e.nativeEvent as globalThis.PointerEvent).pointerType;
      // Android: segurar também pede o menu do sistema.
      if (toque.current || segurou.current || tipo === 'touch') {
        e.preventDefault();
        abrirSegurando();
        return;
      }
      // Na menção e com um trecho marcado, o menu do navegador serve mais (abrir em outra aba, copiar o trecho).
      if ((e.target as Element).closest('a') || !window.getSelection()?.isCollapsed) return;
      e.preventDefault();
      onMenu({ id: m.id, modo: 'mouse' });
    },
    onClickCapture: (e: MouseEvent) => {
      if (!segurou.current) return;
      segurou.current = false;
      e.preventDefault();
      e.stopPropagation();
    },
    onClick: menu === 'toque' ? () => onMenu(null) : undefined,
  };

  return (
    <li
      className={`ch-b ${cauda ? 'cauda' : ''}`}
      data-msg={m.id}
      data-alta={menu === 'toque' || undefined}
      data-editando={editando || undefined}
      // Rascunho ainda sem ID do servidor não tem menu.
      {...(m.id > 0 ? gestos : {})}
    >
      {m.body}
      {m.editedAt && <span className="ch-editada">editada</span>}
      {m.lead &&
        (m.lead.name ? (
          <Link href={`/leads/${m.lead.id}`} className="ch-cartao">
            <Canal />
            <span className="ch-tx">
              <b>{m.lead.name}</b>
              <span>Abrir ficha</span>
            </span>
            {icSeta}
          </Link>
        ) : (
          <span className="ch-cartao restrito">
            <span aria-hidden="true" className="ch-canal">
              {icCadeado}
            </span>
            <span className="ch-tx">
              <b>lead restrito</b>
            </span>
          </span>
        ))}
      {m.id > 0 && (
        <span className="ch-atalhos">
          <button
            type="button"
            aria-label="Opções da mensagem"
            aria-haspopup="menu"
            aria-expanded={!!menu}
            onClick={() => onMenu(menu ? null : { id: m.id, modo: 'mouse' })}
          >
            {icPontos}
          </button>
        </span>
      )}
    </li>
  );
});
