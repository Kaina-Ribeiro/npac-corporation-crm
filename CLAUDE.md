# NPAC CRM — guia para o Claude

CRM comercial da NPAC (SDRs, closers, liderança). Leia antes de explorar e abra só o que o mapa
indicar. Ao mudar arquitetura, regra ou comando, atualize aqui; detalhe novo de uma área vai para
`.claude/rules/<área>.md` (versionado, com `paths:`: só carrega quando a sessão abre um arquivo da área).

## Como trabalhar

- **Pergunta não é pedido** ("o que acha?", "dá pra…?", "faz sentido…?"): opinar, dar opções e
  recomendação, esperar o "faz". Sem editar nem rodar nada.
- Português, respostas curtas, execução direta quando o pedido é explícito. Commits frequentes; push só se pedirem.
- Branch, PR, tag e release seguem `RELEASING.md` (release-kit): branch `tipo/NPAC-N-nome` a partir da
  `release/vX.Y` aberta, PR `tipo(NPAC-N): resumo` em minúsculas, squash. Tags só pela automação.
  Kit v1.2.0 (17/11/2026): deploy manual (prod, rollback) é Actions → **Deploy** da `release/vX.Y`, não
  mais o menu do Release; o adaptador do Cubeship lê `DEPLOY_URL` + segredo `DEPLOY_TOKEN`
  (`docs/deploy-cubeship.md`, seção 4). Só `release/*` e `hotfix/*` entram na `main`.
- Sem subagentes sem pedido. Plano novo grande: apresentar antes de implementar.
- Régua: CRMs robustos (Linear, Attio).
- Bug: teste que falha (RED) → correção → teste focado → suíte ao fechar.
- Segredos (senhas, chaves, `.env`): pode gerar e definir pelas ferramentas (Cubeship, shell) quando o
  pedido envolver infra; não os repita em mensagens sem necessidade. Dados reais de clientes nunca
  em ferramentas, logs ou mensagens.

## Mapa

pnpm 12 + Turborepo, Node ≥22, Postgres 16 no Docker. Prefixos: `api/` = `apps/api/src`,
`web/` = `apps/web`, `db/` = `packages/db`, `sh/` = `packages/shared/src`.

- **Shared:** papéis/`isLeader`/enums `sh/enums.ts` · cargos e resolvedor `sh/cargos.ts` · frases do registro de acessos e "entrou há X" `sh/acessos.ts` (`@npac/shared/acessos`, sem zod) · `can` `sh/permissions.ts` · Zod de lead
  `sh/schemas/lead.ts`, `lead-update.ts` · usuário/pedido de acesso `sh/schemas/account.ts` ·
  DTOs `sh/dto.ts`, `finance.ts`, `today.ts` · dinheiro/datas BR `sh/money.ts`, `dates.ts`
  · filtros lembrados `sh/screen-prefs.ts` (`@npac/shared/screen-prefs`)
  · versão e novidades `sh/novidades.ts` (`@npac/shared/novidades`, NPAC-77)
- **Banco:** schema `db/src/schema/*.ts` · migrations `db/drizzle/00NN_*.sql` + `meta/` ·
  `withUser`, `leadContactTaken` `db/src/with-user.ts` · seed `db/src/seed*.ts`
- **Auth:** Better Auth (username, TOTP, auditoria, rate limit) `api/auth/auth.ts` · sessão e
  troca obrigatória `api/auth/session.guard.ts` · `@Can`/`@Public`/`@AllowIncomplete`
  `api/auth/*.decorator.ts` · pedido de acesso público `api/auth/request-access.ts` · esqueci a senha
  `api/auth/password-reset.ts` + e-mail `api/mail/*` · Meu perfil (foto, nome, e-mail com código) `api/conta/*` ·
  env Zod `api/config/env.ts`
