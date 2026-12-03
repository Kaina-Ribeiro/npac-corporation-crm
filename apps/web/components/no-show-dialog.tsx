'use client';
import type { LeadCatalog, MeetingDTO } from '@npac/shared';
import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { brasiliaInput, clientApi } from '@/lib/client-api';
import { closeWithMotion } from '@/lib/dialog-motion';
import { cancelNotice, meetingWhen, openMeetingsOf } from '@/lib/open-meetings';
import { toBrasiliaInput } from '@/lib/stage-fields';
import { button, control, Field, FormError, quietButton } from './crm-ui';
import { showToast } from './toast';

/** Reunião que recebe o No-show ou o Remarcado. */
export type NoShowMeeting = {
  id: string;
  version: number;
  leadId: string;
  leadName: string;
  scheduledAt: string;
  closerId: string;
  /** Remarcado (NPAC-107, "2A"): a janelinha pede só a nova data e o closer. */
  rescheduled?: boolean;
  /** Quem remarca é o closer (NPAC-108, "1A"): só a data, a nova reunião fica com ele. */
  ownCloser?: boolean;
};

/** Próximo passo depois do no-show (NPAC-91, mensagem ao Igor de 01/12/2026, "1A"). */
const NEXT_STEPS = [
  { key: 'FOLLOW_UP', label: 'Novo follow-up' },
  { key: 'MEETING', label: 'Remarcar reunião' },
  { key: 'LOST', label: 'Lead perdido' },
] as const;
type Next = (typeof NEXT_STEPS)[number]['key'];

/**
 * No-show com o próximo passo (NPAC-91, Igor 01/12/2026, "1A, 2A, 3A"): no-show é resultado da
 * reunião, não etapa. "Novo follow-up" já vem escolhido (pede a data e leva para Em follow-up);
 * "Remarcar reunião" marca outra (Agendado do Follow); "Lead perdido" leva para Sem Perfil. Fechar não
 * salva nada: o No-show entra junto com o próximo passo, numa chamada só. Ficha e Hoje; o closer marca
 * direto, sem a janelinha (a API leva o lead para Em follow-up e avisa o SDR).
 * Com `rescheduled` (NPAC-107, Igor 03/12/2026, "2A") é o "Remarcado" da ficha: só a nova reunião, pelo
 * mesmo caminho do "Remarcar reunião". O closer também passa por aqui e só põe a data (`ownCloser`).
 */
