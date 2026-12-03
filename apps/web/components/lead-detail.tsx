'use client';
import { isLeader, LOST_REASON_LABELS, TIER_LABELS } from '@npac/shared/enums';
import { papelNoLead } from '@npac/shared/permissions';
import { money } from '@npac/shared/money';
import { REMINDER_MINUTES } from '@npac/shared/reminders';
import { HandoffActions } from './handoff-actions';
import { MeetingReminder } from './meeting-reminder';
import type {
  DealDTO,
  FormResponseDTO,
  ProductDTO,
  LeadActivityDTO,
  LeadCatalog,
  LeadDTO,
  MeetingDTO,
  Role,
} from '@npac/shared';
import dynamic from 'next/dynamic';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { activityFields } from '@/lib/activity-text';
import { confirmLeaveSale } from '@/lib/leave-sale';
import { useReminderClock } from '@/lib/alerts';
import { brasiliaInput, clientApi } from '@/lib/client-api';
import { cancelNotice, openMeetingsOf } from '@/lib/open-meetings';
import {
  nextContactLabel,
  readStageFields,
  stageFieldsKind,
  stageNeedsFields,
  toBrasiliaInput,
} from '@/lib/stage-fields';
import { button, control, Field, FormError, quietButton } from './crm-ui';
import { StageOptionsAfterMeeting } from './stage-options-after-meeting';
import { LeadForm } from './lead-form';
import { PaymentComplete } from './payment-complete';
import { DirectSale } from './direct-sale';
import { SaleMark } from './sale-mark';
import { StageFields } from './stage-fields';
import { FinancePanel } from './finance-panel';
import { TaskCompleteButton } from './task-complete-button';
import { useCrmRefresh } from './shell/live-updates';
import type { NoShowMeeting } from './no-show-dialog';

/** NPAC-91: o próximo passo do No-show (e a nova data do Remarcado, NPAC-107), baixado só quando abre. */
const NoShowDialog = dynamic(() => import('./no-show-dialog').then((m) => m.NoShowDialog), {
  ssr: false,
});

const date = (s: string) =>
  new Date(s).toLocaleString('pt-BR', {
    timeZone: 'America/Sao_Paulo',
    dateStyle: 'short',
    timeStyle: 'short',
  });
/** "01/12": dia da reunião realizada (NPAC-91). */
const dayMonth = (s: string) =>
  new Date(s).toLocaleDateString('pt-BR', {
    timeZone: 'America/Sao_Paulo',
    day: '2-digit',
    month: '2-digit',
  });
/** A reunião já começou: dá para registrar se aconteceu ou foi no-show. */
const started = (at: string) => new Date(at).getTime() <= Date.now();
const EVENT_LABEL: Record<string, string> = {
  'lead.created': 'Lead cadastrado',
  'lead.imported': 'Lead importado',
  'lead.updated': 'Dados atualizados',
  'lead.moved': 'Etapa alterada',
  'lead.reassigned': 'Responsável alterado',
  'lead.called': 'Lead chamado',
  'lead.contact_rescheduled': 'Contato remarcado',
  'note.created': 'Nota adicionada',
  'note.updated': 'Nota atualizada',
  'task.created': 'Tarefa criada',
  'task.updated': 'Tarefa atualizada',
  'meeting.scheduled': 'Reunião agendada',
  'meeting.rescheduled': 'Reunião remarcada',
  'meeting.canceled': 'Reunião cancelada',
  'meeting.outcome': 'Resultado da reunião registrado',
  'meeting.no_show': 'No-show registrado',
  'meeting.confirmed': 'Confirmação enviada ao lead',
  'sale.registered': 'Venda registrada',
  'sale.pending': 'Venda a registrar (aviso ao closer)',
  'sale.reversed': 'Venda estornada',
  'payment.pending': 'Pagamento a completar (aviso ao closer)',
  'payment.received': 'Pagamento recebido',
  'form.received': 'Formulário preenchido',
};

/**
 * Liderança vê, por reunião, as etapas de confirmação já vencidas: feitas ou não
 * (NPAC-26: sem alerta extra, só o registro). Só as que a reunião já tinha quando foi marcada (NPAC-89).
 */
