'use client';
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { ACEITA, escolher, proporcao, type TipoDoAnexo } from '@/lib/chat-anexo';
import type { ArquivoPronto } from '@/lib/chat-mensagem';
import { Canal, icClipe, icDoc, icFoto, icX } from './chat-icons';
import { teclaDoMenu } from './chat-menu';

/** Arquivo na cápsula, à espera do envio; a foto fica sem `pronto` enquanto é reduzida. */
export type NaCapsula = {
  id: number;
  tipo: TipoDoAnexo;
  nome: string;
  pronto?: ArquivoPronto;
};

/** Os arquivos da cápsula (NPAC-102): entram pelo clipe, colados ou arrastados, até 5 por vez. */
export function useAnexos() {
  const [itens, setItens] = useState<NaCapsula[]>([]);
  const [aviso, setAviso] = useState<string | null>(null);
  /** A lista mais nova, para quem roda fora da tela (a foto que ficou pronta, vários de uma vez). */
  const lista = useRef<NaCapsula[]>([]);
  const proximo = useRef(0);
  const mudar = useCallback((para: NaCapsula[]) => {
    lista.current = para;
    setItens(para);
  }, []);
  const tirar = useCallback(
    (id: number) => {
      mudar(lista.current.filter((i) => i.id !== id));
      setAviso(null);
    },
    [mudar],
  );
  const juntar = useCallback(
    (arquivos: File[]) => {
      if (!arquivos.length) return;
      const { entram, recusa } = escolher(arquivos, lista.current.length);
      setAviso(recusa);
      for (const { arquivo, tipo } of entram) {
        const id = (proximo.current += 1);
        mudar([...lista.current, { id, tipo, nome: arquivo.name }]);
        // O código que reduz a foto só vem com o primeiro arquivo.
        void import('@/lib/chat-foto')
          .then((f) => (tipo === 'FOTO' ? f.prepararFoto(arquivo) : f.prepararPdf(arquivo)))
          .then(
            (pronto) => mudar(lista.current.map((i) => (i.id === id ? { ...i, pronto } : i))),
            (e: Error) => {
              if (!lista.current.some((i) => i.id === id)) return;
              tirar(id);
              setAviso(e.message);
            },
          );
      }
    },
    [mudar, tirar],
  );
  const limpar = useCallback(() => {
    mudar([]);
    setAviso(null);
  }, [mudar]);
  const semAviso = useCallback(() => setAviso(null), []);
  return { itens, aviso, juntar, tirar, limpar, semAviso };
}

const temArquivo = (e: DragEvent) => !!e.dataTransfer?.types.includes('Files');

/**
 * Arrastar um arquivo para a conversa. Fora dela o arquivo não faz nada: sem isso, o navegador trocava
 * o CRM pelo arquivo. `pode` é falso durante a edição.
 */
export function useSoltar(
  conversa: RefObject<HTMLElement | null>,
  pode: boolean,
  juntar: (arquivos: File[]) => void,
) {
  const [soltando, setSoltando] = useState(false);
  useEffect(() => {
    const dentro = (e: DragEvent) => pode && !!conversa.current?.contains(e.target as Node);
    const porCima = (e: DragEvent) => {
      if (!temArquivo(e)) return;
      e.preventDefault();
      const aqui = dentro(e);
      e.dataTransfer!.dropEffect = aqui ? 'copy' : 'none';
      setSoltando(aqui);
    };
    const saiu = (e: DragEvent) => !e.relatedTarget && setSoltando(false);
    const soltou = (e: DragEvent) => {
      if (!temArquivo(e)) return;
      e.preventDefault();
      setSoltando(false);
      if (dentro(e)) juntar([...e.dataTransfer!.files]);
    };
    window.addEventListener('dragover', porCima);
    window.addEventListener('dragleave', saiu);
    window.addEventListener('drop', soltou);
    return () => {
      window.removeEventListener('dragover', porCima);
      window.removeEventListener('dragleave', saiu);
      window.removeEventListener('drop', soltou);
    };
  }, [conversa, pode, juntar]);
  return soltando && pode;
}

export const Soltar = () => (
  <div className="ch-soltar">
    <Canal icone={icClipe} />
    <div>
      <b>Solte para anexar</b>
      <p>Foto ou PDF</p>
    </div>
  </div>
);