- **Leads:** rotas/leitura/escrita `api/leads/leads.controller.ts`, `leads.service.ts`,
  `lead-mutations.service.ts` · filtros/SQL `leads.repository.ts` · timeline+audit
  `activity.ts` (`recordActivity`) · notas/tarefas `lead-activity.*` · **importar em lote** (NPAC-94, Igor 01/12/2026
  "1C, 2A, 3A, 4A, 5A, 6B", plano `docs/plans/npac-94-importar-leads.md`): tela `/leads/importar`
  (`components/importar-leads.tsx`, 3 passos; botão "Importar" ao lado de "Novo lead") para a liderança (escolhe o SDR da
  lista) e quem atua como SDR (para si); leitura `sh/leads-importacao.ts` (`@npac/shared/leads-importacao`, sem zod;
  CSV com vírgula, ponto e vírgula ou tab pelo `sh/csv-ler.ts`; títulos reconhecidos; sem títulos A = Nome e B = Telefone;
  renda por `lerRenda`: vazia = Descobrindo, abaixo de R$ 5 mil é erro; até 2.000 linhas); API `api/leads/lead-import.*`:
  `POST /leads/import/preview` (novo, já no CRM sem dizer de quem, erro), `POST /leads/import` (`{ texto, sdrId?, source,
sourceOther? }`; refaz a leitura na transação com os locks do cadastro, pula quem já existe, grava em Criando
  Relacionamento com o próximo contato às 23:59 de hoje para cair no Hoje, auditoria `lead.import` só com contagens),
  `POST /leads/import/planilha` (.xlsx em base64 → texto, `lead-import-planilha.ts`) e `GET /leads/import/modelo`
  ("Baixar planilha de exemplo": aba "Leads" para preencher, com a renda em lista, e aba "Exemplo" com três pessoas
  inventadas; a importação só lê a 1ª aba); corpo até 6 MB (`app.setup.ts`). O histórico grava `lead.imported` (0101), que **não
  gera aviso** (o `notify_from_timeline` só avisa os tipos da lista dele): importar 500 leads não vira 500 pushes
- **Resto da API:** reuniões `api/meetings/*` (`cancel.ts` = SQL restrito) · vendas/parcelas/estorno
  `api/finance/finance.service.ts` · relatórios/dashboard/CSV/feed `api/finance/reports.service.ts` ·
  painel comercial `api/finance/painel.ts` (NPAC-97) ·
  Hoje `api/today/*` · avisos/filtros salvos `api/notifications/notifications.ts`, `views.ts` ·
  chat/handoff/equipe/playbook `api/collab/*` · admin `api/admin/users.ts`, `catalog.ts`, `lgpd.ts`,
  `access-requests.ts` · SSE `api/events/events.controller.ts` + contador `revision.service.ts` · import Firebase `api/import/*` ·
  push (Web Push) e despertador dos lembretes `api/push/*` ·
  mock do protótipo `api/dev/mock-prototype.ts`
- **Web:** layout/sidebar/bottom nav `web/app/(app)/layout.tsx`, `web/components/shell/*` (menu da
  sidebar e do Ctrl+K, grupos e sub-itens do Acompanhamento: `shell/nav-menu.tsx`, só servidor, para
  não pesar no JS; `nav-items.tsx` também fica no servidor, a barra inferior é componente de servidor) · na sidebar só o
  miolo rola (`.side-scroll`: navegação + filtros salvos); topo e rodapé com o Sair ficam fixos, e a carga direta rola até o
  item ativo (`sidebar-shell.tsx`) · **tablet em pé (768 a 1023 px, NPAC-73, 4A):** a sidebar sai recolhida em trilho sem
  mexer no cookie da escolha do computador (antes do JS pelo CSS `.shell[data-side='expanded']` na media do tablet em
  `globals.css`; depois o `SidebarShell` põe `collapsed`); o botão abre (`data-side="open"`) e escolher uma tela recolhe.
  Acima de 1024 px nada muda. O JS de `/leads` ficou no teto (149,99 KB): código novo na casca pesa contra o limite · Sair no celular (17/11/2026): o mesmo cartão `shell/conta-card.tsx` (foto, nome, cargo,
  Meu perfil, Sair) no topo do `/mais` e do `/acompanhamento/mais`; nada de outro Sair nessas telas (e2e `e2e/sair.spec.ts`) · classes de botão `lib/button.ts` · dropdown (todos os `<select>`) com o visual do CRM só por CSS
  (`appearance: base-select` + `::picker(select)` no fim de `globals.css`; Safari fica com o do
  sistema; Lightning CSS não aceita pseudo-classe depois de `::picker`, use `select:open::picker(select)`) · vidro: **desfoque só em quem flutua com conteúdo passando por trás** (`.glass`: barras do celular; menus, janelinhas, controles do Chat; card na mão no Dashboard); card de conteúdo (`.glass-card`, `.ac .card`) e barra lateral são translúcidos sem desfoque (NPAC-106, item Rolagem leve); `-webkit-backdrop-filter` sempre **antes** de `backdrop-filter`, também nos `none`; na ordem contrária o Lightning CSS do build descarta a linha sem prefixo e o Chrome/Android ficam sem desfoque (NPAC-69, e2e `e2e/vidro.spec.ts` lê o valor calculado no build); o vidro também cria contexto de empilhamento (no card, por `isolation: isolate`) e, onde há desfoque, é a referência de `position: fixed` dos filhos: menu aberto dentro dele (`details[open]`, `aria-expanded`) sobe o card com `z-index: 5` (`globals.css`, `modulo.css`), e popup novo dentro de vidro usa `<dialog>`/popover ou essa regra · login,
  pedir acesso, esqueci a senha (`/login/esqueci`, `/login/nova-senha`) `web/components/login/*` · **duas telas de
  entrada** (NPAC-52, 18/11/2026): `/login` (CRM, noite) e `/login/acompanhamento` (+ `/solicitar`, `/esqueci`;
  "ouro líquido de dia"), mesmas páginas (`login/pages.tsx`) com textos, endereço e destino em `login/area.ts`
  (`LOGIN_AREA`) e aparência em `auth-shell.tsx` (`LOOK`; campos `.auth-dia` em `globals.css`); shader único
  `liquid-gold.tsx` com `tom` `noite`/`dia`, só nas telas de entrada. Até 1023 px em coluna; celular sem a frase.
  Sem sessão no módulo, e ao Sair dele, a tela do Acompanhamento (`lib/login-path.ts`, `proxy.ts`) · senha/MFA `components/conta/*`, `app/(conta)/*` · API
  server/client `web/lib/api.ts` / `lib/client-api.ts` · filtros lembrados `lib/screen-prefs.ts`,
  `lib/use-latest-prefs.ts`, memória da busca `lib/screen-memory.ts` · sessão (`getSession`, `pendingStep`)
  `web/lib/session.ts` · UI base (`Field`, `button`, `StageOptions`) `components/crm-ui.tsx` ·
  cargo (`ROLE_LABEL`, `RoleTag`, `CargoTag`) `components/role-tag.tsx` · campo Cargo (select agrupado,
  dica, caixas/selo) `components/cargo-field.tsx` · tokens/`.tier-*`/`.role-*` `web/app/globals.css`