function ConfirmationSteps({ meeting: m }: { meeting: MeetingDTO }) {
  const now = useReminderClock([{ scheduledAt: m.scheduledAt }]);
  const at = new Date(m.scheduledAt).getTime();
  const set = new Date(m.scheduledSetAt).getTime();
  // NPAC-89 (Igor, "16A"): lembrete que já tinha passado quando a reunião foi marcada não aparece
  // (ex.: reunião das 10:30 cadastrada às 10:34 não mostra "1 h"/"15 min: não confirmada").
  const steps =
    now === null
      ? []
      : (['H1', 'M15'] as const).filter((s) => {
          const due = at - REMINDER_MINUTES[s] * 60_000;
          return now >= due && set <= due;
        });
  if (!steps.length) return null;
  return (
    <p className="flex flex-wrap gap-1.5 text-xs" aria-label="Confirmações ao lead">
      {steps.map((s) => {
        const ok = m.confirmations.includes(s);
        return (
          <span
            key={s}
            className={`rounded-full px-2 py-0.5 font-medium ${
              ok ? 'bg-black/5 text-ink2 dark:bg-white/10' : 'bg-danger/10 text-danger'
            }`}
          >
            {s === 'H1' ? '1 h' : '15 min'}: {ok ? 'confirmada' : 'não confirmada'}
          </span>
        );
      })}
    </p>
  );
}