/** Prévia na cápsula: um arquivo fica grande; vários, em miniaturas. */
export function Previas({ itens, onTirar }: { itens: NaCapsula[]; onTirar: (id: number) => void }) {
  const uma = itens.length === 1;
  return (
    <ul className="ch-previas" aria-label="Arquivos para enviar">
      {itens.map(({ id, tipo, nome, pronto }) => (
        <li
          key={id}
          className={`ch-previa ${tipo === 'PDF' ? 'doc' : uma ? 'so' : ''}`}
          aria-busy={!pronto || undefined}
        >
          {tipo === 'PDF' ? (
            <>
              <Canal icone={icDoc} />
              <b>{nome}</b>
            </>
          ) : (
            pronto && (
              <img
                src={pronto.previa}
                alt={nome}
                draggable={false}
                style={
                  uma ? { aspectRatio: proporcao(pronto.largura!, pronto.altura!) } : undefined
                }
              />
            )
          )}
          <button
            type="button"
            className="tirar toque"
            aria-label={`Tirar ${nome}`}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => onTirar(id)}
          >
            {icX}
          </button>
        </li>
      ))}
    </ul>
  );
}

const OPCOES = [
  { tipo: 'FOTO', rotulo: 'Foto', icone: icFoto },
  { tipo: 'PDF', rotulo: 'PDF', icone: icDoc },
] as const;

/**
 * O clipe. Com mouse abre as opções, com o tamanho máximo; no toque vai direto ao menu do aparelho
 * (fotos, câmera e arquivos).
 */
export function Clipe({ onArquivos }: { onArquivos: (arquivos: File[]) => void }) {
  const entrada = useRef<HTMLInputElement>(null);
  const botao = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const [aberto, setAberto] = useState(false);
  const fechar = () => {
    setAberto(false);
    botao.current?.focus({ preventScroll: true });
  };
  const abrirAparelho = (aceita: string) => {
    const el = entrada.current!;
    el.accept = aceita;
    // O mesmo arquivo de novo também conta como escolha.
    el.value = '';
    el.click();
  };

  // Na camada de cima do navegador, encostado na cápsula e acima dela.
  useLayoutEffect(() => {
    const el = menu.current;
    const capsula = botao.current?.closest('.ch-capsula')?.getBoundingClientRect();
    if (!aberto || !el || !capsula) return;
    el.showPopover?.();
    el.style.right = `${document.documentElement.clientWidth - capsula.right}px`;
    el.style.bottom = `${window.innerHeight - capsula.top + 10}px`;
    el.querySelector('button')?.focus({ preventScroll: true });
    const fora = (e: PointerEvent) => {
      const alvo = e.target as Node;
      if (!el.contains(alvo) && !botao.current?.contains(alvo)) setAberto(false);
    };
    const sumir = () => setAberto(false);
    document.addEventListener('pointerdown', fora, true);
    window.addEventListener('resize', sumir);
    return () => {
      document.removeEventListener('pointerdown', fora, true);
      window.removeEventListener('resize', sumir);
    };
  }, [aberto]);

  return (
    <>
      <button
        ref={botao}
        type="button"
        className="ch-clipe toque"
        aria-label="Anexar foto ou PDF"
        aria-expanded={aberto}
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => {
          if (window.matchMedia('(pointer: coarse)').matches)
            abrirAparelho(`${ACEITA.FOTO},${ACEITA.PDF}`);
          else setAberto((v) => !v);
        }}
      >
        {icClipe}
      </button>
      <input
        ref={entrada}
        type="file"
        multiple
        hidden
        tabIndex={-1}
        onChange={(e) => onArquivos([...(e.target.files ?? [])])}
      />
      {aberto && (
        <div
          ref={menu}
          role="menu"
          aria-label="Anexar"
          popover="manual"
          className="ch-acoes ch-anexar"
          onKeyDown={(e) => teclaDoMenu(e, e.currentTarget, fechar)}
        >
          {OPCOES.map((o) => (
            <button
              key={o.tipo}
              type="button"
              role="menuitem"
              onMouseEnter={(e) => e.currentTarget.focus({ preventScroll: true })}
              onClick={() => {
                fechar();
                abrirAparelho(ACEITA[o.tipo]);
              }}
            >
              {o.icone}
              <span>
                <b>{o.rotulo}</b>
                <small>Até 20 MB</small>
              </span>
            </button>
          ))}
          <p>
            Print: cole com <kbd>Ctrl V</kbd>. Vídeo: cole o link do Google Drive.
          </p>
        </div>
      )}
    </>
  );
}
