---
paths:
  - 'apps/api/src/leads/**'
  - 'apps/api/src/meetings/**'
  - 'apps/api/src/today/**'
  - 'apps/api/src/admin/catalog.ts'
  - 'apps/api/test/{leads,meetings,campos,concluir,descobrindo,no-show,reuniao,agendar,today,pagamento,sdr-e-closer,importar-leads,venda}*'
  - 'apps/web/components/{lead-detail,lead-form,lead-filters,leads-browser,leads-bulk-bar,pipeline,pipeline-columns-editor,stage-fields,stage-move-dialog,stage-options-after-meeting,no-show-dialog,realizada-dialog,task-complete-button,task-complete-dialog,today,today-quick-action,payment-complete,crm-ui,csv-export,importar-leads,admin}.tsx'
  - 'apps/web/lib/{stage-fields,stage-kind,open-meetings,pipeline-columns}.ts'
  - 'apps/web/e2e/{campos,concluir,no-show,reuniao,agendar,atrasados,etapas,sem-renda,venda,sdr-e-closer,importar,selo}*'
  - 'packages/shared/src/{renda,enums,leads-importacao}.ts'
  - 'packages/shared/src/schemas/lead*.ts'
  - 'packages/db/src/schema/{leads,meetings,pipeline}.ts'
  - 'packages/db/test/{lead-tier,campos,reuniao,agendado,sdr-e-closer,closer}*'
  - 'packages/shared/test/tier-by-income*'
---

# Leads, etapas, reuniões do lead e tarefas

- **SDR e Closer na mesma pessoa** (NPAC-90, Igor 30/11/2026, "1A, 2A": o Murilo prospecta e fecha, sem virar
  Head). O cargo continua um só; no Admin o SDR marca "Atua como Closer" e o Closer "Atua como SDR" (Diretoria e
  Head do Comercial; trocar de cargo volta às caixas do cargo novo: `area_sincronizar` da 0097 e `resolverCargo`).
  Regra: **ações somadas** (`can()` em `sh/permissions.ts` soma as do SDR com `canProspect` e as do Closer com
  `canClose`) e **papel por lead** (`papelNoLead`: no lead de que é o dono com "Atua como SDR" age como SDR; nos
  dos outros SDRs, como closer; liderança à parte). Restrições do SDR (sem R$, filtro de SDR fixo, sem preço,
  Agendou Pagamento fora do Hoje) só para `soSdr` (sem "Atua como Closer"); as do closer, para `soCloser`. Para quem
  é só SDR ou só Closer nada muda. Banco (0097): `app_atua_sdr()`/`app_atua_closer()` (caixas de quem está logado)
  em `leads_insert` (só em nome próprio), `meetings_insert` (só nos leads de que é dono), `meetings_select/update`
  (as que conduz + as dos leads dele), `cancel_meeting`, `leads_guard_closer_fields` e `leads_guard_owner_columns`
  (por `OLD.sdr_id`); `deals_insert` fora da liderança só com `closer_id` = quem registra. API: `exigirSdrDoLead`
  (`common/sdr-filtro.ts`, 403 "Neste lead você é o closer…") na ação rápida, marcar venda, concluir tarefa com o
  próximo passo, `POST /meetings` e `/meetings/done`; `resolveStageFields` recebe `papel`. Hoje e Pipeline marcam
  `comoCloser` nos itens dos outros SDRs (só para quem faz as duas). Dashboard e Relatórios: a tela do closer + a
  renda extra dele e `asSdr` (reuniões realizadas e valor só das reuniões em que é o SDR). **Do próprio lead não ganha**
  (NPAC-98, Igor 02/12/2026, "1B", "1C, 2B"; muda o "2A" de 30/11 e o "A" de 01/12; vale para qualquer dono, sem data de
  corte): reunião realizada com `meetings.closer_id = meetings.sdr_id` conta como feita e vale R$ 0 (`proprioLead` dentro do
  `meetingValue` de `reports.service.ts`, a conta única do Dashboard, Relatórios, Excel e Painel); venda em que o SDR é o
  closer não dá renda extra (0103: `sdr_sale_marks.closer_id` = o closer da venda registrada ou, a registrar, o do lead,
  sem ele o da reunião; só os gatilhos gravam; igual a `sdr_id`, `bonus_cents` = 0 e fora do `sdrSaleBonus`). A marcação
  segue ativa (a venda conta) e o valor do catálogo fica em `catalog_bonus_cents`; registrada por outro closer, a renda
  volta. Com a venda a registrar, trocar o closer do lead refaz a renda (0104, gatilho `leads_sdr_sale_marks_closer`);
  registrada, vale o closer dela e o do lead não muda nada. A venda registrada direto não cria mais marcação (saiu o `recordOwnLeadSaleMark`). No
  Dashboard, quem tem venda no período, registrada ou só marcada (`saleBonus.semValor`), e nenhuma que paga (próprio lead ou boleto) lê "Nenhuma venda com valor a receber
  no período", e o balão das reuniões acrescenta ", sem valor a receber" quando há realizadas e o total é zero
  (`reports.tsx`, e2e `venda-sem-valor.spec.ts`). No CSV do período de quem faz as duas funções, "Valor por reuniões
  realizadas" é o `asSdr.meetingValueCents` da tela; as contagens são as da tela do closer. Testes:
  `db/test/closer-proprio-lead.test.ts`, `closer-da-marcacao.test.ts` e os blocos NPAC-98 de `sdr-e-closer`, `relatorio-sdr` e `painel`. Ficha: `papel` decide cada botão. A
  novidade abre `/admin?aba=usuarios` (`abaDaUrl` em `lib/admin-tabs.ts`: a aba do link vence a lembrada e vira a
  lembrada). Testes: `shared/test/permissions.test.ts`, `cargos.test.ts`,
  `db/test/sdr-e-closer.test.ts`, `api/test/sdr-e-closer.e2e.test.ts`, `e2e/sdr-e-closer.spec.ts`.
