import {
  Inject,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnModuleDestroy,
} from '@nestjs/common';
import type { Db } from '@npac/db';
import { spDayRange } from '@npac/shared';
import { sql } from 'drizzle-orm';
import { DB } from '../common/db/db.module.js';
import { PushService, type PushPayload } from './push.service.js';
import { type Clock, hourMinute, REMINDER_CLOCK } from './reminders.js';

const HORA = 3600_000;
/** Banco fora do ar na hora do aviso: tenta de novo em 1 minuto. */
const RETRY_DELAY = 60_000;
/** Linhas no aviso; o dia inteiro está na tela Hoje, que ele abre. */
const MAX_LINHAS = 15;

type Reuniao = { scheduledAt: Date; leadName: string };

const nove = (at: Date) => spDayRange(at).start.getTime() + 9 * HORA;

/** As próximas 9h de Brasília depois de `now`. */
export function proximasNove(now: number): number {
  const hoje = nove(new Date(now));
  return hoje > now ? hoje : nove(spDayRange(new Date(now)).end);
}

/** Texto do aviso: só horário e nome do lead, como nos lembretes de reunião. */
export function agendaPayload(reunioes: readonly Reuniao[]): PushPayload {
  const n = reunioes.length;
  const linhas = reunioes
    .slice(0, MAX_LINHAS)
    .map((r) => `${hourMinute.format(r.scheduledAt)} ${r.leadName}`);
  if (n > MAX_LINHAS) linhas.push(`e mais ${n - MAX_LINHAS}`);
  const dia = reunioes[0]!.scheduledAt.toLocaleDateString('sv-SE', {
    timeZone: 'America/Sao_Paulo',
  });
  return {
    title: `Você tem ${n} ${n === 1 ? 'reunião' : 'reuniões'} hoje`,
    body: linhas.join('\n'),
    url: '/hoje',
    tag: `agenda-${dia}`,
  };
}

/**
 * Agenda do dia do closer (NPAC-103, Igor 02/12/2026): às 9h de Brasília, um aviso só com todas as
 * reuniões dele no dia. Fica fora do `ReminderScheduler` de propósito: não depende de marcar ou
 * remarcar reunião, acorda uma vez por dia. `closer_agenda_claim` garante um aviso por dia entre
 * instâncias e reinícios; a reunião marcada depois das 9h só tem os lembretes dela.
 */
@Injectable()
export class AgendaCloser implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly log = new Logger('AgendaCloser');
  private timer: unknown = null;
  /** Próximo disparo armado (ms), para testes e diagnóstico. */
  armedAt: number | null = null;
  private chain: Promise<void> = Promise.resolve();
  private stopped = false;

  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly push: PushService,
    @Inject(REMINDER_CLOCK) private readonly clock: Clock,
  ) {}

  onApplicationBootstrap() {
    // API parada às 9h: manda ao voltar (até o meio-dia) e arma o próximo dia.
    void this.fire();
  }

  onModuleDestroy() {
    this.stopped = true;
    this.disarm();
  }

  /** Manda a agenda do dia, se for a hora e ainda não foi, e arma o próximo disparo. Não lança. */
  fire(): Promise<void> {
    this.chain = this.chain.then(async () => {
      if (this.stopped) return;
      let ok = true;
      try {
        await this.claimAndSend();
      } catch (e) {
        ok = false;
        this.log.warn(`falha na agenda do dia: ${(e as Error).message}`);
      }
      this.arm(ok);
    });
    return this.chain;
  }

  /** Espera o que estiver em andamento (testes). */
  settled(): Promise<void> {
    return this.chain;
  }

  private disarm() {
    if (this.timer !== null) this.clock.clearTimeout(this.timer);
    this.timer = null;
    this.armedAt = null;
  }

  private arm(ok: boolean) {
    this.disarm();
    if (this.stopped) return;
    const now = this.clock.now();
    this.armedAt = ok ? proximasNove(now) : now + RETRY_DELAY;
    this.timer = this.clock.setTimeout(() => {
      this.timer = null;
      void this.fire();
    }, this.armedAt - now);
  }

  private async claimAndSend() {
    const now = new Date(this.clock.now()).toISOString();
    const rows = await this.db.execute<{
      closer_id: string;
      scheduled_at: Date | string;
      lead_name: string;
    }>(sql`select * from closer_agenda_claim(${now}::timestamptz)`);
    const porCloser = new Map<string, Reuniao[]>();
    for (const r of rows) {
      const lista = porCloser.get(r.closer_id) ?? [];
      lista.push({ scheduledAt: new Date(r.scheduled_at), leadName: r.lead_name });
      porCloser.set(r.closer_id, lista);
    }
    await Promise.all(
      [...porCloser].map(([closer, lista]) => this.push.notify([closer], agendaPayload(lista))),
    );
  }
}
