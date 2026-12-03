'use client';
import Link from 'next/link';
import {
  memo,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type MouseEvent,
  type PointerEvent,
} from 'react';
import { partesDaMensagem } from '@npac/shared/drive';
import { proporcao, resumoDoPdf } from '@/lib/chat-anexo';
import type { ChatReacao } from '@npac/shared/chat';
import { quemReagiu, type Anexo, type Mensagem, type Resposta } from '@/lib/chat-mensagem';
import {
  Canal,
  icBaixar,
  icCadeado,
  icDoc,
  icPontos,
  icResponder,
  icSeta,
  icSorriso,
  icTocar,
  icX,
} from './chat-icons';

/**
 * Com mouse (ou teclado) o menu é um cartão; no toque, a bolha sobe e o resto clareia. `reagir` = só a
 * barra das reações, pelo atalho ao lado da bolha.
 */
export type ModoMenu = 'mouse' | 'toque' | 'reagir';

/** Segurar a mensagem (ms) e quanto o dedo pode andar (px) sem virar rolagem. */
const SEGURAR_MS = 450;
const FOLGA = 10;
/** Arrastar para responder: a partir de quanto vale e até onde a bolha vai (px). */
const PUXOU = 56;
const PUXA_MAX = 72;
/** Faixa das bordas da tela que é do aparelho (voltar e avançar do iPhone): dali não se arrasta. */
const BORDA = 24;
/** Quanto o balão de quem reagiu fica depois de segurar (ms). */
const BALAO_MS = 2500;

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

/** O gesto já é nosso: sem isto o Chrome do Android engole o primeiro toque depois de arrastar. */
const soNosso = (e: TouchEvent) => e.cancelable && e.preventDefault();

/** A mensagem respondida, em cima da resposta: tocar leva até ela. */
function Cita({ r, meId, onIr }: { r: Resposta; meId: string; onIr: (id: number) => void }) {
  if (r.kind === 'DELETED')
    return (
      <span className="ch-cita">
        <span className="ch-tx">
          <span>Mensagem apagada</span>
        </span>
      </span>
    );
  const autor = r.authorId === meId ? 'Você' : r.authorName;
  return (
    <button
      type="button"
      className="ch-cita"
      aria-label={`Ir para a mensagem de ${autor}: ${r.text}`}
      onClick={() => onIr(r.id)}
    >
      <span className="ch-tx">
        <b>{autor}</b>
        <span>{r.text}</span>
      </span>
      {r.kind === 'FOTO' && (
        <img
          src={`/api/chat/anexos/${r.id}/mini`}
          alt=""
          draggable={false}
          loading="lazy"
          decoding="async"
        />
      )}
    </button>
  );
}

/**
 * As reações penduradas na bolha: tocar põe, troca ou tira a minha; passar o mouse ou segurar mostra
 * quem reagiu.
 */
function Reacoes({ m, onReagir }: { m: Mensagem; onReagir: (emoji: ChatReacao) => void }) {
  const [balao, setBalao] = useState<ChatReacao | null>(null);
  const timer = useRef(0);
  const segurou = useRef(false);
  const parar = () => window.clearTimeout(timer.current);
  useEffect(() => parar, []);
  const mostrar = (emoji: ChatReacao) => {
    parar();
    segurou.current = true;
    navigator.vibrate?.(8);
    setBalao(emoji);
    timer.current = window.setTimeout(() => setBalao(null), BALAO_MS);
  };
  const soltar = () => {
    if (!segurou.current) parar();
  };
  return (
    <span className="ch-reacoes">
      {m.reactions!.map((r) => (
        <button
          key={r.emoji}
          type="button"
          className="toque"
          aria-pressed={r.mine}
          aria-label={`${r.emoji} ${r.count}: ${quemReagiu(r)}`}
          data-balao={balao === r.emoji || undefined}
          onPointerDown={(e) => {
            segurou.current = false;
            if (e.pointerType === 'mouse') return;
            // Segurar aqui é da reação, não da mensagem.
            e.stopPropagation();
            parar();
            setBalao(null);
            timer.current = window.setTimeout(() => mostrar(r.emoji), SEGURAR_MS);
          }}
          onPointerUp={soltar}
          onPointerCancel={soltar}
          onContextMenu={(e) => {
            if ((e.nativeEvent as globalThis.PointerEvent).pointerType === 'mouse') return;
            e.preventDefault();
            e.stopPropagation();
            if (!segurou.current) mostrar(r.emoji);
          }}
          onClick={() => {
            if (!segurou.current) onReagir(r.emoji);
            segurou.current = false;
          }}
        >
          {r.emoji}
          <span>{r.count}</span>
          <span aria-hidden="true" className="ch-balao">
            {quemReagiu(r)}
          </span>
        </button>
      ))}
    </span>
  );
}