export function LeadDetail({
  lead,
  activity,
  formResponses,
  catalog,
  meetings,
  deals,
  products,
  me,
}: {
  lead: LeadDTO;
  activity: LeadActivityDTO;
  formResponses: FormResponseDTO[];
  catalog: LeadCatalog;
  meetings: MeetingDTO[];
  /** `null` para quem não vê vendas e pagamentos (SDR). */
  deals: DealDTO[] | null;
  products: ProductDTO[];
  me: { id: string; role: Role; canProspect: boolean; canClose: boolean };
}) {
  const router = useRouter();
  // Papel neste lead (NPAC-90): quem é SDR e Closer age como SDR no lead de que é o dono e como
  // closer nos dos outros SDRs; para os demais é o próprio cargo.
  const papel: Role = isLeader(me.role)
    ? me.role
    : papelNoLead(me, { sdrId: lead.sdr.id }) === 'SDR'
      ? 'SDR'
      : 'CLOSER';
  useCrmRefresh(() => router.refresh());
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function mutate(
    path: string,
    method: string,
    body: object,
    after: () => void = () => router.refresh(),
  ) {
    setBusy(true);
    setError('');
    try {
      await clientApi(path, method, body);
      after();
      return true;
    } catch (e) {
      setError((e as Error).message);
      return false;
    } finally {
      setBusy(false);
    }
  }
  const add = (kind: 'notes' | 'tasks') => (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = e.currentTarget;
    const f = new FormData(form);
    void mutate(
      `/api/leads/${lead.id}/${kind}`,
      'POST',
      kind === 'notes'
        ? { body: f.get('body') }
        : {
            title: f.get('title'),
            dueAt: brasiliaInput(String(f.get('dueAt') ?? '')),
            ...(f.get('assigneeId') ? { assigneeId: f.get('assigneeId') } : {}),
          },
    ).then((ok) => {
      if (ok) form.reset();
    });
  };
  const person = (id: string) => catalog.team.find((u) => u.id === id)?.name ?? 'Membro do time';
  const stage = catalog.stages.find((s) => s.key === lead.stageKey)?.label;
  // "Mover para" uma etapa que pede dados (NPAC-38) mostra os campos antes de salvar.
  const [moveTo, setMoveTo] = useState('');
  // NPAC-91 (Igor, 01/12/2026, "1A"): No-show pede o próximo passo (o closer marca direto).
  const [noShow, setNoShow] = useState<NoShowMeeting | null>(null);
  // NPAC-91, "2B/2A": depois da Realizada, o "Mover para" abre; pode fechar e o lead fica no Agendado.
  const [afterDone, setAfterDone] = useState(false);
  const moveRef = useRef<HTMLSelectElement>(null);
  const [focusMove, setFocusMove] = useState(false);
  function openMove() {
    setAfterDone(true);
    setFocusMove(true);
  }
  // O select fica desativado enquanto salva: o foco vai depois que a tela libera.
  useEffect(() => {
    const select = moveRef.current;
    if (!focusMove || busy || !select) return;
    setFocusMove(false);
    // Só foco, contorno dourado e o aviso: abrir a lista sozinha engoliria o clique em "Agora não".
    select.scrollIntoView({ behavior: 'smooth', block: 'center' });
    select.focus({ preventScroll: true });
  }, [focusMove, busy]);
  // Vindo da Realizada do Hoje (`?mover=1`): abre o "Mover para" e limpa o endereço.
  useEffect(() => {
    const url = new URL(window.location.href);
    if (url.searchParams.get('mover') !== '1') return;
    url.searchParams.delete('mover');
    window.history.replaceState(window.history.state, '', url);
    openMove();
  }, []);
  // Reunião que já aconteceu (NPAC-62, Igor 23/11/2026, "1A"): o SDR dono do lead ou a liderança
  // lança com o horário passado e ela entra realizada.
  const [alreadyDone, setAlreadyDone] = useState(false);
  const canLogDone = isLeader(me.role) || papel === 'SDR';
  const marked = openMeetingsOf(meetings);
  const open = marked[0];
  const openMeeting = open
    ? { scheduledAt: open.scheduledAt, closerName: person(open.closerId) }
    : null;
  // Closer não agenda reunião (a API recusa): o Agendado só segue com reunião já marcada.
  const moveBlocked = stageFieldsKind(moveTo) === 'MEETING' && !openMeeting && papel === 'CLOSER';
  const payment = products.find((p) => p.id === lead.paymentProductId);
  // Venda a registrar (NPAC-41): o produto que o SDR informou no cadastro, só o nome.
  const soldProduct = products.find((p) => p.id === lead.soldProductId);
  // Pagamento parcial (NPAC-41): entrada já paga; o restante vence na data combinada.
  const entry = lead.paymentAmountCents ? lead.paymentEntryCents : null;
  // Item 13: quem completa é o closer escolhido pelo SDR, ou a liderança.
  const canComplete = lead.paymentToComplete && (isLeader(me.role) || lead.closer?.id === me.id);
  // Closer que só vê o lead pelo Agendou Pagamento o perde ao tirá-lo da etapa: volta ao Pipeline.
  // Também quando a reunião dele é a que sai: cancelada, ou a marcada na ida para Sem Perfil (NPAC-107).
  const afterCanceling = (canceled: MeetingDTO[], stays = false) => {
    const keepsLead =
      stays ||
      papel !== 'CLOSER' ||
      meetings.some((m) => m.closerId === me.id && !m.canceledAt && !canceled.includes(m)) ||
      Boolean(deals?.some((d) => !d.reversedAt));
    if (keepsLead) router.refresh();
    else router.push('/pipeline');
  };
  const afterMove = () => afterCanceling(moveTo === 'PERDIDO' ? marked : []);
  // Marcar venda (NPAC-48): depois da reunião realizada mais recente, pelo SDR do lead ou a liderança.
  const lastDone = meetings
    .filter((m) => !m.canceledAt && m.outcome === 'DONE')
    .sort((a, b) => b.scheduledAt.localeCompare(a.scheduledAt))[0];
  const canMark =
    lead.stageKey !== 'VENDA' &&
    lead.tier !== 'DESCOBRINDO' &&
    (isLeader(me.role) || (papel === 'SDR' && lead.sdr.id === me.id));
  // NPAC-68 (Igor, 23/11/2026): o cliente pagou. Em Agendou Pagamento a venda é marcada ao lado do
  // "Mover para", com o closer e o produto do pagamento; nas outras etapas, na reunião realizada.
  const paidMark = canMark && lead.stageKey === 'AGENDOU_PAGAMENTO';
  const canMarkSale = Boolean(lastDone) && canMark && !paidMark;
  const saleCloserId = lead.closer?.id ?? lastDone?.closerId;
  // Venda direta (NPAC-65, "4.1A, 2.1A"): sem reunião realizada, o SDR do lead ou a liderança marca a
  // venda escolhendo o closer. Em Agendou Pagamento sempre houve reunião (4.4B: lança-se a reunião).
  const directSale = canMark && !lastDone && lead.stageKey !== 'AGENDOU_PAGAMENTO';
  // O SDR não registra a venda: nos selects de etapa a dica da Venda aponta para o "Marcar venda".
  const saleHint =
    papel !== 'SDR'
      ? undefined
      : lastDone
        ? '(use “Marcar venda”)'
        : directSale
          ? '(use “Venda direta”)'
          : '(depois da reunião realizada)';
  function move(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    let body;
    try {
      body = readStageFields(moveTo, new FormData(e.currentTarget), {
        changed: true,
        withMeeting: !openMeeting,
        role: papel,
      });
    } catch (err) {
      setError((err as Error).message);
      return;
    }
    void mutate(
      `/api/leads/${lead.id}`,
      'PATCH',
      { version: lead.version, stageKey: moveTo, ...body },
      afterMove,
    ).then((ok) => {
      if (ok) setMoveTo('');
    });
  }
  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">{lead.name}</h1>
          <p className="mt-1 text-sm text-ink2">
            {stage} · {TIER_LABELS[lead.tier]} · SDR {lead.sdr.name}
          </p>
          {lead.saleToRegister && (
            // Cadastrado como Venda Fechada sem a venda (NPAC-39): closer e liderança registram.
            <div className="mt-3 flex flex-wrap items-center gap-3">
              <span className="sale-pending">Venda a registrar</span>
              {soldProduct && (
                <span className="text-sm">
                  Produto: <strong>{soldProduct.name}</strong>
                </span>
              )}
              {deals ? (
                <a className={button} href="#vendas">
                  Registrar venda
                </a>
              ) : (
                // Vinda de Agendou Pagamento (NPAC-68), o closer da venda pode ser outro que o da reunião.
                <span className="text-xs text-ink2">
                  {lead.closer && lead.closer.id !== lastDone?.closerId
                    ? `${lead.closer.name} registra a venda.`
                    : 'O closer da reunião registra a venda.'}
                </span>
              )}
            </div>
          )}
          {lead.paymentToComplete && (
            // O SDR informou produto e closer (item 13, 3A): falta o closer pôr valor e data.
            <div className="mt-3 flex flex-wrap items-center gap-3">
              <span className="sale-pending">Pagamento a completar</span>
              {payment && (
                <span className="text-sm">
                  Produto: <strong>{payment.name}</strong>
                </span>
              )}
              {lead.closer && (
                <span className="text-sm">
                  Closer: <strong>{lead.closer.name}</strong>
                </span>
              )}
              {lead.paymentEntryPaid && (
                <span className="text-xs text-ink2">Já pagou uma entrada</span>
              )}
            </div>
          )}
        </div>
        <div className="flex flex-wrap gap-2">
          <HandoffActions leadId={lead.id} />
          {lead.phone && (
            <a
              className={quietButton}
              href={`https://wa.me/${lead.phone.replace(/\D/g, '')}`}
              target="_blank"
              rel="noopener noreferrer"
            >
              WhatsApp
            </a>
          )}
          {lead.instagram && (
            <a
              className={quietButton}
              href={`https://www.instagram.com/${encodeURIComponent(lead.instagram)}/`}
              target="_blank"
              rel="noopener noreferrer"
              title={`Abrir o perfil @${lead.instagram} no Instagram`}
            >
              Instagram
            </a>
          )}
          {lead.instagram && <span className="px-3 py-2 text-sm text-ink2">@{lead.instagram}</span>}
          {lead.email && (
            <span className="min-w-0 px-3 py-2 text-sm break-all text-ink2">{lead.email}</span>
          )}
        </div>
      </div>
      {/* NPAC-92: o lembrete de reunião (push e Telegram) abre esta ficha; o dono do lead manda a
          confirmação pelo WhatsApp logo acima e registra aqui, como em Avisos e no Hoje. */}
      {lead.sdr.id === me.id &&
        meetings
          .filter((m) => !m.canceledAt && !m.outcome)
          .map((m) => (
            <MeetingReminder
              key={m.id}
              meetingId={m.id}
              leadName={lead.name}
              scheduledAt={m.scheduledAt}
              confirmed={m.confirmations}
              onConfirmed={() => router.refresh()}
            />
          ))}
      <FormError message={error} />
      {canComplete && (
        <PaymentComplete
          key={lead.version}
          lead={lead}
          product={payment}
          onDone={() => router.refresh()}
        />
      )}
      {/* Primeiro bloco da ficha (pedido do Igor, 10/11/2026): os dados à mão, sem rolar a página. */}
      {papel !== 'CLOSER' && (
        <details className="glass-card p-5">
          <summary className="toque cursor-pointer font-semibold">Editar dados do lead</summary>
          <div className="mt-5">
            <LeadForm
              lead={lead}
              catalog={catalog}
              me={{ ...me, role: papel }}
              products={products}
              openMeeting={openMeeting}
              saleHint={saleHint}
              meetingDone={Boolean(lastDone)}
              canceling={cancelNotice(marked)}
            />
          </div>
        </details>
      )}
      {/* O "Marcar venda" de Agendou Pagamento (NPAC-68) fica ao lado do formulário, no mesmo cartão. */}
      <div
        className={`glass-card flex flex-wrap items-end gap-3 p-4 ${afterDone ? 'shadow-[0_0_0_1.5px_var(--gold-deep)]' : ''}`}
      >
        {(afterDone || lead.reuniaoRealizada) && (
          // NPAC-91 (Igor, "2A"): depois da Realizada a pessoa escolhe a próxima etapa ou deixa no Agendado.
          <div className="flex w-full flex-wrap items-center justify-between gap-2" role="status">
            <p className="text-sm">
              <span className="font-semibold">
                Reunião realizada
                {lead.reuniaoRealizada && ` em ${dayMonth(lead.reuniaoRealizada)}`}.
              </span>{' '}
              <span className="text-ink2">Para onde vai o lead agora?</span>
            </p>
            {afterDone && (
              <button type="button" className={quietButton} onClick={() => setAfterDone(false)}>
                Agora não
              </button>
            )}
          </div>
        )}
        <form onSubmit={move} className="flex min-w-0 flex-1 flex-wrap items-end gap-3">
          <Field label="Mover para">
            <select
              id="move-stage"
              ref={moveRef}
              className={control}
              value={moveTo || lead.stageKey}
              onChange={(e) => {
                const target = e.target.value;
                setError('');
                setAfterDone(false);
                // Sair da Venda a registrar cancela a venda feita do SDR: pede confirmação (NPAC-51).
                if (!confirmLeaveSale(lead, target)) return;
                if (target === lead.stageKey) setMoveTo('');
                else if (stageNeedsFields(target)) setMoveTo(target);
                else {
                  setMoveTo('');
                  void mutate(
                    `/api/leads/${lead.id}`,
                    'PATCH',
                    { version: lead.version, stageKey: target },
                    afterMove,
                  );
                }
              }}
              disabled={busy}
            >
              <StageOptionsAfterMeeting
                stages={catalog.stages}
                current={lead.stageKey}
                incomeUnknown={lead.tier === 'DESCOBRINDO'}
                // SDR e liderança lançam ali a reunião que já aconteceu (NPAC-65); o closer, não.
                meetingDone={Boolean(lastDone) || papel !== 'CLOSER'}
                saleHint={saleHint}
              />
            </select>
          </Field>
          {moveTo ? (
            // Campos da etapa numa grade própria, abaixo do "Mover para" (larguras iguais no celular).
            <div className="grid w-full items-end gap-3 sm:grid-cols-2 xl:grid-cols-4">
              <StageFields
                key={moveTo}
                stage={moveTo}
                changed
                openMeeting={openMeeting}
                team={catalog.team}
                products={products}
                role={papel}
                lead={lead}
                meetingDone={Boolean(lastDone)}
                canceling={cancelNotice(marked)}
              />
              <div className="flex gap-2">
                {!moveBlocked && (
                  <button className={button} disabled={busy}>
                    {busy ? 'Salvando…' : 'Mover'}
                  </button>
                )}
                <button
                  type="button"
                  className={quietButton}
                  onClick={() => {
                    setMoveTo('');
                    setError('');
                  }}
                >
                  Cancelar
                </button>
              </div>
            </div>
          ) : (
            <span className="pb-3 text-xs text-ink2">
              {lead.stageKey === 'PERDIDO' ? (
                <>
                  Motivo:{' '}
                  {lead.lostReason === 'OUTRO' && lead.lostReasonOther
                    ? lead.lostReasonOther
                    : lead.lostReason
                      ? LOST_REASON_LABELS[lead.lostReason]
                      : 'não informado'}
                </>
              ) : lead.paymentToComplete ? (
                <>
                  {canComplete
                    ? 'Falta informar o valor e a data.'
                    : 'Aguardando o closer informar o valor e a data.'}
                </>
              ) : lead.stageKey === 'AGENDOU_PAGAMENTO' && papel === 'SDR' ? (
                // SDR não vê R$ nem a data combinada (item 13).
                <>
                  {payment ? `Produto: ${payment.name}` : 'Produto não informado'}
                  {lead.closer && ` · Closer: ${lead.closer.name}`}
                  {lead.paymentEntryPaid && ' · já pagou uma entrada'}
                </>
              ) : (
                <>
                  {entry ? 'Restante combinado para' : nextContactLabel(lead.stageKey)}:{' '}
                  {lead.nextContactAt ? date(lead.nextContactAt) : 'sem data'}
                  {payment &&
                    lead.paymentAmountCents &&
                    ` · ${payment.name} · ${money(lead.paymentAmountCents)}`}
                  {entry &&
                    lead.paymentAmountCents &&
                    ` · entrada de ${money(entry)} paga, faltam ${money(lead.paymentAmountCents - entry)}`}
                </>
              )}
            </span>
          )}
        </form>
        {paidMark &&
          !moveTo &&
          (lastDone && saleCloserId ? (
            <SaleMark
              key={lead.version}
              leadId={lead.id}
              version={lead.version}
              closerName={person(saleCloserId)}
              products={products.filter((p) => p.closerId === saleCloserId)}
              defaultProductId={lead.paymentProductId ?? ''}
              inline
              onDone={() => router.refresh()}
            />
          ) : (
            // Lead que entrou em Agendou Pagamento antes da NPAC-59, sem reunião realizada: o caminho
            // é lançar a reunião que já aconteceu (NPAC-62) e depois marcar a venda.
            <p className="flex flex-wrap items-center gap-2 pb-1 text-xs text-ink2">
              Para marcar a venda, marque antes a reunião como realizada.
              <a className={quietButton} href="#reunioes" onClick={() => setAlreadyDone(true)}>
                A reunião já aconteceu
              </a>
            </p>
          ))}
        {directSale && !moveTo && (
          <DirectSale
            key={lead.version}
            leadId={lead.id}
            version={lead.version}
            team={catalog.team}
            products={products}
            defaultCloserId={lead.closer?.id ?? ''}
            onDone={() => router.refresh()}
          />
        )}
      </div>
      <div className="grid items-start gap-5 lg:grid-cols-2 3xl:grid-cols-3 4xl:grid-cols-4">
        <section className="glass-card flex flex-col gap-4 p-5">
          <h2 className="text-lg font-bold">Notas</h2>
          {activity.notes.length === 0 && <p className="text-sm text-ink2">Nenhuma nota ainda.</p>}
          {activity.notes.map((n) => (
            <article key={n.id} className="border-b border-line pb-3">
              <p className="whitespace-pre-wrap text-sm">{n.body}</p>
              <p className="mt-1 text-xs text-ink2">
                {person(n.createdBy)} · {date(n.createdAt)}
              </p>
            </article>
          ))}
          <form onSubmit={add('notes')} className="flex flex-col gap-3">
            <Field label="Nova nota">
              <textarea
                name="body"
                className={`${control} min-h-24 py-3`}
                maxLength={5000}
                required
              />
            </Field>
            <button className={`${button} self-start`} disabled={busy}>
              Adicionar nota
            </button>
          </form>
        </section>
        <section className="glass-card flex flex-col gap-4 p-5">
          <h2 className="text-lg font-bold">Tarefas</h2>
          {activity.tasks.length === 0 && (
            <p className="text-sm text-ink2">Nenhuma tarefa ainda.</p>
          )}
          {activity.tasks.map((t) => (
            <div
              key={t.id}
              className="flex items-center justify-between gap-3 border-b border-line pb-3"
            >
              <div>
                <p className={`text-sm ${t.completedAt ? 'line-through text-ink2' : ''}`}>
                  {t.title}
                </p>
                <small className="text-xs text-ink2">
                  {[t.dueAt && date(t.dueAt), t.assigneeId !== me.id && person(t.assigneeId)]
                    .filter(Boolean)
                    .join(' · ')}
                </small>
              </div>
              {/* NPAC-67: concluir pede o que aconteceu e o próximo passo (o closer conclui direto). */}
              {!t.completedAt && papel !== 'CLOSER' ? (
                <TaskCompleteButton
                  task={{ ...t, leadId: lead.id, leadName: lead.name }}
                  team={catalog.team}
                  defaultCloserId={lead.closer?.id}
                  className={quietButton}
                  disabled={busy}
                  onSaved={() => router.refresh()}
                />
              ) : (
                <button
                  className={quietButton}
                  disabled={busy}
                  aria-label={`${t.completedAt ? 'Reabrir' : 'Concluir'} ${t.title}`}
                  onClick={() =>
                    void mutate(`/api/leads/${lead.id}/tasks/${t.id}`, 'PATCH', {
                      version: t.version,
                      completed: !t.completedAt,
                    })
                  }
                >
                  {t.completedAt ? 'Reabrir' : 'Concluir'}
                </button>
              )}
            </div>
          ))}
          <form onSubmit={add('tasks')} className="flex flex-col gap-3">
            <Field label="Nova tarefa">
              <input name="title" className={control} maxLength={200} required />
            </Field>
            <Field label="Vencimento (Brasília)">
              <input name="dueAt" type="datetime-local" className={control} />
            </Field>
            {isLeader(me.role) && lead.sdr.id !== me.id && (
              <Field label="Responsável">
                <select name="assigneeId" className={control} defaultValue={lead.sdr.id}>
                  <option value={lead.sdr.id}>{lead.sdr.name} (SDR do lead)</option>
                  <option value={me.id}>Eu</option>
                </select>
              </Field>
            )}
            <button className={`${button} self-start`} disabled={busy}>
              Adicionar tarefa
            </button>
          </form>
        </section>
        <section id="reunioes" className="glass-card flex scroll-mt-24 flex-col gap-4 p-5">
          <h2 className="text-lg font-bold">Reuniões</h2>
          {meetings.length === 0 && <p className="text-sm text-ink2">Nenhuma reunião agendada.</p>}
          {meetings.map((m) => (
            <article key={m.id} className="flex flex-col gap-3 border-b border-line pb-4">
              <p className="text-sm font-semibold">
                {date(m.scheduledAt)} · {person(m.closerId)}
              </p>
              <p className="text-xs text-ink2">
                {m.canceledAt
                  ? 'Cancelada'
                  : m.outcome === 'DONE'
                    ? 'Realizada'
                    : m.outcome === 'NO_SHOW'
                      ? 'No-show'
                      : m.outcome === 'RESCHEDULED'
                        ? 'Remarcada'
                        : 'Agendada'}
              </p>
              {isLeader(me.role) && !m.canceledAt && <ConfirmationSteps meeting={m} />}
              {canMarkSale && m.id === lastDone?.id && (
                <SaleMark
                  key={lead.version}
                  leadId={lead.id}
                  version={lead.version}
                  closerName={person(m.closerId)}
                  products={products.filter((p) => p.closerId === m.closerId)}
                  onDone={() => router.refresh()}
                />
              )}
              {!m.canceledAt && (
                <>
                  <div className="flex flex-wrap gap-2">
                    {/* Resultado só depois do horário marcado (a API recusa antes); registrado, só a liderança corrige. */}
                    {/* A correção não oferece o resultado que a reunião já tem (NPAC-82). */}
                    {started(m.scheduledAt) &&
                      (!m.outcome || isLeader(me.role)) &&
                      (
                        [
                          ['DONE', 'Realizada'],
                          ['NO_SHOW', 'No-show'],
                          ['RESCHEDULED', 'Remarcado'],
                        ] as const
                      )
                        .filter(([outcome]) => outcome !== m.outcome)
                        .map(([outcome, label]) => (
                          <button
                            key={outcome}
                            className={quietButton}
                            disabled={busy}
                            onClick={() => {
                              // NPAC-91: o SDR e a liderança escolhem o próximo passo do No-show. NPAC-107:
                              // o Remarcado pede a nova data, a não ser que ela já esteja marcada. NPAC-108:
                              // o closer também, e a nova reunião fica com ele.
                              const rescheduled = outcome === 'RESCHEDULED';
                              const ownCloser = papel === 'CLOSER';
                              if (
                                (outcome === 'NO_SHOW' && !ownCloser) ||
                                (rescheduled && !(ownCloser ? m.replaced : open))
                              ) {
                                setNoShow({
                                  id: m.id,
                                  version: m.version,
                                  leadId: lead.id,
                                  leadName: lead.name,
                                  scheduledAt: m.scheduledAt,
                                  closerId: m.closerId,
                                  rescheduled,
                                  ownCloser,
                                });
                                return;
                              }
                              void mutate(`/api/meetings/${m.id}/outcome`, 'POST', {
                                version: m.version,
                                outcome,
                              }).then((ok) => {
                                if (ok && outcome === 'DONE') openMove();
                              });
                            }}
                          >
                            {label}
                          </button>
                        ))}
                    {/* Com resultado a reunião está encerrada: não cancela, não remarca, não troca closer. */}
                    {!m.outcome && (
                      <button
                        className={quietButton}
                        disabled={busy}
                        onClick={() =>
                          void mutate(
                            `/api/meetings/${m.id}/cancel`,
                            'POST',
                            { version: m.version },
                            // O closer do pagamento ou da venda a registrar continua com o lead.
                            () =>
                              afterCanceling(
                                [m],
                                lead.closer?.id === me.id &&
                                  ['AGENDOU_PAGAMENTO', 'VENDA'].includes(lead.stageKey),
                              ),
                          )
                        }
                      >
                        Cancelar reunião
                      </button>
                    )}
                  </div>
                  {!m.outcome && (
                    <form
                      className="flex flex-col gap-2"
                      onSubmit={(e) => {
                        e.preventDefault();
                        const f = new FormData(e.currentTarget);
                        void mutate(`/api/meetings/${m.id}`, 'PATCH', {
                          version: m.version,
                          scheduledAt: brasiliaInput(String(f.get('scheduledAt') ?? '')),
                        });
                      }}
                    >
                      <Field label="Novo horário (Brasília)">
                        <input
                          name="scheduledAt"
                          type="datetime-local"
                          className={control}
                          required
                        />
                      </Field>
                      <button disabled={busy} className={`${quietButton} self-start`}>
                        Reagendar
                      </button>
                    </form>
                  )}
                  {isLeader(me.role) && !m.outcome && (
                    <Field label="Reatribuir closer">
                      <select
                        className={control}
                        value={m.closerId}
                        disabled={busy}
                        onChange={(e) =>
                          void mutate(`/api/meetings/${m.id}`, 'PATCH', {
                            version: m.version,
                            closerId: e.target.value,
                          })
                        }
                      >
                        {catalog.team
                          .filter((u) => u.canClose)
                          .map((u) => (
                            <option key={u.id} value={u.id}>
                              {u.name}
                            </option>
                          ))}
                      </select>
                    </Field>
                  )}
                </>
              )}
            </article>
          ))}
          {papel !== 'CLOSER' && lead.tier === 'DESCOBRINDO' && (
            // Só vai para a reunião quando a renda é descoberta (Igor, 10/11/2026).
            <p className="rounded-xl border border-dashed border-ink3/50 p-3 text-sm text-ink2">
              Lead em Descobrindo renda: informe a faixa de renda em “Editar dados do lead” para
              agendar a reunião.
            </p>
          )}
          {papel !== 'CLOSER' && lead.tier !== 'DESCOBRINDO' && (
            <form
              className="flex flex-col gap-3"
              onSubmit={(e) => {
                e.preventDefault();
                const f = new FormData(e.currentTarget);
                const done = canLogDone && alreadyDone;
                void mutate(done ? '/api/meetings/done' : '/api/meetings', 'POST', {
                  leadId: lead.id,
                  closerId: f.get('closerId'),
                  scheduledAt: brasiliaInput(String(f.get('scheduledAt') ?? '')),
                  origin: f.get('origin'),
                });
              }}
            >
              <Field label="Closer da reunião">
                <select
                  name="closerId"
                  className={control}
                  required
                  defaultValue={lead.closer?.id ?? ''}
                >
                  <option value="" disabled>
                    Escolha
                  </option>
                  {catalog.team
                    .filter((u) => u.canClose)
                    .map((u) => (
                      <option key={u.id} value={u.id}>
                        {u.name}
                      </option>
                    ))}
                </select>
              </Field>
              {canLogDone && (
                <label className="toque flex items-center gap-2 text-sm font-semibold text-ink2">
                  <input
                    type="checkbox"
                    checked={alreadyDone}
                    onChange={(e) => setAlreadyDone(e.target.checked)}
                  />
                  A reunião já aconteceu
                </label>
              )}
              <Field
                label={
                  canLogDone && alreadyDone
                    ? 'Quando aconteceu (Brasília)'
                    : 'Horário da reunião (Brasília)'
                }
              >
                <input
                  key={alreadyDone ? 'passado' : 'futuro'}
                  name="scheduledAt"
                  type="datetime-local"
                  className={control}
                  max={
                    canLogDone && alreadyDone
                      ? toBrasiliaInput(new Date().toISOString())
                      : undefined
                  }
                  required
                />
              </Field>
              <Field label="Origem do agendamento">
                {/* NPAC-105: já vem com a origem do Agendado para onde o lead vai (como o Pipeline). */}
                <select
                  key={lead.stageKey}
                  name="origin"
                  className={control}
                  defaultValue={
                    lead.stageKey === 'SONDAGEM' || lead.stageKey === 'AGENDADO_DIRETO'
                      ? 'DIRETO'
                      : 'FOLLOW'
                  }
                >
                  <option value="DIRETO">Direto</option>
                  <option value="FOLLOW">Follow-up</option>
                </select>
              </Field>
              <button disabled={busy} className={`${button} self-start`}>
                {canLogDone && alreadyDone ? 'Lançar como realizada' : 'Agendar reunião'}
              </button>
            </form>
          )}
        </section>
        {formResponses.length > 0 && (
          <section className="glass-card flex flex-col gap-4 p-5">
            <h2 className="text-lg font-bold">Respostas do formulário</h2>
            {formResponses.map((r) => (
              <article key={r.id} className="flex flex-col gap-3 border-b border-line pb-4">
                <p className="text-xs text-ink2">Enviado em {date(r.submittedAt)}</p>
                <dl className="flex flex-col gap-3">
                  {r.answers.map((a, i) => (
                    <div key={i}>
                      <dt className="text-xs font-semibold text-ink2">{a.q}</dt>
                      <dd className="text-sm break-words whitespace-pre-wrap">{a.a}</dd>
                    </div>
                  ))}
                </dl>
              </article>
            ))}
          </section>
        )}
        <section className="glass-card p-5">
          <h2 className="mb-4 text-lg font-bold">Histórico</h2>
          <ol className="flex flex-col gap-4">
            {activity.timeline.map((t) => (
              <li key={t.id} className="border-l-2 border-line pl-3">
                <p className="text-sm">
                  {EVENT_LABEL[t.kind] ?? 'Registro atualizado'}
                  {(t.kind === 'lead.updated' || t.kind === 'lead.moved') &&
                    activityFields(t.fields) && (
                      <span className="text-ink2"> · {activityFields(t.fields)}</span>
                    )}
                </p>
                <p className="mt-1 text-xs text-ink2">
                  {person(t.actorId)} · {date(t.at)}
                </p>
              </li>
            ))}
          </ol>
        </section>
      </div>
      {deals && <FinancePanel lead={lead} deals={deals} products={products} me={me} />}
      {isLeader(me.role) && (
        <details className="glass-card p-5">
          <summary className="toque cursor-pointer text-sm text-danger">Excluir lead</summary>
          <p className="my-3 text-sm text-ink2">
            O lead será retirado das listas e o histórico ficará preservado.
          </p>
          <button
            disabled={busy}
            className={quietButton}
            onClick={async () => {
              setBusy(true);
              try {
                await clientApi(`/api/leads/${lead.id}`, 'DELETE', { version: lead.version });
                router.push('/leads');
                router.refresh();
              } catch (e) {
                setError((e as Error).message);
              } finally {
                setBusy(false);
              }
            }}
          >
            Confirmar exclusão
          </button>
        </details>
      )}
      {noShow && (
        <NoShowDialog
          meeting={noShow}
          team={catalog.team}
          onSaved={afterMove}
          onClose={() => setNoShow(null)}
        />
      )}
    </div>
  );
}
