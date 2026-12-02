'use client';
import { useEffect, useRef, useState } from 'react';
import { closeWithMotion } from '@/lib/dialog-motion';
import { FormError } from './crm-ui';

/**
 * Confirmação de apagar (NPAC-102, 2A: some sem deixar nada), com o texto que vai sumir. No celular
 * sobe de baixo; no tablet e no computador, no meio. O foco começa no "Cancelar": Enter sem querer
 * não apaga. Deu erro, a frase aparece aqui mesmo e a mensagem fica.
 */
export function ChatApagar({
  texto,
  autor,
  paraQuem,
  onApagar,
  onClose,
}: {
  texto: string;
  /** Só na mensagem de outra pessoa (Head e Diretoria no Geral). */
  autor?: string;
  /** "toda a equipe" ou "você e para <nome>". */
  paraQuem: string;
  onApagar: () => Promise<void>;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const nao = useRef<HTMLButtonElement>(null);
  const [erro, setErro] = useState<string>();
  const [indo, setIndo] = useState(false);
  useEffect(() => {
    if (!ref.current?.open) ref.current?.showModal();
    nao.current?.focus();
  }, []);
  const fechar = () => closeWithMotion(ref.current, onClose);
  const apagar = async () => {
    setIndo(true);
    setErro(undefined);
    try {
      await onApagar();
      fechar();
    } catch (e) {
      setErro((e as Error).message);
      setIndo(false);
    }
  };

  return (
    <dialog
      ref={ref}
      className="dlg ch-apagar"
      aria-labelledby="ch-apagar-titulo"
      aria-describedby="ch-apagar-aviso"
      onCancel={(e) => {
        e.preventDefault();
        fechar();
      }}
      onClick={(e) => {
        // Toque no véu (fora da janela) fecha.
        const r = ref.current?.getBoundingClientRect();
        const dentro =
          r &&
          e.clientX >= r.left &&
          e.clientX <= r.right &&
          e.clientY >= r.top &&
          e.clientY <= r.bottom;
        if (e.target === ref.current && !dentro) fechar();
      }}
    >
      <h2 id="ch-apagar-titulo">Apagar mensagem?</h2>
      <p id="ch-apagar-aviso">Ela some para {paraQuem}, sem deixar aviso. Não dá para desfazer.</p>
      <blockquote>
        {autor && <b>{autor}</b>}
        <span>{texto}</span>
      </blockquote>
      <FormError message={erro} />
      <div className="ch-bts">
        <button type="button" className="sim" disabled={indo} onClick={() => void apagar()}>
          Apagar
        </button>
        <button ref={nao} type="button" className="nao" onClick={fechar}>
          Cancelar
        </button>
      </div>
    </dialog>
  );
}