- **Telas:** leads `components/leads-browser.tsx`, `lead-filters.tsx` · ficha/venda `lead-detail.tsx`,
  `sale-flow.tsx`, `finance-panel.tsx` · `pipeline.tsx`, `today.tsx`, `reports.tsx`, `dashboard-*.tsx`
  (cards reordenáveis: `dashboard-board.tsx`, `lib/dashboard-layout.ts`, `lib/board-motion.ts`) ·
  admin `admin.tsx`, `access-requests.tsx`, quadro "Acessos" `acessos-card.tsx`, linha da equipe `lib/equipe.ts` · Ctrl+K `shell/command-palette.tsx` · versão e "O que mudou" `shell/versao-rodape.tsx`, `novidades-janela.tsx` (NPAC-77) · avisos `inbox.tsx` ·
  textos de atividade `lib/activity-text.ts` · campos por etapa `stage-fields.tsx` (+ `lib/stage-fields.ts`,
  `lib/stage-kind.ts`) e janelinha `stage-move-dialog.tsx` (Pipeline, lista, massa) · editor de colunas `pipeline-columns-editor.tsx` · ação
  rápida do Hoje `today-quick-action.tsx` · concluir tarefa com o próximo passo `task-complete-dialog.tsx`
  (+ `task-complete-button.tsx` na ficha) · closer completa o pagamento `payment-complete.tsx` · SDR marca a
  venda `sale-mark.tsx` · menu de CSV `csv-export.tsx` (API: `api/common/csv.ts`) ·
  avisos compartilhados (selo do chat, `(N)` na aba, lembretes) `lib/alerts.ts`, `meeting-reminder.tsx` ·
  push no aparelho `lib/push.ts`, `public/sw.js`, `/conta/avisos`, convite `components/push-invite.tsx`
- **Docs:** `docs/spec.md`; deploy `docs/deploy.md` (Oracle), `docs/deploy-cubeship.md` (o `web` do
  ITODEV só fala com a API dele pela build arg `API_INTERNAL_URL`; sem ela cai na API de produção:
  conferir com o `curl` da seção 4 antes de testar); planos `docs/superpowers/plans/`; releases `RELEASING.md`

## Regras por área

Os caminhos nos arquivos abaixo usam os prefixos do Mapa (`api/`, `web/`, `db/`, `sh/`). Cada arquivo de `.claude/rules/` carrega
sozinho quando a sessão abre um arquivo da área. Pergunta ou plano sem abrir código: leia o arquivo da área antes de responder.