export function NoShowDialog({
  meeting,
  team,
  onSaved,
  onClose,
}: {
  meeting: NoShowMeeting;
  team: LeadCatalog['team'];
  /** Salvou: quem abriu recarrega os dados. */
  onSaved: () => void;
  /** Fechou (salvou ou cancelou); quem abriu desmonta a janelinha. */
  onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [next, setNext] = useState<Next>(meeting.rescheduled ? 'MEETING' : 'FOLLOW_UP');
  const outcome = meeting.rescheduled ? 'RESCHEDULED' : 'NO_SHOW';
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [now] = useState(() => new Date().toISOString());
  /** Reuniões futuras do lead: "Lead perdido" diz quais serão canceladas. */
  const [openMeetings, setOpenMeetings] = useState<MeetingDTO[]>([]);
  useEffect(() => {
    ref.current?.showModal();
    let alive = true;
    clientApi<MeetingDTO[]>(`/api/meetings?leadId=${meeting.leadId}`)
      .then((ms) => alive && setOpenMeetings(openMeetingsOf(ms)))
      .catch(() => undefined);
    return () => {
      alive = false;
    };
    // Só ao abrir: a janelinha é montada para uma reunião.
  }, []);
  const closer = team.find((u) => u.id === meeting.closerId)?.name;

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError('');
    const f = new FormData(e.currentTarget);
    setBusy(true);
    try {
      await clientApi(
        `/api/meetings/${meeting.id}/outcome`,
        'POST',
        next === 'LOST'
          ? { version: meeting.version, outcome, next }
          : {
              version: meeting.version,
              outcome,
              next,
              at: brasiliaInput(String(f.get('at') ?? '')),
              ...(next === 'MEETING'
                ? { closerId: meeting.ownCloser ? meeting.closerId : f.get('closerId') }
                : {}),
            },
      );
      showToast();
      onSaved();
      closeWithMotion(ref.current, onClose);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      onCancel={(e) => {
        e.preventDefault();
        closeWithMotion(ref.current, onClose);
      }}
      data-own-motion
      className="dlg m-auto w-[min(480px,calc(100vw-32px))] rounded-3xl bg-[var(--bg)] p-0 text-ink shadow-[0_30px_80px_-20px_rgba(0,0,0,.45)] backdrop:bg-black/30 backdrop:backdrop-blur-[2px]"
    >
      <form onSubmit={submit} className="flex flex-col gap-4 p-6">
        <h2 id={titleId} className="text-lg font-bold tracking-[-0.02em]">
          {meeting.rescheduled ? 'Remarcar reunião' : 'Próximo passo'}
        </h2>
        <div className="flex items-center gap-3 rounded-2xl bg-black/[.04] px-3.5 py-3 dark:bg-white/[.06]">
          <span
            aria-hidden="true"
            className={`size-2 flex-none rounded-full ${meeting.rescheduled ? 'bg-ink3' : 'bg-danger'}`}
          />
          <div className="min-w-0 flex-1">
            <p className="text-sm font-semibold break-words">{meeting.leadName}</p>
            <p className="text-xs break-words text-ink2">
              <span className="mr-1.5 inline-block rounded-md bg-black/5 px-1.5 leading-[18px] font-semibold dark:bg-white/10">
                {meeting.rescheduled ? 'Remarcado' : 'No-show'}
              </span>
              <span className="first-letter:uppercase">{meetingWhen(meeting.scheduledAt)}</span>
              {closer && ` · ${closer}`}
            </p>
          </div>
        </div>
        {!meeting.rescheduled && (
          <fieldset className="flex min-w-0 flex-col">
            <legend className="sr-only">Próximo passo</legend>
            <div className="grid grid-cols-3 gap-1 rounded-2xl bg-black/[.06] p-1 dark:bg-white/[.08]">
              {NEXT_STEPS.map((o) => (
                // Destaque pelo estado do React: `:has(:checked)` às vezes não redesenha no Chrome.
                <label
                  key={o.key}
                  className={`grid min-h-11 cursor-pointer place-items-center rounded-xl px-2 py-1.5 text-center text-[13px] leading-tight font-semibold transition-[background,color,box-shadow] duration-150 has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-[var(--gold-ring)] ${
                    next === o.key
                      ? 'bg-[var(--bg)] text-ink shadow-[0_1px_2px_rgba(0,0,0,.12),0_0_0_0.5px_rgba(0,0,0,.06)] dark:bg-white/15'
                      : 'text-ink2 hover:text-ink'
                  }`}
                >
                  <input
                    type="radio"
                    name="next"
                    value={o.key}
                    className="sr-only"
                    checked={next === o.key}
                    onChange={() => {
                      setNext(o.key);
                      setError('');
                    }}
                  />
                  {o.label}
                </label>
              ))}
            </div>
          </fieldset>
        )}
        {next === 'LOST' ? (
          <p className="text-sm text-ink2" role="status">
            O lead vai para Sem Perfil. {cancelNotice(openMeetings)}
          </p>
        ) : (
          <div
            key={next}
            className={`grid gap-3 ${next === 'MEETING' && !meeting.ownCloser ? 'sm:grid-cols-2' : ''}`}
          >
            <Field
              label={
                next === 'MEETING'
                  ? 'Data e hora da reunião (Brasília)'
                  : 'Nova data de contato (Brasília)'
              }
            >
              <input
                name="at"
                type="datetime-local"
                required
                min={toBrasiliaInput(now)}
                className={control}
              />
            </Field>
            {next === 'MEETING' && !meeting.ownCloser && (
              <Field label="Closer da reunião">
                <select
                  name="closerId"
                  className={control}
                  required
                  defaultValue={
                    team.some((u) => u.id === meeting.closerId && u.canClose)
                      ? meeting.closerId
                      : ''
                  }
                >
                  <option value="" disabled>
                    Escolha o closer
                  </option>
                  {team
                    .filter((u) => u.canClose)
                    .map((u) => (
                      <option key={u.id} value={u.id}>
                        {u.name}
                      </option>
                    ))}
                </select>
              </Field>
            )}
          </div>
        )}
        <FormError message={error} />
        <div className="flex flex-wrap justify-end gap-2">
          <button
            type="button"
            className={quietButton}
            onClick={() => closeWithMotion(ref.current, onClose)}
          >
            Cancelar
          </button>
          <button className={button} disabled={busy}>
            {busy ? 'Salvando…' : 'Salvar'}
          </button>
        </div>
      </form>
    </dialog>
  );
}