- **A reunião é do SDR da época** (NPAC-99, Igor 02/12/2026, "2B"; plano `docs/plans/npac-99-reuniao-do-sdr-da-epoca.md`):
  `meetings.sdr_id` (0107) é gravado **só pelo banco** (o valor enviado é ignorado): na criação, o dono do lead; na troca
  de dono (transferência no Admin ou num lead só; gatilho `leads_meetings_sdr`), só a futura em aberto vai para o novo; a
  que já passou, tem resultado ou foi cancelada fica com o antigo, e a antiga sem resultado remarcada para o futuro vai
  para o dono atual (gatilho `meetings_sdr`). As reuniões de antes da 0107 ficaram com o dono de então. **Quem usa**: todas
  as contas de reunião por SDR (valor, marcadas, feitas, no-show, remarcadas) do Dashboard, Relatórios, CSV, Excel, Painel
  e Equipe. "Leads novos" e a conversão por perfil do Excel seguem o dono **atual**; lembretes, agenda, Hoje e avisos
  também. Nas CTEs de `baseCtes` (`reports.service.ts`): `scope` = leads do dono atual; `todos` = os mesmos filtros sem o
  SDR, de onde saem `reunioes`/`calls` (filtro por `m.sdr_id`), `sales` e `paid` (por `d.sdr_id`: o filtro de SDR da
  liderança não perde mais a venda do lead que mudou de dono). Conta nova de reunião por SDR: `m.sdr_id`, nunca
  `l.sdr_id`. **SDR que perdeu o lead** (S1): as políticas de `leads`, `meetings` e `deals` não mudaram (ele recebe 404);
  `sdr_reunioes_sem_lead()` e `sdr_vendas_sem_lead()` (SECURITY DEFINER, sem parâmetro, só de quem está logado e atua como
  SDR, vazias para a liderança) devolvem o que a conta usa, sem nome, contato, origem, etapa nem R$ de venda; no Excel a
  linha sai "Lead fora do seu acesso". Com filtro de perfil, origem, etapa ou produto, essas reuniões ficam fora da conta
  dele (são dados do lead). Quem **recebeu** o lead e é SDR e Closer não soma na própria tela o que é do tempo do outro
  (`daPessoa`). Testes: `db/test/reuniao-do-sdr-da-epoca.test.ts`, `api/test/reuniao-do-sdr-da-epoca.e2e.test.ts` (o mês
  fechado inteiro, por cargo, antes e depois da troca).

