'use client';
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { partesDaMensagem, previewDoDrive } from '@npac/shared/drive';
import { proporcao } from '@/lib/chat-anexo';
import { hora, rotuloDia } from '@/lib/chat-format';
import type { Mensagem } from '@/lib/chat-mensagem';
import { closeWithMotion } from '@/lib/dialog-motion';
import { Avatar, type TeamPhotos } from './avatar';
import { icBaixar, icSeta, icVoltar, icX } from './chat-icons';

/** Do que a miniatura já mostra à foto inteira, no mesmo lugar (só se a miniatura não é um recorte). */
const tamanhoDaFoto = ({
  largura,
  altura,
}: {
  largura: number;
  altura: number;
}): CSSProperties => ({
  width: `min(100cqw, calc(100cqh * ${largura / altura}), ${largura}px)`,
  aspectRatio: `${largura} / ${altura}`,
});

/**
 * Tela cheia do Chat (NPAC-102): a foto, com baixar e as setas no computador, ou o arquivo do Google
 * Drive, com o player das reuniões. O `<iframe>` só existe depois do toque no cartão. Escuro nos dois
 * temas, para a imagem mandar.
 */
export function ChatVisor({
  fotos,
  aberta,
  drive,
  meId,
  photos,
  onClose,
}: {
  /** As fotos da conversa já carregadas, na ordem (setas). */
  fotos: Mensagem[];
  aberta: Mensagem;
  /** Abre o link do Drive da mensagem, não a foto. */
  drive: boolean;
  meId: string;
  photos: TeamPhotos;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [atual, setAtual] = useState(aberta.id);
  const i = fotos.findIndex((f) => f.id === atual);
  const m = drive ? aberta : (fotos[i] ?? aberta);
  const { partes, drive: link } = partesDaMensagem(m.body);
  const texto = partes.map((p) => ('texto' in p ? p.texto : p.link)).join('');

  useLayoutEffect(() => {
    if (!ref.current?.open) ref.current?.showModal();
    // Sem isto o primeiro botão recebe o foco e, no iPhone, abre com o anel dourado.
    ref.current?.focus();
  }, []);
  const fechar = () => closeWithMotion(ref.current, onClose);
  const ir = (passo: number) => {
    const f = fotos[i + passo];
    if (!drive && f) setAtual(f.id);
  };
  // A próxima já chega enquanto a pessoa olha esta.
  const proxima = drive ? undefined : fotos[i + 1]?.id;
  useEffect(() => {
    if (proxima) new Image().src = `/api/chat/anexos/${proxima}`;
  }, [proxima]);

  const { anexo } = m;
  const recortada =
    !anexo?.largura ||
    !anexo.altura ||
    Math.abs(proporcao(anexo.largura, anexo.altura) - anexo.largura / anexo.altura) > 0.01;

  return (
    <dialog
      ref={ref}
      className="dlg ch-visor"
      tabIndex={-1}
      aria-label={drive ? 'Arquivo do Google Drive' : 'Foto'}
      onCancel={(e) => {
        e.preventDefault();
        fechar();
      }}
      onKeyDown={(e) => {
        if (e.key === 'ArrowLeft') ir(-1);
        else if (e.key === 'ArrowRight') ir(1);
      }}
    >
      <header>
        <Avatar name={m.authorName} photo={photos.photos[m.authorId]} className="ch-av" />
        <span className="ch-tx">
          <b>{m.authorId === meId ? 'Você' : m.authorName}</b>
          <span>
            {rotuloDia(m.createdAt)} às {hora(m.createdAt)}
          </span>
        </span>
        {drive
          ? link && (
              <a className="bt txt-bt" href={link.url} target="_blank" rel="noopener noreferrer">
                Abrir no Drive
              </a>
            )
          : anexo && (
              <a
                className="bt"
                href={`/api/chat/anexos/${m.id}`}
                download={anexo.nome}
                aria-label="Baixar"
              >
                {icBaixar}
              </a>
            )}
        <button type="button" className="bt" aria-label="Fechar" onClick={fechar}>
          {icX}
        </button>
      </header>
      <div
        className="ch-cena"
        // Clique no escuro, fora da foto, fecha.
        onClick={(e) => e.target === e.currentTarget && fechar()}
      >
        {drive && link ? (
          <div className="ch-player">
            <iframe
              src={previewDoDrive(link.id)}
              title="Google Drive"
              allow="autoplay; fullscreen"
              allowFullScreen
              referrerPolicy="no-referrer"
            />
          </div>
        ) : (
          anexo?.largura &&
          anexo.altura && (
            <img
              key={m.id}
              src={`/api/chat/anexos/${m.id}`}
              alt={texto || 'Foto'}
              width={anexo.largura}
              height={anexo.altura}
              style={{
                ...tamanhoDaFoto({ largura: anexo.largura, altura: anexo.altura }),
                // Enquanto a inteira chega, a miniatura que já está no aparelho.
                backgroundImage: recortada ? undefined : `url(/api/chat/anexos/${m.id}/mini)`,
              }}
            />
          )
        )}
        {!drive && i > 0 && (
          <button
            type="button"
            className="bt ant"
            aria-label="Foto anterior"
            onClick={() => ir(-1)}
          >
            {icVoltar}
          </button>
        )}
        {!drive && i >= 0 && i < fotos.length - 1 && (
          <button type="button" className="bt prox" aria-label="Próxima foto" onClick={() => ir(1)}>
            {icSeta}
          </button>
        )}
      </div>
      <footer>
        {texto}
        {drive && <small>Quem for assistir precisa ter acesso ao arquivo no Drive.</small>}
      </footer>
    </dialog>
  );
}
