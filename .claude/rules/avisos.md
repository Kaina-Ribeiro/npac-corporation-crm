---
paths:
  - 'apps/api/src/push/**'
  - 'apps/api/src/telegram/**'
  - 'apps/api/src/notifications/**'
  - 'apps/api/src/mentoria/avisos.scheduler.ts'
  - 'apps/api/test/{push,reminders,sino,telegram,notifications,agenda-do-closer}*'
  - 'apps/web/components/{push-invite,meeting-reminder,inbox,inbox-card,inbox-page}.tsx'
  - 'apps/web/components/conta/{push-setup,telegram}.tsx'
  - 'apps/web/lib/{alerts,push,activity-text}.ts'
  - 'apps/web/public/sw.js'
  - 'apps/web/e2e/{alerts,avisos,sw-aviso,telegram,selo}*'
  - 'packages/shared/src/{reminders,activity}.ts'
  - 'packages/db/src/schema/{reminders,telegram}.ts'
  - 'packages/db/test/{reminders,telegram}*'
  - 'packages/shared/src/volta.ts'
  - 'apps/api/test/logger*'
  - 'apps/web/e2e/login-volta*'
---

# Avisos: lembretes, push, sino, agenda das 9h e Telegram

- Lembretes do dono do lead (`leads.sdr_id`): `H1` (60 min) e `M15` (15 min) com
  "Confirmação enviada" (`POST /meetings/:id/confirm`, `meeting_confirmations` por horário, timeline
  `meeting.confirmed`); `M1` só aviso. Etapa vigente calculada no navegador (`sh/reminders.ts`).
  Liderança vê "1 h: não confirmada" na ficha. Remarcar recomeça; cancelada/resultado não avisa. Só aparece o lembrete
  que a reunião já tinha quando foi marcada (NPAC-89, Igor "16A"): `GET /meetings` traz `scheduledSetAt` (criação ou a
  última remarcação de horário, pela timeline `meeting.rescheduled` com `scheduledAt`) e `ConfirmationSteps`
  (`lead-detail.tsx`) esconde o lembrete cujo horário já tinha passado nessa hora.
  O **closer da reunião** (`meetings.closer_id`, NPAC-48, 17/11/2026) recebe o push de `H1` (NPAC-100, Igor 02/12/2026,
  "2A"), `M15` e `M1` ("Reunião com X às HH:MM", `closerReminderPayload`), sem o pedido de confirmação; se for o próprio
  dono, um só.
  **Tocar no lembrete abre a ficha do lead** (NPAC-92, Gabriel 01/12/2026, "Sim, faz a ficha"): push e "Abrir no CRM" do
  Telegram levam a `/leads/<id>` (o `meeting_reminder_claim` devolve `lead_id` desde a 0100), e a ficha mostra ao dono do
  lead o mesmo cartão de Avisos e do Hoje (`MeetingReminder`, abaixo do WhatsApp), na janela do lembrete. Avisos e Hoje
  continuam com o cartão. e2e `alerts.spec.ts` ("lembrete na ficha do lead").
- Push dos lembretes: `ReminderScheduler` = um único timer para o próximo (`meeting_reminder_next`),
  rearmado ao subir a API e depois de criar/remarcar/cancelar/resultado/transferir. Disparo via
  `meeting_reminder_claim` (advisory lock + `meeting_reminders_sent`; 0065 devolve `sdr_id` e `closer_id`,
  nulo se desativado): uma vez por etapa, só a mais recente se a API ficou parada. Sem polling. Testes
  trocam `PUSH_SENDER` e `REMINDER_CLOCK`.
- **Agenda do dia do closer, às 9h** (NPAC-103, Igor 02/12/2026: "avisar o closer de todas as reuniões do dia, as 09h da
  manhã"): `AgendaCloser` (`api/push/agenda-closer.ts`), um timer próprio para as próximas 9h de Brasília (não usa o
  `ReminderScheduler`: marcar ou remarcar reunião não mexe nele). Um aviso por closer (push + Telegram): "Você tem N reuniões
  hoje" e, no corpo, hora e nome de cada uma (até 15, depois "e mais N"); tocar abre o Hoje. `closer_agenda_claim(agora)` (0108)
  marca o dia em `closer_agenda_sent` (uma linha por dia, também sem reunião, para a marcada depois das 9h não gerar agenda
  atrasada) e devolve as reuniões em aberto que ainda faltam hoje, dos closers ativos. API parada às 9h: manda ao voltar, até o
  meio-dia. Banco com erro: tenta de novo em 1 min. Testes: `db/test/reminders.test.ts`, `api/test/agenda-do-closer.e2e.test.ts`.