- **Campos por etapa** (NPAC-38, 05/11/2026, "1A 2A 3A"): Agendados pedem `meeting` (criada na
  mesma transação, origem pela etapa, `rearm()` depois do commit; reunião futura aberta dispensa),
  Agendou Pagamento pede data (`next_contact_at`) + produto + valor, Sem Perfil pede `lost_reason`
  (+ texto se Outro; limpa o próximo contato). 409 `MEETING_/PAYMENT_/REASON_REQUIRED` só quando a
  etapa muda; leads antigos ficam como estão. Sair da etapa ou registrar venda apaga pagamento e
  motivo. Closer grava esses campos só junto da troca (gatilho da 0037, refeito na 0039). Regra em `api/leads/stage-fields.ts`.
  **Agendou Pagamento só depois da reunião realizada** (NPAC-59, Igor 23/11/2026, "A": cadastrou → reunião → realizada →
  Agendou Pagamento → pagou): entrar na etapa pede reunião com resultado DONE e não cancelada (409
  `MEETING_DONE_REQUIRED`, "marque antes a reunião como realizada"; futura, sem resultado ou no-show não contam), para
  todos os cargos; quem já está nela fica (3A). `StageOptionsAfterMeeting` (`components/stage-options-after-meeting.tsx`,
  fora do `crm-ui` pelo limite de JS de `/leads`) desativa a opção só para o closer na ficha sem reunião realizada.
  **Reunião que já aconteceu na entrada da etapa** (NPAC-65, Igor 23/11/2026, 15:12: "para a pessoa agendar pagamento
  ela já realizou uma reunião"): sem reunião realizada, o SDR e a liderança informam ali mesmo a reunião passada
  ("A reunião já aconteceu": "Quando aconteceu (Brasília)", "Closer da reunião", "Origem do agendamento";
  `PastMeetingFields` em `stage-fields.tsx`), ao mover (ficha, Pipeline e lista; a janelinha busca `/api/meetings` para
  saber se já há realizada) **e no cadastro direto na etapa** (desfaz o "cadastro não entra" do NPAC-59). PATCH e POST
  `/leads` levam `meetingDone` (passado, até um ano; fora da entrada em Agendou Pagamento, 400; closer 403) e a reunião
  entra realizada na mesma transação (`logDoneMeeting` em `meetings.service.ts`, o mesmo do `POST /meetings/done`).
  Quem já está na etapa sem reunião não muda sozinho (4.4B): o SDR lança a reunião pela ficha. A pergunta "Teve reunião
  ou foi venda direta?" saiu: venda direta (só à vista, cartão ou boleto, direto para Venda Fechada) espera a resposta
  do Igor sobre quem põe o valor.
  **Reunião já realizada lançada depois** (NPAC-62, Igor 23/11/2026, "1A, 2A"): na ficha, a caixa "A reunião já aconteceu"
  (só o SDR dono do lead e a liderança; closer 403, quem não vê o lead 404) manda `POST /meetings/done` (`createDone` em
  `api/meetings/meetings.service.ts`): horário passado, até um ano atrás (400 fora disso), entra DONE com `outcome_at` =
  o horário, então o valor por reunião realizada conta no dia em que ela aconteceu (2A). Lead já em Venda com venda ativa
  vinda de Agendou Pagamento, fechada depois da reunião e desde 17/11, sem marcação: a renda extra entra agora
  (`recordLoggedMeetingSaleMark` em `api/leads/sale-mark.ts`, produto da venda, data da venda). e2e `e2e/reuniao-ja-realizada.spec.ts`.
  **Pagamento parcial** (NPAC-41, "1A"): caixa "Já pagou uma entrada" → `payment_entry_cents`
  (0 < entrada < valor, CHECK + 400); a data vira a do restante. Não cria venda nem entra nos
  relatórios até o closer registrar; o registro abre em Parcial com entrada + restante na data.
  **Pagamento do SDR** (item 13, Igor 10/11/2026, "2A, 3A", 0043): o papel SDR informa só produto,
  closer (`paymentCloserId` → `leads.closer_id`, ativo e `canClose`) e "já pagou" (`payment_entry_paid`);
  valor, entrada ou data dele dão 403 e `next_contact_at` fica nulo (a ação rápida também recusa, o
  lead sai do Hoje e do sino do SDR, e a data nessa etapa não vai no DTO dele). Sair da etapa ou
  registrar a venda apaga também a data combinada. **Pagamento a completar** = etapa + produto + sem valor (`paymentToComplete`):
  selo na ficha e no Pipeline, aviso `payment.pending` ao closer. O closer do lead (ou a liderança)
  completa na ficha (`payment-complete.tsx`), sem trocar a etapa, só enquanto não há valor; depois
  disso o SDR não mexe mais. `closer_has_lead` vale também para `leads.closer_id` nessa etapa e, com
  venda ativa dele, depois dela. Closer sem reunião que tira o lead da etapa o perde: a timeline
  grava antes do UPDATE (`lead-mutations.service.ts`).
  **Reunião que já começou** (NPAC-84, Igor 30/11/2026, "1B, 2A, 3A, 4C"): só o **cadastro** em Agendado
  (`leadCreateSchema`, `readStageFields(..., { pastMeeting: true })` em `lead-form.tsx`) e o "Agendou reunião" do
  Concluir tarefa aceitam horário passado, de qualquer dia, sem limite; a reunião entra agendada, sem resultado
  (lembretes só olham reunião futura, então nada dispara). Mover para Agendado (`stageMeetingSchema`) e o POST
  `/meetings` ("Agendar reunião" da ficha) seguem só futuro.
- **Agendar reunião pela ficha leva para o Agendado** (NPAC-105, Igor 02/12/2026: "criei o lead, ele ficou em criando
  relacionamento e quando agendei a reunião ele continuou"): o `POST /meetings` ("Agendar reunião" da ficha), depois de
  criar a reunião, move o lead na mesma transação (`moveToAgendado` em `api/leads/next-step.ts`, timeline `lead.moved`):
  Criando Relacionamento → Agendado Direto; Em follow-up e a etapa do "Ligar para a pessoa" → Agendado do Follow; nas
  outras etapas o lead fica. É a regra do "Agendou reunião" do Concluir tarefa (`agendadoDe`, um lugar só). Reunião
  recusada (closer inválido, mesmo minuto) não muda a etapa. Na ficha, "Origem do agendamento" já vem "Direto" em Criando
  Relacionamento e Agendado Direto e "Follow-up" nas demais (antes sempre "Direto"); a pessoa ainda pode trocar. A 0112
  levou para o Agendado quem já tinha reunião marcada (futura, sem resultado) e ficou nessas etapas; "A reunião já
  aconteceu" (`POST /meetings/done`) não move. Testes: `api/test/agendar-pela-ficha.e2e.test.ts`,
  `db/test/agendado-pela-ficha.test.ts`, `e2e/agendar-pela-ficha.spec.ts`.
- **O lead e as tarefas acompanham a reunião e a troca de SDR** (NPAC-107, Igor 03/12/2026, "1A, 2A, 3A, 4A"; 0113; regras em
  `api/leads/next-step.ts`):
  **1A, cancelar a única reunião** (`POST /meetings/:id/cancel`): lead em Agendado Direto ou do Follow sem outra reunião
  pendente (não cancelada e sem resultado, de qualquer closer e horário) volta para Em follow-up na mesma transação
  (`leaveAgendado`, `lead.moved`), com a data de contato que tinha; nas outras etapas fica. Roda **antes** do
  `cancelMeeting` (cancelar pode tirar o lead do closer) e pergunta ao banco por `lead_outra_reuniao_pendente(lead, reuniao)`
  (SECURITY DEFINER, só sim/não: o closer não vê as reuniões dos outros).
  **2A, "Remarcado" pede a nova data**: `POST /meetings/:id/outcome` com `RESCHEDULED` exige do SDR do lead e da liderança
  `next: 'MEETING'` + `at` + `closerId` (400 "Escolha a nova data da reunião."; outro `next`, 400) e segue pelo "Remarcar
  reunião" do No-show (reunião nova de origem Follow, Agendado do Follow; `FICA_NA_ETAPA` fica); com outra reunião já
  marcada, aceita sem data. **O closer põe só a data** e a nova fica com ele (NPAC-108, `.claude/rules/reunioes.md`).
  **3A, Sem Perfil cancela a reunião marcada**: no PATCH do lead (ficha, Pipeline, lista, massa, "Editar dados do lead"), a
  troca para Sem Perfil chama `cancelOpenMeetings` (só as futuras sem resultado; a que já passou fica) e rearma os
  lembretes; o closer só cancela as dele. O aviso antes de salvar vem de `lib/open-meetings.ts` (`cancelNotice`, também no
  No-show e no Concluir tarefa) pela prop `canceling` do `StageFields`; na massa, a frase é genérica. Closer que fica sem
  reunião com o lead (1A ou 3A) vai ao Pipeline, não a um 404 (`afterCanceling` na ficha).
  **4A, tarefas seguem o SDR**: trocar o SDR (PATCH ou `admin/users/:id/transfer-leads`) passa as tarefas **abertas do SDR
  antigo** para o novo (`moveOpenTasks`, `version` + 1); feitas, da liderança e do closer ficam.
  Testes: `api/test/reuniao-acompanha-lead.e2e.test.ts`,
  `db/test/reuniao-acompanha-lead.test.ts`, `e2e/reuniao-acompanha-lead.spec.ts`.
- Ficha: botões WhatsApp (`wa.me`, conversa) e Instagram (perfil, `instagram.com/<usuario>/`, NPAC-41 "3B").

- Resultado de reunião só depois do horário (400 "A reunião ainda não aconteceu"). Resultados:
  `DONE`, `NO_SHOW`, `RESCHEDULED`. Valor por reunião realizada = `MEETING_VALUE_CENTS`
  (P0 900, P1 700, P2 500, DESCOBRINDO 0), pelo perfil **atual** do lead; no-show e remarcada não somam.
  **Uma reunião por lead e minuto** (NPAC-82, Igor 27/11/2026: duas iguais realizadas "somou 2x os ganhos"):
  `scheduleMeeting` (POST /meetings, troca de etapa, cadastro, "A reunião já aconteceu", Concluir tarefa) e o
  remarcar recusam outra reunião não cancelada do mesmo lead no mesmo minuto (409 `MEETING_EXISTS`, "O lead já tem
  reunião nesse horário."); o banco também (índice único `meetings_lead_minuto_uniq`, 0094, que cancelou as
  repetidas de antes: fica a da renda extra, senão a realizada, senão a com resultado, senão a mais antiga). A
  correção da liderança mantém o `outcome_at` do primeiro resultado (o ganho não muda de dia) e o mesmo resultado de
  novo dá 409 "A reunião já está com esse resultado"; a ficha não oferece o botão do resultado atual.
  **Só a primeira realizada do lead, no dia da reunião** (NPAC-83, Igor 27 e 30/11/2026: "se o lead faz reunião dnv
  não conta mais ganhos extras. Conta apenas na primeira vez", "1B, 2B"): no relatório (`calls` em `reports.service.ts`
  e na cópia `test/reports-legacy.ts`), só a primeira realizada não cancelada do lead (`primeira`, pelo horário,
  qualquer closer, também com filtro de closer) fica DONE, datada pelo `scheduled_at`; as seguintes saem sem resultado.
  Valor, número de realizadas, conversão (vendas ÷ realizadas), comparecimento, Por SDR, Por closer, gráfico e CSV
  contam uma vez por lead, também no passado (calculado na leitura, nenhum dado gravado muda). Corrigir a primeira
  para no-show faz a seguinte contar. "A reunião já aconteceu" (`logDoneMeeting`: ficha e Agendou Pagamento) recusa
  quando o lead tem reunião passada sem resultado: 409 `MEETING_PENDING`, "Esse lead já tem uma reunião de DD/MM às
  HH:MM sem resultado. Marque ela como realizada."
- **Perfil = faixa de renda** (Igor, 05/11/2026, "1B, 2B"): 5–8 mil P2, 8–15 mil P1, 15 mil+ P0
  (`TIER_BY_INCOME_BAND` em `sh/enums.ts` + gatilho `leads_tier_from_income`, 0036, que reescreve
  `tier` em todo INSERT e UPDATE de faixa/perfil). Sem troca à mão: cadastro ignora `tier`, PATCH
  recusa; lista e ação em massa só mostram. A 0036 recalculou os leads antigos. Faixa nova = as duas tabelas.
  **Descobrindo renda** (Igor, 10/11/2026, "1C"): faixa e perfil `DESCOBRINDO` (0040, último nas
  listas); telas mostram o perfil por `TIER_LABELS`, nunca a chave crua. Reunião vale R$ 0 (Igor: "só vai
  para a reunião quando descobrimos a renda"); trocar a faixa recalcula; relatórios contam `descobrindo` ao lado de p0–p2.
  Sem a renda, o lead fica em **Criando Relacionamento, Em follow-up ou Sem Perfil**, no cadastro e ao mover
  (NPAC-86, Gabriel 30/11/2026: "se o lead não responder podemos marcar um novo follow"; Igor "8A";
  `INCOME_UNKNOWN_STAGES`/`stageAllowedForBand` em `sh/renda.ts`, `@npac/shared/renda`, fora do `enums.ts` que entra
  inteiro no JS de `/leads`; o `StageOptions` do `crm-ui.tsx` repete a lista, travada por
  `shared/test/tier-by-income.test.ts`). Outra etapa (cadastro, PATCH de etapa ou faixa), reunião e venda dão 409
  `INCOME_REQUIRED` (`assertIncomeStage`/`assertIncomeKnown` em `api/leads/stage-fields.ts`); o gatilho
  `leads_descobrindo_so_sondagem` (0096; antes 0095 e 0041) aceita as três etapas e a da liderança marcada "Aceita lead
  sem renda" (NPAC-87; `assertIncomeStage(tx, …)` consulta a etapa), `meetings_renda_descoberta` (0041) segue;
  telas travam via `StageOptions incomeUnknown`. Escolher "Descobrindo renda" no formulário só volta a etapa para
  Criando Relacionamento se a etapa escolhida não aceita o lead sem renda.
- **Etapas**: `pipeline_stages.key` é texto; `system` é coluna gerada (`key` ∈ `STAGE_KEYS`). A
  liderança cria (`C_` + 8 hex), renomeia, reordena e exclui; não exclui de sistema, com lead ativo
  ou referenciada por venda (`deals.previous_stage_id`, imutável). Validação: `stageKeySchema`.
  A etapa **No-show não existe mais** (NPAC-91, 0099): `NO_SHOW` segue em `STAGE_KEYS` só porque monta a coluna
  gerada `system`; nenhuma linha usa a chave (PATCH para ela: 400 "Etapa inexistente"; importação do legado manda o
  "no show" para Em follow-up).
- **No-show é resultado, não etapa** (NPAC-91, Igor 01/12/2026: "1A, 2A, 3A" e "1A, 2A (fica em agendado direto ou
  agendado do follow com aviso de reunião realizada), 3B"): `POST /meetings/:id/outcome` com `NO_SHOW` leva o próximo
  passo na mesma transação (`next`: `FOLLOW_UP` + `at` → Em follow-up com a data; `MEETING` + `at` + `closerId` →
  reunião nova de origem Follow e Agendado do Follow; `LOST` → Sem Perfil sem motivo e reuniões futuras canceladas,
  como o NPAC-85). SDR do lead e liderança escolhem (sem `next`, 400 "Escolha o próximo passo."), também na correção da
  liderança (3A); o closer não escolhe (403) e o lead vai sozinho para Em follow-up (fica em Em follow-up, Agendou
  Pagamento, Venda e Sem Perfil, ou com outra reunião marcada), sem mexer na data. Timeline `meeting.no_show` (aviso "marcou no-show na
  reunião de" ao SDR e ao closer, menos quem marcou; `notify_from_timeline` da 0099). De Agendou Pagamento e Venda o
  follow-up só muda a data (`FICA_NA_ETAPA`). Regras em `api/leads/next-step.ts` (comum ao Concluir tarefa). Telas:
  janelinha `components/no-show-dialog.tsx` ("Próximo passo", Novo follow-up já escolhido) na ficha → Reuniões e no
  Hoje (`comoCloser` nas reuniões do `TodayDTO` diz quem marca direto). **Realizada** não muda a etapa: abre o "Mover
  para" (na ficha, foco e contorno dourado no select e o aviso "Reunião realizada… Para onde vai o lead agora?" com
  "Agora não"; sem `showPicker`, que engoliria o clique; no Hoje, a janelinha
  "Reunião realizada" (`components/realizada-dialog.tsx`) com "Mover para", que abre `/leads/<id>?mover=1`, e "Agora
  não", que segue na fila do Hoje). Marcas no lead (`LeadDTO`/`PipelineLead`): `ultimoNoShow` (último no-show, para sempre, "3B";
  card "No-show DD/MM" cinza) e `reuniaoRealizada` (no Agendado, a última reunião se foi realizada; card dourado
  "Reunião realizada DD/MM" e o aviso da ficha). A 0099 levou para Em follow-up quem estava na etapa No-show e quem
  ficou num Agendado com a última reunião em no-show, e apontou para Em follow-up as vendas que voltariam para ela no
  estorno. Testes: `api/test/no-show-proximo-passo.e2e.test.ts`, `e2e/no-show.spec.ts`.
- **Origem do lead** (lista do cliente, 05/11/2026): `LEAD_SOURCE_OPTIONS` + rótulos
  `LEAD_SOURCE_LABELS` em `sh/enums.ts`; cadastro exige uma delas. "Outro" pede texto em
  `source_other` (≤ 80, CHECK só com `OUTRO`; timeline grava como campo `source`; LGPD apaga).
  Instagram/WhatsApp são antigas: ficam nos leads existentes ("(antigo)"), filtros mostram, cadastro
  e troca recusam. Origem nova = valor no enum `lead_source` (migration) + rótulo.
- Hoje: Atrasados (Igor, 10/11/2026, "1A") = lista única por horário com contatos (próximo contato <
  **agora**), reuniões passadas sem resultado (qualquer data e etapa, `overdueMeetings`) e tarefas
  vencidas (`overdueTasks`, que saem do painel Tarefas); reunião de hoje vencida segue também na
  agenda; cobranças têm bloco próprio. `moveDue` passa o que vence no navegador (sem polling, que
  gravaria auditoria). Ação rápida `POST /leads/:id/quick-action` (Chamado/Remarcado/Próxima ação).
- **Concluir tarefa pede o próximo passo** (NPAC-67, Igor 23/11/2026, "2.1B, 2.2A, 2.3A, 2.4B"; desenho A do
  Gabriel, capturas em `docs/prototipos/npac-67/`): o círculo do Hoje (Atrasados e Tarefas) e o "Concluir" das
  Tarefas da ficha abrem a janelinha "Concluir tarefa" (`components/task-complete-dialog.tsx`, por `next/dynamic`):
  "O que aconteceu" (obrigatório, vira nota da ficha) e "Próximo passo": **Agendou reunião** (data e hora + closer),
  **Novo follow-up** (nova data de contato) ou **Ligar para a pessoa** (data e hora da ligação; os dois últimos viram
  o próximo contato do lead). `POST /leads/:leadId/tasks/:id/complete` `{ version, note, next, at, closerId? }`
  (`api/leads/task-complete.service.ts`, `@Can('lead:update')`): conclui a tarefa, grava a nota e aplica o passo
  numa transação, com `task.updated`/`note.created`/`lead.contact_rescheduled` ou `lead.moved` + `meeting.scheduled`
  na timeline; versão da tarefa (409 `VERSION_CONFLICT`; já concluída, 409 `TASK_DONE`); data no passado 400; SDR em
  Agendou Pagamento não muda o contato (403, como a ação rápida). "Agendou reunião" usa `scheduleMeeting` e
  `rearm()` depois do commit e leva o lead para Agendado como o Pipeline: Criando Relacionamento → Agendado direto,
  Em follow-up → Agendado follow-up; nas outras etapas o lead fica e a reunião entra como follow-up.
  **Novo follow-up** leva o lead para Em follow-up (NPAC-86, Igor 30/11/2026, "9A"; `stagePatch` em
  `task-complete.service.ts`, com as regras do "Mover para": dados de fora da etapa apagados, motivo do Sem Perfil
  inclusive); quem está em Em follow-up, Agendou Pagamento ou Venda fica e só muda a data (`FICA_NA_ETAPA`, NPAC-87).
  **Lead perdido** (NPAC-85, Igor 30/11/2026, "5A, 6B, 7A"): `next: 'LOST'` (sem `at`, `closerId` nem `meetingId`, 400)
  leva o lead para Sem Perfil **sem motivo** (`reasonOptional` no `resolveStageFields`, só nesse caminho; o "Mover para"
  continua pedindo) e cancela as reuniões futuras sem resultado (`cancelOpenMeetings`, `cancel_meeting` +
  `meeting.canceled`, `rearm()` depois do commit); a que já passou sem resultado fica. Em Venda Fechada recusa (409
  `SALE_STAGE`, "use “Mover para” na ficha"); já em Sem Perfil só conclui. A janelinha mostra as 4 opções em 2 por
  linha e avisa qual reunião será cancelada.
  **Ligar para a pessoa → etapa da liderança** (NPAC-87, Igor 30/11/2026, "11C, 12A, 13A, 14B"; a "Ligações" que a Head
  criou em prod): `pipeline_stages.call_target` (uma só, índice único parcial) e `unknown_income` ("Aceita lead sem
  renda"), só em etapa da liderança (CHECK `pipeline_stages_opcoes_lideranca`), marcadas em Admin → Etapas (caixas no
  card de cada etapa da liderança; `PATCH admin/stages/:id { label?, callTarget?, unknownIncome? }`, sistema 400, marcar
  outra tira da anterior, desmarcar "sem renda" com lead sem renda nela 409). A 0096 marcou as duas na etapa da liderança
  chamada "Ligações" (se houver uma só). "Ligar para a pessoa" move para a etapa marcada; sem etapa marcada, só muda a
  data. "Novo follow-up" e "Ligar para a pessoa" não movem de Agendou Pagamento, Venda nem lead com reunião marcada
  (`FICA_NA_ETAPA` + `hasOpenMeeting`; Igor: "a ligação é antes de agendar"). De Ligações, "Agendou reunião" vai para
  Agendado do Follow (reunião com origem FOLLOW, que só conta no relatório de agendamentos).
  O closer e a tarefa pessoal concluem direto, como antes. **Reunião já marcada** (NPAC-81, Igor 27/11/2026: duplicava):
  com "Agendou reunião", a janelinha busca `/api/meetings?leadId=` e, havendo reunião em aberto (sem resultado, não
  cancelada, futura), mostra "Reunião já marcada" (dia, hora e closer) já escolhida, mais "Marcar outra reunião" (os
  campos de antes). Usando a que existe vai `meetingId` no lugar de `at`/`closerId` (os dois juntos, 400): nada é criado,
  a etapa muda como acima, sem `rearm()`; reunião que não é do lead ou não está mais em aberto, 409 `MEETING_GONE`.
  Reunião nova no mesmo minuto de uma em aberto do lead, 409 `MEETING_EXISTS`. Testes: `api/test/concluir-tarefa.e2e.test.ts`,
  `e2e/concluir-tarefa.spec.ts`.

- **Planilha de Leads** (NPAC-80, Igor 26/11/2026, "1B, 2B"): "Exportar" em Leads para a liderança e o SDR
  (ação `lead:export`; o closer não exporta; `export:csv` segue só da liderança, para `/reports/csv`). O SDR recebe só os
  leads dele (RLS + `sdrDoFiltro`), com telefone e e-mail, sem as colunas de R$ (valor do pagamento, entrada, valor da
  venda). Opções: período de criação, filtros atuais, todos e "Só os marcados (N)" (aparece com lead marcado; corpo
  `{ ids }`, até 1000). Colunas = tudo da ficha: contato, faixa, perfil, origem, etapa, SDR, closer, próximo contato,
  resumo, pagamento, produto vendido, venda, motivo de perda, última reunião (data, resultado, closer), criado e
  atualizado (`exportRows` em `leads.repository.ts`; reunião e venda por subconsulta, uma linha por lead).
