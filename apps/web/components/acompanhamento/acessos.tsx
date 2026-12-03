'use client';
import {
  ALCANCE_DICA,
  ALCANCE_LABEL,
  ALCANCE_TITULO,
  ALCANCES_NA_TELA,
  type Alcance,
} from '@npac/shared/alcance';
import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import { control } from '@/components/crm-ui';
import { closeWithMotion } from '@/lib/dialog-motion';

// "Acessos" do cargo Acompanhamento (NPAC-54, Fase 3B; opção A aprovada em 03/12/2026): quem dá o acesso lê
// o que cada opção libera antes de escolher. No convite e no pedido, as duas ficam abertas
// (`AcessosOpcoes`); na lista da equipe, um campo com o acesso atual que abre as mesmas duas
// (`AcessosCampo`).

const nomeDoGrupo = (nome?: string) => (nome ? `${ALCANCE_TITULO} de ${nome}` : ALCANCE_TITULO);

/** Setas andam entre as duas opções; `mudar` diz o que fazer ao chegar na outra. */
function andar(e: KeyboardEvent<HTMLElement>, mudar?: (i: number) => void) {
  const passo = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
  if (!passo) return;
  e.preventDefault();
  const botoes = [...e.currentTarget.querySelectorAll<HTMLButtonElement>('button')];
  const i = botoes.indexOf(document.activeElement as HTMLButtonElement);
  const j = (i + passo + botoes.length) % botoes.length;
  botoes[j]?.focus();
  mudar?.(j);
}

function Opcao({
  alcance,
  marcada,
  papel,
  onClick,
}: {
  alcance: Alcance;
  marcada: boolean;
  papel: 'radio' | 'menuitemradio';
  onClick: () => void;
}) {
  const id = useId();
  return (
    <button
      type="button"
      role={papel}
      aria-checked={marcada}
      aria-labelledby={`${id}-t`}
      aria-describedby={`${id}-d`}
      tabIndex={marcada ? 0 : -1}
      className="acs-op"
      onClick={onClick}
    >
      <span className="acs-bola" aria-hidden="true">
        <svg viewBox="0 0 12 12">
          <path d="M2.5 6.4 4.9 8.7 9.5 3.6" />
        </svg>
      </span>
      <span>
        <b id={`${id}-t`}>{ALCANCE_LABEL[alcance]}</b>
        <small id={`${id}-d`}>{ALCANCE_DICA[alcance]}</small>
      </span>
    </button>
  );
}

/** Escolha única de formulário (convite e pedido de acesso): as duas opções à vista. */
export function AcessosOpcoes({
  value,
  onChange,
  nome,
}: {
  value: Alcance;
  onChange: (a: Alcance) => void;
  nome?: string;
}) {
  return (
    <div className="acs">
      <span className="acs-rotulo" aria-hidden="true">
        {ALCANCE_TITULO}
      </span>
      <div
        className="acs-lista"
        role="radiogroup"
        aria-label={nomeDoGrupo(nome)}
        onKeyDown={(e) => andar(e, (i) => onChange(ALCANCES_NA_TELA[i]!))}
      >
        {ALCANCES_NA_TELA.map((a) => (
          <Opcao
            key={a}
            alcance={a}
            marcada={a === value}
            papel="radio"
            onClick={() => onChange(a)}
          />
        ))}
      </div>
    </div>
  );
}

const MARGEM = 8;
const DISTANCIA = 6;

/**
 * O acesso atual da pessoa na lista da equipe. Tocar abre as duas opções explicadas: folha de baixo no
 * celular, menu preso ao campo a partir de 768 px. Só a escolha troca o acesso (`onChange`); fora, Esc e
 * rolar a página fecham sem mudar nada.
 */