/**
 * Uma mensagem da conversa (NPAC-102): a citação, o texto, o "editada", a menção, as reações e as
 * portas do menu: os atalhos ao passar o mouse (também pelo Tab), botão direito, segurar no toque e
 * arrastar para a esquerda, que responde. `memo` porque digitar na cápsula e abrir o menu não mudam as
 * outras bolhas.
 */
export const Bolha = memo(function Bolha({
  m,
  cauda,
  menu,
  editando = false,
  piscando = false,
  previa,
  meId,
  onMenu,
  onVer,
  onCancelar,
  onResponder,
  onReagir,
  onIr,
}: {
  m: Mensagem;
  /** Última do bloco: leva o rabinho. */
  cauda: boolean;
  /** Menu desta mensagem aberto, e como. */
  menu?: ModoMenu;
  editando?: boolean;
  /** Acabou de ser achada pela citação: pisca uma vez. */
  piscando?: boolean;
  /** Miniatura que já está neste aparelho: a foto que acabou de subir não pisca. */
  previa?: string;
  meId: string;
  /** Abre o menu desta mensagem, ou fecha o que estiver aberto (`null`). */
  onMenu: (aberto: { id: number; modo: ModoMenu } | null) => void;
  /** Tela cheia: a foto ou o arquivo do Drive desta mensagem. */
  onVer: (id: number, drive: boolean) => void;
  onCancelar: (id: number) => void;
  onResponder: (id: number) => void;
  onReagir: (id: number, emoji: ChatReacao) => void;
  /** Vai até a mensagem citada. */
  onIr: (id: number) => void;
}) {
  const bolha = useRef<HTMLLIElement>(null);
  const toque = useRef<{ timer: number; x: number; y: number } | null>(null);
  /** Arrastando para responder: onde o dedo estava e quanto a bolha já andou. */
  const puxada = useRef<{ x: number; px: number } | null>(null);
  const [puxando, setPuxando] = useState(false);
  /** O dedo ainda está na tela depois de abrir o menu: o clique desse toque não abre a ficha. */
  const segurou = useRef(false);
  const soltar = () => {
    if (toque.current) window.clearTimeout(toque.current.timer);
    toque.current = null;
  };
  useEffect(() => soltar, []);

  /** A bolha acompanha o dedo sem redesenhar nada. */
  const puxar = (px: number) => {
    const el = bolha.current!;
    el.style.setProperty('--puxa', `${Math.min(px / PUXOU, 1)}`);
    el.style.translate = px ? `${-px}px` : '';
  };
  const largar = (valendo: boolean) => {
    const p = puxada.current;
    if (!p) return;
    puxada.current = null;
    bolha.current!.removeEventListener('touchmove', soNosso);
    puxar(0);
    setPuxando(false);
    if (valendo && p.px >= PUXOU) onResponder(m.id);
  };
  const abrirSegurando = () => {
    soltar();
    if (segurou.current) return;
    segurou.current = true;
    navigator.vibrate?.(8);
    onMenu({ id: m.id, modo: 'toque' });
  };
  const gestos = {
    // Antes dos botões de dentro: o clique de cada toque começa do zero.
    onPointerDownCapture: () => {
      segurou.current = false;
    },
    onPointerDown: (e: PointerEvent) => {
      if (e.pointerType === 'mouse' || !e.isPrimary || menu) return;
      soltar();
      toque.current = {
        timer: window.setTimeout(abrirSegurando, SEGURAR_MS),
        x: e.clientX,
        y: e.clientY,
      };
    },
    onPointerMove: (e: PointerEvent<HTMLLIElement>) => {
      const p = puxada.current;
      if (p) {
        const px = Math.max(0, Math.min(p.x - e.clientX, PUXA_MAX));
        if (px >= PUXOU && p.px < PUXOU) navigator.vibrate?.(8);
        p.px = px;
        puxar(px);
        return;
      }
      const t = toque.current;
      if (!t) return;
      const [dx, dy] = [e.clientX - t.x, e.clientY - t.y];
      if (Math.hypot(dx, dy) <= FOLGA) return;
      soltar();
      // Para a esquerda e quase na horizontal é responder. O resto é rolagem ou gesto do aparelho.
      const daBorda = t.x < BORDA || t.x > window.innerWidth - BORDA;
      if (daBorda || -dx < 1.5 * Math.abs(dy)) return;
      // O toque que arrastou não abre a foto nem a ficha ao soltar.
      segurou.current = true;
      puxada.current = { x: e.clientX, px: 0 };
      e.currentTarget.addEventListener('touchmove', soNosso, { passive: false });
      setPuxando(true);
    },
    onPointerUp: () => {
      soltar();
      largar(true);
    },
    onPointerCancel: () => {
      soltar();
      largar(false);
    },
    onContextMenu: (e: MouseEvent) => {
      const tipo = (e.nativeEvent as globalThis.PointerEvent).pointerType;
      // Android: segurar também pede o menu do sistema.
      if (toque.current || segurou.current || tipo === 'touch') {
        e.preventDefault();
        if (!puxada.current) abrirSegurando();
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
  /** Envio ainda sem ID do servidor não tem menu, reação nem resposta. */
  const salva = m.id > 0;
  const classes = [
    'ch-b',
    cauda && (!foto || legenda) && 'cauda',
    foto && 'ch-midia',
    foto && (legenda || m.reply) && 'legenda',
    !partes.length && 'sem-texto',
  ];

  return (
    <li
      ref={bolha}
      className={classes.filter(Boolean).join(' ')}
      // Foto pequena não estica além do tamanho dela.
      style={foto?.largura ? ({ '--ch-foto': `${foto.largura}px` } as CSSProperties) : undefined}
      data-msg={m.id}
      data-alta={menu === 'toque' || undefined}
      data-editando={editando || undefined}
      data-piscando={piscando || undefined}
      data-puxando={puxando || undefined}
      data-reacoes={!!m.reactions?.length || undefined}
      {...(salva ? gestos : {})}
    >
      {m.reply && <Cita r={m.reply} meId={meId} onIr={onIr} />}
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
      {!!m.reactions?.length && <Reacoes m={m} onReagir={(emoji) => onReagir(m.id, emoji)} />}
      {puxando && (
        <span aria-hidden="true" className="ch-puxa">
          {icResponder}
        </span>
      )}
      {salva && (
        <span className="ch-atalhos">
          <button
            type="button"
            aria-label="Reagir"
            aria-haspopup="menu"
            aria-expanded={menu === 'reagir'}
            data-abre="reagir"
            onClick={() => onMenu(menu === 'reagir' ? null : { id: m.id, modo: 'reagir' })}
          >
            {icSorriso}
          </button>
          <button type="button" aria-label="Responder" onClick={() => onResponder(m.id)}>
            {icResponder}
          </button>
          <button
            type="button"
            aria-label="Opções da mensagem"
            aria-haspopup="menu"
            aria-expanded={menu === 'mouse' || menu === 'toque'}
            data-abre="menu"
            onClick={() => onMenu(menu && menu !== 'reagir' ? null : { id: m.id, modo: 'mouse' })}
          >
            {icPontos}
          </button>
        </span>
      )}
    </li>
  );
});