- `acompanhamento.md`: módulo de mentorados: acesso por perfil, ficha, onboarding, PMEs, Fila, semáforo, reuniões, importação
- `acompanhamento-renovacoes.md`: renovar, desfazer, aba "Renovações e gestão"
- `acompanhamento-venda-envios.md`: inscrição criada pela venda, estorno, cargo Envios, Caixa e presente
- `acompanhamento-ficha-dashboard.md`: as 20 perguntas do diagnóstico, engajamento e a tela Dashboard do módulo
- `acompanhamento-cronograma.md`: banco de itens, envio do PME com itens, aba Cronograma e importação da planilha
- `chat.md`: conversas, anexos, editar, apagar, responder, reagir e a tela no celular
- `vendas.md`: venda no cadastro, "Marcar venda", venda direta, renda extra do SDR, vendas a registrar
- `leads-e-etapas.md`: campos por etapa, agendar, resultado e No-show, perfil pela renda, origem, Hoje, concluir tarefa, planilha
- `acessos-e-login.md`: quem gerencia quem, cargos, duas áreas, pedido de acesso, esqueci a senha, MFA, SMTP
- `meu-perfil.md`: foto, nome, troca de e-mail com código, fotos da equipe
- `painel-e-relatorios.md`: "Outro mês", painel comercial, relatório travado por cópia, Excel do SDR, filtro fixo do SDR
- `avisos.md`: lembretes de reunião, push, iPhone, sino, agenda do closer, Telegram, convite para ativar
- `forms.md`: webhook do formulário e criação do lead
- `visual-e-celular.md`: significado das cores, contraste, movimento, rolagem leve, toque no celular, prefetch, filtros lembrados
- `canal-ao-vivo.md`: aviso ao vivo das telas e o gatilho que uma tabela nova precisa
- `novidades.md`: número da versão, "já vi", rodapé e janela "O que mudou" (como escrever uma entrada fica neste arquivo)
- `reunioes.md`: closer que remarca e closer que sai

## Papéis e acesso

- **DIRETOR** ("Diretoria") > **HEAD** > SDR / CLOSER. `isLeader(role)` (`LEADER_ROLES` = DIRETOR+HEAD), nunca `role === 'HEAD'`.
- Liderança vê tudo; SDR, os próprios leads; CLOSER, leads com reunião não cancelada dele ou
  que o SDR lhe passou em Agendou Pagamento (`leads.closer_id`; também depois, como venda a registrar, NPAC-68).
  Invisível e inexistente → **404**, nunca 403. `canProspect`/`canClose` são dados; nada depende de nomes.
- **SDR não recebe R$ de venda** (pedido do cliente, 04/11/2026): `/reports/search`, `/reports/summary`
  e `/team` cortam no servidor (`dropSales`), o lead vem sem valor e entrada (`toDTO`) e
  `/finance/products` sem preço; o Dashboard do SDR mostra comparecimento. Closer igual a
  antes; liderança vê venda + comparecimento, com filtro por SDR. Vendas e pagamentos (ficha,
  cobranças do Hoje, `sale:register`) são do closer e da liderança; o SDR marca o resultado da reunião
  e, depois dela, a venda só com o produto (NPAC-48, "Marcar venda" em `.claude/rules/vendas.md`). A renda extra do SDR
  (`saleBonus`) é renda dele, não R$ de venda: o SDR vê só a dele; a liderança vê a de todos.
  **Vendas na visão do SDR** (NPAC-51, Igor 18/11/2026, "1A"): para o papel SDR a venda conta assim que
  ele marca, na data da marcação, sem esperar o closer pôr o valor (`sdrSales` em `reports.service.ts`
  troca `metrics.sales` e a coluna Vendas de Por SDR/Por closer, Funil e Pré-vendas). Uma por lead:
  marcação ativa vale pela venda dela; venda registrada sem marcação conta no dia da venda. Closer =
  o da reunião da marcação. Liderança e closer seguem contando só a venda registrada (`deals`).
  Relatórios do SDR mostra o card "Valor a receber por venda feita"; o resumo copiado e o CSV do
  período levam Vendas e esse valor. **Vendas a registrar anteriores à 0066** (Gabriel, 18/11/2026,
  "1B"): a 0067 deu a cada uma a marcação que faltava (SDR do lead, produto informado, reunião
  realizada mais recente, renda extra do catálogo de hoje, data do `sale.pending` da timeline); venda
  já registrada e lead sem produto ficaram de fora (`db/test/renda-extra-vendas-antigas.test.ts`).
- **Siglas das mentorias** (Gabriel, 04/11/2026): RDV = Rico de Verdade · IDR = Introdução da
  Riqueza · PME = Plano Mensal de Enriquecimento · 2M = Marco e Mudança · 6M = sem definição ainda.
  Nas telas vale o texto literal do PDF, exceto IDR: "Introdução da Riqueza" (o PDF diz "à"; corrigido).

## Segurança e privacidade (não negociável)

- Runtime usa `npac_app` (sem BYPASSRLS); owner só em migrations/seed/fixtures.
- Consulta de domínio sempre em `withUser(db, u.id, tx => …)`: autorização de linha é RLS no SQL,
  nunca filtro em JS (`FOR UPDATE` também passa pela RLS).
