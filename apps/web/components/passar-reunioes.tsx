'use client';
import { useEffect, useId, useRef, type FormEvent } from 'react';
import { closeWithMotion } from '@/lib/dialog-motion';
import { button, control, Field, quietButton } from './crm-ui';

/** Closer que vai deixar de ser closer e tem reuniões marcadas. */
export type SaidaDeCloser = {
  nome: string;
  /** Reuniões marcadas (futuras, sem resultado) em nome da pessoa. */
  reunioes: number;
  titulo: string;
  texto?: string;
  /** Botão que confirma: "Desativar", "Trocar cargo"… */
  rotulo: string;
  /** Recebe quem assume; é a ação que muda a conta. */
  fazer: (meetingsTo: string) => void;
};

/**
 * "Um closer saiu da equipe e tinha reuniões marcadas: o sistema pergunta qual closer assume" (NPAC-108,
 * Igor 03/12/2026, "2A"). Uma janelinha só, no lugar do aviso do Desativar; sem escolher, nada muda. A API
 * exige o mesmo (409 `MEETINGS_TO_PASS`) e passa as reuniões junto da mudança.
 */
export function PassarReunioes({
  saida,
  closers,
  onClose,
}: {
  saida: SaidaDeCloser;
  /** Closers ativos, sem a própria pessoa. */
  closers: { id: string; name: string }[];
  onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => ref.current?.showModal(), []);
  const fechar = () => closeWithMotion(ref.current, onClose);

  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    saida.fazer(String(new FormData(e.currentTarget).get('meetingsTo')));
    fechar();
  }

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      onCancel={(e) => {
        e.preventDefault();
        fechar();
      }}
      data-own-motion
      className="dlg m-auto w-[min(440px,calc(100vw-32px))] rounded-3xl bg-[var(--bg)] p-0 text-ink shadow-[0_30px_80px_-20px_rgba(0,0,0,.45)] backdrop:bg-black/30 backdrop:backdrop-blur-[2px]"
    >
      <form onSubmit={submit} className="flex flex-col gap-4 p-6">
        <div className="flex flex-col gap-1.5">
          <h2 id={titleId} className="text-lg font-bold tracking-[-0.02em]">
            {saida.titulo}
          </h2>
          {saida.texto && <p className="text-sm text-ink2">{saida.texto}</p>}
        </div>
        <p className="rounded-2xl bg-black/[.04] px-3.5 py-3 text-sm font-semibold dark:bg-white/[.06]">
          {saida.nome} tem {saida.reunioes}{' '}
          {saida.reunioes === 1 ? 'reunião marcada' : 'reuniões marcadas'}.
        </p>
        <Field label="Closer que assume">
          <select name="meetingsTo" className={control} required defaultValue="">
            <option value="" disabled>
              Escolha o closer
            </option>
            {closers.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </Field>
        <div className="flex flex-wrap justify-end gap-2">
          <button type="button" className={quietButton} onClick={fechar}>
            Cancelar
          </button>
          <button className={button}>{saida.rotulo}</button>
        </div>
      </form>
    </dialog>
  );
}