- **Troca de etapa pelo closer avisa o SDR** (NPAC-101, Igor 02/12/2026, "1A"; 0105): `lead.moved` cria aviso só para o dono do
  lead, e só quando quem mudou é closer daquele lead (`leads.closer_id` ou reunião não cancelada), liderança que fecha
  inclusive. Se a mesma ação já avisou o dono (no-show que leva para Em follow-up), não repete (`lead_timeline.at` igual =
  mesma transação). Nota editada e tarefa seguem sem aviso.
- **Push do sino** (NPAC-48, Igor 17/11/2026: "cada um recebe os avisos do seu acesso"): todo aviso que
  entra em `notifications` também vai como push às mesmas pessoas (a liderança não ganha os da equipe).
  Sem polling: gatilho `notifications_push` faz `pg_notify('npac_aviso', id)` (entregue no commit) e
  `push/sino-push.ts` (`SinoPush`) ouve com o LISTEN do postgres-js (`DB_SQL`, conexão própria, reconecta
  sozinho). `notification_push_claim` grava em `notification_pushes` (fora do `app_revision`, sem FK,
  apaga o que passou de 1 dia): um push por aviso entre instâncias; ao (re)conectar, recupera os dos
  últimos 10 min ainda não lidos. Texto = a linha do sino (`activityVerb` em `sh/activity.ts`, o mesmo do
  web): "Ana agendou João"; o nome do lead é lido como a pessoa (RLS), fora do acesso sai "um lead fora do
  seu acesso". `form.received` fica fora (o webhook já manda o push dele). Testes: `vi.waitFor` + `settled()`.
- Push: VAPID opcional no env (sem chaves = desligado). Inscrição por `push_subscribe` (o aparelho
  vai para quem logou por último); sair e desativar usuário apagam; 404/410 apaga. **Log de cada envio**
  (`WebPushSender`, NPAC-48): `push enviado: 201 web.push.apple.com`, `push recusado: <código> <host>
<reason>`, `push expirado…` (404/410) e `push sem resposta: <ETIMEDOUT…> <host>`; nunca o endpoint
  inteiro, o texto do aviso ou dados da pessoa.
- **Avisos no iPhone** (NPAC-71, Igor 24/11/2026: atraso e avisos que somem; medido em prod, o servidor envia na
  hora e uma pessoa tinha 6 inscrições, 5 de iPhone): (1) no Safari (inscrição em `*.push.apple.com`) **todo push
  mostra aviso**, também o do Chat com o Chat aberto (`avisoObrigatorio` em `public/sw.js`; push sem aviso faz o
  iPhone cancelar a inscrição); no Chrome o Chat aberto e em foco segue sem alerta. (2) **Todos os aparelhos da
  conta recebem** (NPAC-93, Gabriel 01/12/2026: "deve funcionar em todos os celulares e PCs conectados na conta"; o
  Igor tem 2 celulares; a 0098 desfez o "um iPhone por pessoa" da 0082). O acúmulo de inscrição morta de iPhone (a
  Apple nem sempre devolve 404/410) sai por tempo: `push_subscriptions.visto_em` é marcado por `push_visto` no
  `POST /api/push/subscriptions/check` (no máximo 1 vez por hora; a tela confere ao abrir Dashboard, Hoje, Chat, Fila
  e "Avisos neste aparelho") e `push_limpar_parados` (dentro de `push_visto` e `push_subscribe`) apaga o iPhone/iPad
  (`push_no_iphone`) da mesma pessoa parado há mais de 30 dias; computador e Android saem pelo 404/410 de sempre.
  Um aparelho continua de uma conta só (a última que ativou nele). (3) `PushService.notify` lê as inscrições, **fecha a transação** e envia a
  todos os aparelhos ao mesmo tempo, com `PUSH_TIMEOUT_MS` (10 s) no web-push; erro num aparelho fica só nele.
  (4) Log de acesso sem a checagem de saúde (`semLogDeAcesso`) e resposta só com o status (o Cubeship guarda
  poucas linhas: com os cabeçalhos sobravam ~25 min e as linhas de push sumiam). Testes: `db/test/reminders.test.ts`,
  `api/test/push-envio.e2e.test.ts`, `push-sender.test.ts`, `logger.test.ts`, `e2e/sw-aviso.spec.ts` (o `sw.js`
  num `self` de mentira, sem navegador).
  **Ligado = o servidor conhece o aparelho** (Gabriel, 24/11/2026: "todos começam com os avisos desligados e aparece
  o aviso de ativar"): a 0083 apagou todas as inscrições uma vez. `pushState`/`conviteState` (`lib/push.ts`,
  `ligadoAqui`) só dão o aparelho por ligado se o navegador tem a inscrição **e** `POST /api/push/subscriptions/check
{ endpoint }` responde `{ known: true }` (RLS: só as da própria pessoa). Antes bastava o navegador: inscrição apagada
  no servidor (limpeza, 404/410, aparelho que passou para outra pessoa) deixava o aparelho "ligado", sem receber e sem
  convite. "Ativar avisos" reaproveita a inscrição do navegador e registra de novo, sem pedir a permissão outra vez.
  Se a consulta falhar, não convida. e2e em `avisos-no-celular.spec.ts`.
