import { Module } from '@nestjs/common';
import { LoggerModule } from 'nestjs-pino';
import { AuditModule } from './audit/audit.module.js';
import { AuthModule } from './auth/auth.module.js';
import { DbModule } from './common/db/db.module.js';
import { MediaModule } from './common/media/media.module.js';
import { loggerOptions, semLogDeAcesso } from './common/logging/logger.js';
import { HealthController } from './health/health.controller.js';
import { LeadsModule } from './leads/leads.module.js';
import { MeController } from './me/me.controller.js';
import { MeetingsModule } from './meetings/meetings.module.js';
import { NotificationsModule } from './notifications/notifications.js';
import { TodayModule } from './today/today.module.js';
import { EventsModule } from './events/events.module.js';
import { FinanceModule } from './finance/finance.module.js';
import { CollabModule } from './collab/collab.module.js';
import { AdminModule } from './admin/admin.module.js';
import { MentoriaModule } from './mentoria/mentoria.module.js';
import { PushModule } from './push/push.module.js';
import { FormsModule } from './forms/forms.module.js';
import { MailModule } from './mail/mail.module.js';
import { ContaModule } from './conta/conta.module.js';
import { TelegramModule } from './telegram/telegram.module.js';

@Module({
  imports: [
    LoggerModule.forRoot({
      pinoHttp: { ...loggerOptions, autoLogging: { ignore: semLogDeAcesso } },
    }),
    DbModule,
    MediaModule,
    PushModule,
    TelegramModule,
    MailModule,
    AuditModule,
    AuthModule,
    LeadsModule,
    MeetingsModule,
    TodayModule,
    NotificationsModule,
    EventsModule,
    FinanceModule,
    CollabModule,
    AdminModule,
    MentoriaModule,
    FormsModule,
    ContaModule,
  ],
  controllers: [HealthController, MeController],
})
export class AppModule {}
