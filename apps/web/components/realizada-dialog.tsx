'use client';
import { useRouter } from 'next/navigation';
import { useEffect, useId, useRef } from 'react';
import { closeWithMotion } from '@/lib/dialog-motion';
import { button, quietButton } from './crm-ui';
import { startNavProgress } from './shell/nav-progress';

/**
 * Depois da "Realizada" no Hoje (NPAC-91, Igor 01/12/2026, "2B" e "2A"): pergunta para onde vai o lead.
 * "Mover para" abre a ficha já no "Mover para"; "Agora não" deixa o lead no Agendado e a pessoa segue
 * na fila do Hoje (marcar várias reuniões em sequência continua sem sair da tela).
 */
export function RealizadaDialog({
  leadId,
  leadName,
  onClose,
}: {
  leadId: string;
  leadName: string;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const router = useRouter();
  useEffect(() => {
    ref.current?.showModal();
  }, []);
  const close = () => closeWithMotion(ref.current, onClose);
  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      data-own-motion
      className="dlg m-auto w-[min(420px,calc(100vw-32px))] rounded-3xl bg-[var(--bg)] p-0 text-ink shadow-[0_30px_80px_-20px_rgba(0,0,0,.45)] backdrop:bg-black/30 backdrop:backdrop-blur-[2px]"
    >
      <div className="flex flex-col gap-4 p-6">
        <h2 id={titleId} className="text-lg font-bold tracking-[-0.02em]">
          Reunião realizada
        </h2>
        <p className="text-sm">
          <span className="font-semibold break-words">{leadName}</span>.{' '}
          <span className="text-ink2">Para onde vai o lead agora?</span>
        </p>
        <div className="flex flex-wrap justify-end gap-2">
          <button type="button" className={quietButton} onClick={close}>
            Agora não
          </button>
          <button
            type="button"
            className={button}
            onClick={() => {
              const href = `/leads/${leadId}?mover=1`;
              startNavProgress(href);
              router.push(href);
            }}
          >
            Mover para
          </button>
        </div>
      </div>
    </dialog>
  );
}