export function AcessosCampo({
  value,
  onChange,
  nome,
  rosto,
  disabled,
  title,
}: {
  value: Alcance;
  onChange: (a: Alcance) => void;
  nome: string;
  /** Rosto da pessoa, no topo da folha do celular. */
  rosto: ReactNode;
  disabled?: boolean;
  title?: string;
}) {
  const campo = useRef<HTMLButtonElement>(null);
  const [aberto, setAberto] = useState(false);
  return (
    <div className="acs-campo" title={title}>
      <button
        ref={campo}
        type="button"
        className={control}
        aria-label={`${nomeDoGrupo(nome)}: ${ALCANCE_LABEL[value]}`}
        aria-haspopup="menu"
        aria-expanded={aberto}
        disabled={disabled}
        onClick={() => setAberto(true)}
      >
        <span>{ALCANCE_TITULO}</span>
        <b>{ALCANCE_LABEL[value]}</b>
        <svg viewBox="0 0 16 16" aria-hidden="true">
          <path d="m4 6 4 4 4-4" />
        </svg>
      </button>
      {aberto && (
        <AcessosMenu
          campo={campo}
          value={value}
          nome={nome}
          rosto={rosto}
          onEscolher={(a) => a !== value && onChange(a)}
          onFechar={() => setAberto(false)}
        />
      )}
    </div>
  );
}

function AcessosMenu({
  campo,
  value,
  nome,
  rosto,
  onEscolher,
  onFechar,
}: {
  campo: React.RefObject<HTMLButtonElement | null>;
  value: Alcance;
  nome: string;
  rosto: ReactNode;
  onEscolher: (a: Alcance) => void;
  onFechar: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const fechar = () => closeWithMotion(ref.current);

  // Janela modal (teclado, Esc e toque fora de graça), posta no lugar antes de pintar.
  useLayoutEffect(() => {
    const d = ref.current;
    const c = campo.current;
    if (!d || !c) return;
    if (!d.open) d.showModal();
    d.querySelector<HTMLElement>('[aria-checked="true"]')?.focus({ preventScroll: true });
    const r = c.getBoundingClientRect();
    d.style.setProperty('--acs-larg', `${Math.round(r.width)}px`);
    // `offset*`: a medida sem o recuo da animação de entrada.
    const abaixo = r.bottom + DISTANCIA;
    const cabe = abaixo + d.offsetHeight <= window.innerHeight - MARGEM;
    const top = cabe ? abaixo : Math.max(MARGEM, r.top - DISTANCIA - d.offsetHeight);
    // Alinhado à esquerda do campo; se passaria da borda do cartão, alinha à direita dele.
    const borda = c.closest('.card')?.getBoundingClientRect().right ?? window.innerWidth;
    const left = r.left + d.offsetWidth > borda ? r.right - d.offsetWidth : r.left;
    d.style.setProperty('--acs-top', `${Math.round(top)}px`);
    d.style.setProperty('--acs-left', `${Math.round(Math.max(MARGEM, left))}px`);
  }, [campo]);

  // Preso ao campo (a partir de 768 px), o menu ficaria solto se ele saísse do lugar; girar a tela muda
  // tudo. Compara a posição: o aviso de uma rolagem que acabou antes de abrir chega depois e não fecha.
  useEffect(() => {
    const c = campo.current;
    const largura = window.innerWidth;
    const topo = c?.getBoundingClientRect().top ?? 0;
    const rolou = () => {
      if (c && Math.abs(c.getBoundingClientRect().top - topo) > 2) closeWithMotion(ref.current);
    };
    const girou = () => window.innerWidth !== largura && closeWithMotion(ref.current);
    if (matchMedia('(min-width: 768px)').matches) addEventListener('scroll', rolou);
    addEventListener('resize', girou);
    return () => {
      removeEventListener('scroll', rolou);
      removeEventListener('resize', girou);
    };
  }, [campo]);

  return (
    <dialog
      ref={ref}
      aria-label={nomeDoGrupo(nome)}
      data-own-motion
      className="acs-menu dlg"
      onClose={onFechar}
      onCancel={(e) => {
        e.preventDefault();
        fechar();
      }}
      // O fundo da janela é dela mesma: clique no próprio `<dialog>` é clique fora.
      onClick={(e) => e.target === e.currentTarget && fechar()}
    >
      <div className="acs-corpo">
        <header aria-hidden="true">
          {rosto}
          <b>{nomeDoGrupo(nome)}</b>
        </header>
        <div
          className="acs-lista"
          role="menu"
          aria-label={nomeDoGrupo(nome)}
          onKeyDown={(e) => andar(e)}
        >
          {ALCANCES_NA_TELA.map((a) => (
            <Opcao
              key={a}
              alcance={a}
              marcada={a === value}
              papel="menuitemradio"
              onClick={() => {
                onEscolher(a);
                fechar();
              }}
            />
          ))}
        </div>
      </div>
    </dialog>
  );
}