- **Avisos pelo Telegram** (NPAC-74, Igor 24/11/2026: "igual o bot que ele fez no Telegram"; spec
  `docs/superpowers/specs/2026-11-24-avisos-telegram-design.md`): cada pessoa conecta o próprio Telegram no Meu perfil
  (seção "Avisos pelo Telegram", `components/conta/telegram.tsx`; peças comuns do perfil em `conta/perfil-ui.tsx`) e
  recebe lá **os mesmos avisos do push**, além do push (S2). "Conectar Telegram" → `POST /api/me/telegram/code` (32 bytes
  base64url, uso único, 10 min, só o SHA-256 em `telegram_codigos` por `telegram_codigo`) → abre `t.me/<bot>?start=<código>`
  → "Começar" → `POST /api/webhooks/telegram` (`@Public`, cabeçalho `X-Telegram-Bot-Api-Secret-Token` comparado em tempo
  constante; errado ou sem as variáveis, 404; só `/start` em chat privado, nada do que chega vai para log) →
  `telegram_conectar` (0085, SECURITY DEFINER, **só sem sessão**: grava `telegram_vinculos` com o chat cifrado e índice cego
  único, um Telegram por pessoa, conta desativada não conecta) → o bot responde. A tela confere `GET /api/me/telegram` a
  cada 4 s e ao voltar para a aba, até o código vencer. `telegram_vinculos`: cada um vê e apaga só o seu (RLS), ninguém
  grava direto; `push_purge_user` (desativar) apaga vínculo e código. **Envio**: `PushService.notify` chama
  `TelegramService.notify` (`api/telegram/*`) junto com o push: `<b>title</b>` + `body` e o botão "Abrir no CRM"
  (`WEB_ORIGIN` + `url`, só `https:`; abre o navegador do Telegram, sem a sessão do CRM: o `proxy.ts` manda ao login com
  `?volta=<tela>` e o login volta a ela, NPAC-92: `voltaSegura` em `sh/volta.ts` aceita só caminho do CRM, fora `/`,
  `/login` e `/api`; e2e `login-volta.spec.ts`), lido como a pessoa, fora da transação, em paralelo, 10 s de limite; 403 (bloqueou o
  bot) apaga o vínculo. Texto igual ao do push, com o nome do lead (S1, sem o sim do Gabriel; `TELEGRAM_SEM_NOME` em
  `telegram/telegram.ts` troca por "Novo aviso no CRM"). Log só `telegram enviado|recusado|sem resposta: <status> <host>`.
  Variáveis `TELEGRAM_BOT_TOKEN`, `TELEGRAM_BOT_USERNAME`, `TELEGRAM_WEBHOOK_SECRET` (juntas; sem elas `telegram: null` no
  `GET /api/me/profile`, a seção some e as rotas dão 404); `TELEGRAM_API_URL` só nos testes. O webhook é registrado
  sozinho ao subir (`setWebhook`, com `WEB_ORIGIN` `https:`). Bots: `npac_itodev_bot` (ITODEV) e `npac_oficial_bot` (prod).
  Testes: `db/test/telegram.test.ts`, `api/test/telegram.e2e.test.ts` (`MemoryTelegramSender`), `telegram-sender.test.ts`,
  `e2e/telegram.spec.ts` (a caixa falsa, `scripts/caixa-falsa.mts`, também finge a Bot API em `/bot*/<método>` e lista em
  `/telegram`).
- **Convite para ativar** (NPAC-48, pedido do Igor 16/11/2026: a equipe não sabia que dava):
  `components/push-invite.tsx` no topo do Dashboard, Hoje, Chat (dentro da coluna, para o campo não sair
  da tela) e Fila do Acompanhamento; fora do layout para não pesar no JS de `/leads`. Só aparece se dá
  para ligar e ainda não está ligado neste aparelho (`conviteState` em `lib/push.ts`): notificação
  bloqueada, sem suporte ou sem VAPID não convida; iPhone fora da Tela de Início recebe o passo a passo.
  "Agora não"/"Entendi" = cookie `npac_push_convite_2` (`Path=/`, 7 dias, por aparelho; o `_2` de 24/11/2026 fez o convite voltar para todos). O Chromium do e2e
  começa com notificação "denied": `e2e/avisos-no-celular.spec.ts` simula "default" e a chave.
