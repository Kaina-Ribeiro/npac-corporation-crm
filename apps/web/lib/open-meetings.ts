import type { MeetingDTO } from '@npac/shared';

/** "sex., 27/11, 14:00" (Brasília). */
export const meetingWhen = (at: string) =>
  new Date(at).toLocaleString('pt-BR', {
    timeZone: 'America/Sao_Paulo',
    weekday: 'short',
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });

/** Reuniões marcadas do lead (futuras, sem resultado, não canceladas), na ordem do horário. */
export const openMeetingsOf = (ms: MeetingDTO[]) =>
  ms
    .filter((m) => !m.canceledAt && !m.outcome && new Date(m.scheduledAt).getTime() > Date.now())
    .sort((a, b) => a.scheduledAt.localeCompare(b.scheduledAt));

/**
 * Ir para Sem Perfil cancela as reuniões marcadas (NPAC-85 "7A", NPAC-107 "3A"): diz quais, antes de
 * salvar. Sem nenhuma, texto vazio.
 */
export const cancelNotice = (open: Pick<MeetingDTO, 'scheduledAt'>[]) =>
  open.length === 0
    ? ''
    : `${open.length > 1 ? 'As reuniões marcadas serão canceladas' : 'A reunião marcada será cancelada'}: ${open.map((m) => meetingWhen(m.scheduledAt)).join(', ')}.`;
