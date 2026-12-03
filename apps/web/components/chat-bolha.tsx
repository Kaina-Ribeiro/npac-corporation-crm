'use client';
import Link from 'next/link';
import {
  memo,
  useEffect,
  useRef,
  type CSSProperties,
  type MouseEvent,
  type PointerEvent,
} from 'react';
import { partesDaMensagem } from '@npac/shared/drive';
import { proporcao, resumoDoPdf } from '@/lib/chat-anexo';
import type { Anexo, Mensagem } from '@/lib/chat-mensagem';
import { Canal, icBaixar, icCadeado, icDoc, icPontos, icSeta, icTocar, icX } from './chat-icons';

/** Com mouse (ou teclado) o menu é um cartão; no toque, a bolha sobe e o resto clareia. */
export type ModoMenu = 'mouse' | 'toque';

/** Segurar a mensagem (ms) e quanto o dedo pode andar (px) sem virar rolagem. */
const SEGURAR_MS = 450;
const FOLGA = 10;

/** Volta inteira do anel de progresso (raio 22 no quadro de 50). */
const VOLTA = 2 * Math.PI * 22;

/** Anel dourado sobre a foto que está subindo; o X cancela, enquanto ainda há o que cancelar. */
function Anel({ pct, onCancelar }: { pct: number; onCancelar: () => void }) {
  const miolo = (
    <span>
      <svg className="volta" viewBox="0 0 50 50" fill="none" strokeWidth={3} aria-hidden="true">
        <circle cx={25} cy={25} r={22} stroke="rgba(255,255,255,.22)" />
        <circle
          cx={25}
          cy={25}
          r={22}
          stroke="#e2bb66"
          strokeLinecap="round"
          strokeDasharray={`${VOLTA * pct} ${VOLTA}`}
        />
      </svg>
      {pct < 1 && icX}
    </span>
  );
  return pct < 1 ? (
    <button type="button" className="ch-anel" aria-label="Cancelar envio" onClick={onCancelar}>
      {miolo}
    </button>
  ) : (
    <span className="ch-anel">{miolo}</span>
  );
}

/** A foto na conversa: só a miniatura, no tamanho certo desde o começo. O toque abre a inteira. */
function Quadro({
  m,
  anexo,
  previa,
  onVer,
  onCancelar,
}: {
  m: Mensagem;
  anexo: Anexo;
  previa?: string;
  onVer: () => void;
  onCancelar: () => void;
}) {
  const [largura, altura] = [anexo.largura ?? 4, anexo.altura ?? 3];
  const p = proporcao(largura, altura);
  const foto = (
    <img
      src={previa ?? `/api/chat/anexos/${m.id}/mini`}
      alt=""
      draggable={false}
      loading={previa ? undefined : 'lazy'}
      decoding="async"
      style={{ aspectRatio: p }}
    />
  );
  const classe = `ch-quadro ${p < 1 ? 'em-pe' : ''}`;
  if (m.id > 0)
    return (
      <button type="button" className={classe} aria-label="Abrir foto" onClick={onVer}>
        {foto}
      </button>
    );
  return (
    <span className={classe} data-envio={m.indo || m.falhou || undefined}>
      {foto}
      {m.indo && <Anel pct={m.pct ?? 0} onCancelar={onCancelar} />}
    </span>
  );
}

function CartaoPdf({
  m,
  anexo,
  onCancelar,
}: {
  m: Mensagem;
  anexo: Anexo;
  onCancelar: () => void;
}) {
  const miolo = (
    <>
      <Canal icone={icDoc} />
      <span className="ch-tx">
        <b>{anexo.nome}</b>
        <span>{resumoDoPdf(anexo.bytes)}</span>
      </span>
    </>
  );
  if (m.id > 0)
    return (
      <a className="ch-cartao doc" href={`/api/chat/anexos/${m.id}`} download={anexo.nome}>
        {miolo}
        {icBaixar}
      </a>
    );
  return (
    <span className="ch-cartao doc" data-envio={m.indo || m.falhou || undefined}>
      {miolo}
      {m.indo && (m.pct ?? 0) < 1 && (
        <button
          type="button"
          className="ch-cancelar toque"
          aria-label="Cancelar envio"
          onClick={onCancelar}
        >
          {icX}
        </button>
      )}
    </span>
  );
}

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
  semMenu = false,
  previa,
  onMenu,
  onVer,
  onCancelar,
}: {
  m: Mensagem;
  /** Última do bloco: leva o rabinho. */
  cauda: boolean;
  /** Menu desta mensagem aberto, e como. */
  menu?: ModoMenu;
  editando?: boolean;
  /** Nada a fazer com ela (foto sem texto de outra pessoa): sem "…" e sem segurar. */
  semMenu?: boolean;
  /** Miniatura que já está neste aparelho: a foto que acabou de subir não pisca. */
  previa?: string;
  /** Abre o menu desta mensagem, ou fecha o que estiver aberto (`null`). */
  onMenu: (aberto: { id: number; modo: ModoMenu } | null) => void;
  /** Tela cheia: a foto ou o arquivo do Drive desta mensagem. */
  onVer: (id: number, drive: boolean) => void;
  onCancelar: (id: number) => void;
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
      // Com o menu aberto no toque, tocar na bolha só fecha (não abre a foto nem a ficha).
      if (!segurou.current && menu !== 'toque') return;
      if (!segurou.current) onMenu(null);
      segurou.current = false;
      e.preventDefault();
      e.stopPropagation();
    },
  };

  const { partes, drive } = partesDaMensagem(m.body);
  const foto = m.anexo?.tipo === 'FOTO' ? m.anexo : undefined;
  const conteudo = (
    <>
      {partes.map((p, i) =>
        'texto' in p ? (
          p.texto
        ) : (
          <a key={i} className="ch-link" href={p.link} target="_blank" rel="noopener noreferrer">
            {p.link}
          </a>
        ),
      )}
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
      {m.anexo?.tipo === 'PDF' && (
        <CartaoPdf m={m} anexo={m.anexo} onCancelar={() => onCancelar(m.id)} />
      )}
      {drive && (
        <button type="button" className="ch-cartao doc" onClick={() => onVer(m.id, true)}>
          <Canal icone={icTocar} />
          <span className="ch-tx">
            <b>Google Drive</b>
            <span>Abrir aqui</span>
          </span>
          {icSeta}
        </button>
      )}
    </>
  );
  const legenda = !!(partes.length || m.editedAt || m.lead || drive);
  const classes = [
    'ch-b',
    cauda && (!foto || legenda) && 'cauda',
    foto && 'ch-midia',
    foto && legenda && 'legenda',
    !partes.length && 'sem-texto',
  ];

  return (
    <li
      className={classes.filter(Boolean).join(' ')}
      // Foto pequena não estica além do tamanho dela.
      style={foto?.largura ? ({ '--ch-foto': `${foto.largura}px` } as CSSProperties) : undefined}
      data-msg={m.id}
      data-alta={menu === 'toque' || undefined}
      data-editando={editando || undefined}
      // Envio ainda sem ID do servidor não tem menu.
      {...(m.id > 0 && !semMenu ? gestos : {})}
    >
      {foto && (
        <Quadro
          m={m}
          anexo={foto}
          previa={previa ?? m.previa}
          onVer={() => onVer(m.id, false)}
          onCancelar={() => onCancelar(m.id)}
        />
      )}
      {foto ? legenda && <span className="txt">{conteudo}</span> : conteudo}
      {m.id > 0 && !semMenu && (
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