- Usuários e pedidos de acesso não têm RLS (Better Auth lê `user`): guarda = `admin:manage` + auditoria.
  Leads no admin continuam via `withUser`.
- Contato, termo de busca e conteúdo pessoal nunca em URL, logs, analytics ou localStorage (há e2e
  que barra `@` e dígitos longos). Buscas/relatórios por POST. Exceção pedida pelo cliente (04/11):
  o link do Google Agenda leva nome do lead, perfil, sigla de quem agendou e o handoff; nunca
  telefone, Instagram ou e-mail.
- Telefone E.164 BR, AES-256-GCM + blind index HMAC. Renda só em faixas ≥ R$ 5 mil ou "Descobrindo renda".
- E-mail do lead (NPAC-42, opcional, não conta para "informe telefone ou Instagram"): igual ao telefone,
  `email_enc` + `email_bidx` (0044) sobre `normalizeEmail` (`trim` + minúsculas, `sh/normalize.ts`). Busca só
  pelo endereço inteiro: `parseSearch` trata como e-mail texto com `@` no meio, sem espaço nem `/`.
  Na ficha é texto, sem `mailto:`.
- Timeline append-only: tipo, IDs e nomes de campos, **nunca valores**. Auditoria sem e-mail nem nome.
- API com `Cache-Control: no-store` (o gancho de `app.setup.ts` só não sobrescreve rota que define o próprio: a
  foto do perfil, com a versão na URL, e o arquivo do Chat, `private` por 1 dia com `Vary: Cookie`). SSE só manda `{ type }`.
- Chat: DM privada por RLS mesmo para liderança; a mensagem só muda por `chat_editar`, `chat_apagar` e `chat_reagir` (NPAC-102), sem
  guardar o texto antigo. Foto e PDF: só quem lê a conversa (RLS); nome do arquivo nunca em URL, log ou auditoria.
- LGPD: eliminação só via `lgpd_anonymize_lead`; nada de outro caminho que apague fato financeiro.
- CSV com contato: liderança e, na planilha de Leads, o SDR com os leads dele (NPAC-80); auditado, fórmulas neutralizadas.

## Regras de escrita e negócio

- PATCH exige `version` (409 `VERSION_CONFLICT`); campos permitidos explícitos.
- Duplicidade de contato (telefone, Instagram e e-mail, `lead_contact_taken`): advisory locks em ordem
  determinística; resposta não revela o dono.
- Mudança + `recordActivity` na **mesma transação**.
- Dinheiro em centavos inteiros (`sh/money.ts`), nunca `parseFloat * 100`.
- Fuso `America/Sao_Paulo`; `datetime-local` = Brasília (`brasiliaInput`); intervalos [início, fim);
  em `sql` cru, datas como ISO string.
- Métricas em SQL com CTEs que não multiplicam linhas; vendas contam por `deals`, não por etapa.
  Relatório por produto usa o nome atual do catálogo (`deals.product_name` guarda o da época).
- Paginação no servidor; CSV recusa > 10 mil linhas; cabeçalhos do CSV com `csvHeaders` depois de
  gerar o arquivo (com `@Header` fixo, erro de validação virava 500). Leads e Relatórios exportam por
  período, filtro atual ou tudo (`period: 'ALL'` só no CSV). `POST /reports/export` = relatório do
  período em CSV (resumo + por SDR/closer/produto, sem contato), para todos; SDR sem venda. As
  exportações dos Relatórios leem o formulário na tela, não o último "Atualizar".
- Erros da API em português para o usuário final (`BadRequestException('…')`); o `clientApi` mostra a
  mensagem, as padrão do Nest viram texto genérico. `clientApi` aceita 204.

## Versão e novidades (NPAC-77, 25/11/2026)

- **Como escrever uma entrada** (D3, regra de todo PR):
  - Mudança que a equipe **vê** (tela nova, campo, botão, texto, regra que muda o que a pessoa faz, conserto que ela notava):
    acrescente a entrada **no topo** de `NOVIDADES`, **no mesmo PR**, e cole o texto na seção "Novidades para a equipe" do PR
    (`.github/pull_request_template.md`); o Gabriel aprova lendo o PR.
  - Mudança **invisível** (teste, CI, refatoração, desempenho que ninguém nota, só log): nada no arquivo; a seção do PR diz
    "Nenhuma: só por dentro." (a janela não abre, só o número muda).
  - `id` = `npac-<N>-<assunto>`, único e estável (é o "já vi" das contas: nunca renomear, reaproveitar nem apagar uma entrada
    ainda nova). `data` = dia do merge (AAAA-MM-DD, Brasília). `para` o mais estreito que acerta (e `cargos`/`perfis` para
    recortar); `tipo` `novo`/`melhorou`/`corrigido`, ou `acao` quando a pessoa precisa fazer algo.
  - Texto em português simples, na voz da tela ("Toque em…", "Agora…"), com os nomes dos botões entre aspas curvas; sem nome de
    cliente, e-mail, telefone ou termo técnico. `titulo` curto; `texto` em 1 a 3 frases; `onde` em palavras ("Ficha do lead →
    Reuniões"); `href` só quando há uma tela para abrir. `shared/test/novidades.test.ts` confere ids, datas e textos.

## Banco

- Migration nova: `pnpm --filter @npac/db generate` (ou SQL manual) → `00NN_nome.sql` + snapshot +
  `_journal.json`. **Nunca reescreva migration aplicada**; crie sucessora.
- Journal: `idx` sequencial e `when` maior que o da última entrada. O migrator só aplica `when` acima
  do último aplicado: migration de branch antiga com `when` menor é **pulada em produção sem erro**.
  Ao trazer migrations do main, renumere as suas para depois e refaça `when`, snapshots e `prevId`
  (teste "idx e `when` crescem juntos" em `db/test/migrations.test.ts`).
- Drizzle: em select de uma tabela só, `${tabela.id}` sai sem o nome da tabela. Em subconsulta
  correlacionada escreva o nome inteiro (`where c.ficha_id = mentoria_fichas.id`): o `id` solto é
  lido da tabela de dentro e a contagem dá zero.
- RLS, grants, triggers e SECURITY DEFINER são SQL manual: revise além do schema. `npac_app` sem
  UPDATE numa tabela não pode `SELECT … FOR UPDATE` nela.
- **Política de leitura sem função por linha** (desempenho, Fase 1, 0060–0061): no `USING` de
  SELECT/ALL (e de `leads_update`), toda função vai dentro de `(select f())`, calculada uma vez por
  consulta; o que depende da linha compara com uma lista: `id = any ((select closer_lead_ids())::uuid[])`
  (comercial), `(select mentoria_ve_todas()) or inscricao_id = any ((select mentoria_ids_visiveis())::uuid[])`
  (Acompanhamento). Nunca `closer_has_lead(id)`/`mentoria_ve(inscricao_id)` direto: com 20 mil leads o
  Dashboard do SDR levava 20 s. O teste-guarda de `db/test/rls-por-consulta.test.ts` varre `pg_policies`
  (única exceção: `mentoria_midia_leitura`). INSERT/UPDATE com `mentoria_edita*` seguem por linha.
  Tabela nova do módulo: política de leitura nesse formato e caso no teste de equivalência.
- **Lista sem função por linha** (NPAC-69, 24/11/2026): `mentoria_mes_jornada`, `mentoria_onboarding_base` e
  `mentoria_semaforo` são `LANGUAGE sql` com `SET search_path` (o Postgres não embute) e relêem tabelas sob a RLS a
  cada chamada; numa lista (e pior, no WHERE de um filtro) custavam 0,2–0,5 s. Em consulta de lista: o mês e a base
  da etapa vêm dos fragmentos de `api/mentoria/contas-lista.ts` (`mesJornadaJoin`, `RETOMADA_JOIN` + `BASE_ETAPA`,
  usados pela lista de Mentorados e pelo painel do Onboarding) e o semáforo de `left join mentoria_semaforo_lote(dia)`
  (uma conta para a consulta). A ficha (uma linha) segue com as funções. `api/test/mentoria-listas-equivalencia.e2e.test.ts`
  compara com as funções por cargo (Diretoria, Admin, Acompanhamento, Operação, "só a carteira", Especialista).
- Valor novo de enum não vale na mesma transação da migration (compare como texto). Num banco novo
  todas as migrations rodam numa transação só: em função `LANGUAGE sql` (o corpo é conferido ao criar),
  nada de `'ACOMPANHAMENTO'::role` ou `'DIRETOR'::role`; leia o valor como texto e converta na execução.
- Migration que grava numa tabela do canal ao vivo e depois cria índice ou altera a tabela: o gatilho adiado deixa
  evento pendente ("cannot CREATE INDEX … pending trigger events"). Use `SET CONSTRAINTS app_revision_<tabela>
IMMEDIATE` antes e `DEFERRED` depois (exemplo: 0094).
- **Cargo** (0072): função ou política nova lê o cargo por `app_role()`, `mentoria_perfil*()`, `mentoria_admin()`,
  `area_mestre()`, `area_head_areas()` ou `area_membros`, nunca `user.role` nem `mentoria_perfis` (teste-guarda em
  `db/test/areas-compat.test.ts`). Gatilhos de `area_membros`/`user` usam `npac.area_sync` para não traduzir de volta.
- **JIT desligado nas funções da Fila e do push** (`SET jit = off` em `mentoria_fila`, `mentoria_avisos_candidatos` e
  `mentoria_semaforo_lote_calc`, 0070): em banco pequeno, a tabela de uma linha `mentoria_semaforo_inicio` sem `analyze`
  fazia o planejador estimar milhões de linhas e compilar a consulta (~700 ms por Fila; o e2e do CI estourou os 15 min).
  Função SQL grande nova do módulo: mesma linha, e tabela de uma linha lida como valor único (`(select … )`).
- Aplicar no dev: `pnpm --filter @npac/db build && pnpm --filter @npac/db migrate`.
  psql: `docker exec npac-corporation-postgres-1 psql -U npac_owner -d npac`.
- Apagar lead/usuário à mão (a foto `user_photos`, os vínculos `area_membros` e o Telegram `telegram_vinculos`/`telegram_codigos` saem em cascata): FKs em `form_responses`, `sdr_sale_marks`, `chat_reads`, `chat_*`, `payments`, `deals`, `lead_notes`,
  `lead_tasks`, `notifications`, `lead_timeline`, `meetings` (`meeting_confirmations` e
  `meeting_reminders_sent` em cascata), `lgpd_requests` (usuário: também `session`, `account`,
  `push_subscriptions`, `comercial_metas.updated_by`). `truncate` de `meetings` nos testes lista as duas tabelas de lembretes.

## Comandos

```sh
docker compose up -d                 # Postgres local
pnpm lint && pnpm typecheck          # antes de commitar
pnpm --filter @npac/api test         # vitest e2e da API (~1 min, bancos npac_test*)
pnpm --filter @npac/db test          # RLS/migrations/seed
pnpm --filter @npac/shared test
pnpm --filter @npac/api exec vitest run test/leads.e2e.test.ts -t "nome"   # focado
pnpm --filter @npac/web e2e [e2e/admin.spec.ts]   # Playwright (~2 min)
pnpm exec prettier --write <arquivos>
pnpm perf:seed                       # recria npac_e2e_perf com ~20 mil leads e ~360 inscrições (~2 min)
pnpm perf:api                        # API de medição na porta 4150 (produção, npac_e2e_perf)
scripts/perf/medir.sh igor GET /api/leads?page=1          # mediana de 5, em ms (bash)
node scripts/perf/medir-sql.mjs igor sonia                # count(*) e canal ao vivo sob a RLS
# Varredura por cargo num ambiente publicado (só lê): login → cada item do menu em 1440/1024/768/375,
# com erro na tela, console, 4xx/5xx da API e rolagem lateral; relatório e capturas em VARREDURA_OUT
VARREDURA_URL=https://crm-itodev… VARREDURA_SENHA=… VARREDURA_OUT=<pasta> node apps/web/scripts/varredura-por-cargo.mjs <usuário>…
# Varredura do celular (WebKit, 375 e 768, claro e escuro): toque < 44 px, zoom ao tocar, barra cobrindo,
# teclado, janelinha e tabela larga; local, aponte para um `next start` (o `API_INTERNAL_URL` entra no build)
VARREDURA_URL=http://localhost:3150 VARREDURA_SENHA=senha-do-e2e-123 VARREDURA_OUT=<pasta> node apps/web/scripts/varredura-celular.mjs <usuário>…
# GPU ao rolar (NPAC-106): Chrome instalado, placa de verdade; rola cada tela e lê o uso da GPU (o número do Gerenciador
# de Tarefas), parado e rolando. GPU_TRACO=1 mostra repinturas, hovers e o que anima; um arquivo { "nome": "css" } testa
# um suspeito sem recompilar. Sem janela o resultado é estável (janela coberta por outra quase não desenha).
# No Git Bash: MSYS2_ENV_CONV_EXCL=GPU_TELAS, senão "/hoje" vira caminho do Windows.
# GPU_SEM_REGRA=1 mede também sem a proteção da rolagem leve (antes e depois na mesma execução). O percentual muda com o
# relógio da placa (a mesma tela deu 1,4% numa hora e 6% noutra): compare só variantes da mesma execução.
# GPU_FRACA=1 usa a placa integrada do processador: é a medida que decide. O relógio dela quase não varia (±1 ponto), nada do
# que está aberto na placa boa interfere e ela se parece com o PC da equipe; numa placa forte o ganho se perde no ruído.
GPU_URL=http://localhost:3150 GPU_SENHA=senha-do-e2e-123 [GPU_TELAS=/dashboard,/hoje,/leads] [GPU_FRACA=1] [GPU_TRACO=1] [GPU_SEM_REGRA=1] node apps/web/scripts/gpu-rolagem.mjs <usuário> [variantes.json]
```

- Endereço que não existe é 404 com a navegação do cargo (`app/not-found.tsx`); não há mais a página
  "Em breve" do comercial (`[secao]`). Os "Em breve" do Acompanhamento ficam (D4). `notFound()` numa tela
  ou layout de `(app)` cai em `app/(app)/not-found.tsx`, só o aviso (`components/shell/aviso-404.tsx`), porque a
  casca já tem a barra lateral (NPAC-58: o da raiz ali mostrava duas; e2e em `e2e/sidebar.spec.ts`).

- **Medição** só no `npac_e2e_perf` (nunca no dev `npac`); senha de todos `senha-do-e2e-123`. Plano,
  metas e números de antes/depois em `docs/plans/desempenho.md`.

- **Dev só pelo painel**: `preview_start` `npac-dev` (`.claude/launch.json`), nunca `pnpm dev` em
  segundo plano (porta 3000). e2e e dev disputam portas e `.next`: antes do e2e, `preview_stop` e
  libere 3000/4000; depois, `rm -rf apps/web/.next` e `preview_start`. e2e usa API 4100, web 3100
  (`E2E_WEB_PORT=3200` se outro projeto ocupar) e banco `npac_e2e`.
- Testes só recriam `npac_test*`/`npac_e2e*`; nunca aponte para outro banco. `npac_test_api` é um só para todas as worktrees: duas suítes da API ao mesmo tempo dão 401 falso; com outra worktree rodando, `API_TEST_DB=npac_test_api_<nome> pnpm --filter @npac/api test`. O e2e isola com `E2E_DB`, `E2E_API_PORT` e `E2E_WEB_PORT`.
- **CI em partes** (NPAC-45, 19/11/2026, `.github/workflows/ci.yml`): `static` (lint, typecheck, shared,
  audit), `db`, `api (1/3…)` e `e2e (1/7…)` (7 partes desde 26/11/2026: a 6ª passava de 4 min e o WebKit do iPhone ficava lento no fim) em paralelo, cada parte com Postgres, API e web próprios
  (`vitest --shard`, `playwright --shard`); `ci` é o resumo (verde só com tudo verde). Uma parte passou
  de ~3 min: some um número à lista `shard` do job. No e2e do CI o turbo compila API e web ao mesmo
  tempo antes do Playwright e `E2E_PREBUILT=1` faz o `playwright.config.ts` só subir os servidores
  (local, sem a variável, cada execução compila de novo). O build do e2e não checa tipos
  (`NEXT_SKIP_TYPECHECK=1` → `typescript.ignoreBuildErrors` no `next.config.ts`; quem checa é o
  `pnpm typecheck` e o job `static`; produção nunca define). Por isso **arquivo de teste não depende de outro**:
  cada um cria o que usa a partir do seed e roda sozinho (`--shard` muda quem roda antes). Commit novo
  cancela a execução anterior do PR; PR só de `docs/**` e `*.md` não roda os testes; falhou uma parte,
  "Re-run failed jobs" roda só ela.
- API e e2e compartilham usuários: teste que mexe em MFA/senha/papel restaura no fim; `truncate leads`
  inclui as tabelas com FK.
- e2e loga com `email.split('@')[0]`. Seeds: diretor (DIRETOR), ana/ronaldo (HEAD), ale/murilo/igor
  (SDR), sonia (CLOSER), carla (Acompanhamento sem perfil), duda (Acompanhamento + Admin), operacao, manu, leo, maria (Envios), `@npac.com.br`; teste que troca papel: `update "user" set role = …` e restaurar.
- Playwright: `filter({ visible: true })`/`exact: true` (layout mobile oculto duplica controles);
  `role=alert` também pega o anunciador de rotas do Next; nada de `networkidle` (SSE).
- JS de `/leads` < 150 KB gzip (teste; hoje 149,93 KB com a janela de novidades, NPAC-77: não cabe mais nada na casca sem
  tirar algo). O que liberou espaço: a tela de erro `(app)/error.tsx` só reexporta `ErroDaTela` de `shell/live-updates.tsx` (um
  pacote próprio dela baixava em toda carga) e o `InboxCard` do Mais saiu do `inbox.tsx` (`components/inbox-card.tsx`; o
  empacotador não separa exportações de um mesmo arquivo). Medir sem o e2e: `next build` e somar o gzip dos `entryJSFiles` do
  `page_client-reference-manifest.js` do `/leads` (menos not-found e global-error) com os `rootMainFiles`. Juntar arquivos não
  economiza (o gzip já comprime o embrulho). Sem libs pesadas no cliente, nem zod; prefira server components.
- Capturas dos e2e: `apps/web/test-results/*.png`.

## Não commitar

`.env`, dumps, `test-results/`, logs, `node_modules`, `.claude/` (menos `.claude/rules/`). Commits sem linha de
atribuição.
