---
paths:
  - 'apps/api/src/finance/{reports,painel,sdr-report}*'
  - 'apps/api/src/common/sdr-filtro.ts'
  - 'apps/api/test/{reports,painel,relatorio,dashboard,filtro-sdr}*'
  - 'apps/web/components/{dashboard-board,dashboard-charts,dashboard-team,painel-comercial,painel-mes,painel-meta,reports,count-up}.tsx'
  - 'apps/web/app/*/*/{dashboard,relatorios}/**'
  - 'apps/web/lib/{dashboard-layout,board-motion,report-presets}.ts'
  - 'apps/web/e2e/{dashboard,painel,relatorio,filtro-sdr}*'
  - 'packages/shared/src/{painel,dashboard-mes}.ts'
  - 'packages/db/test/comercial-metas*'
  - 'packages/shared/test/{painel,dashboard-mes}*'
  - 'apps/api/test/no-show-marcadas*'
  - 'apps/web/e2e/mobile-layout-{painel,dashboard-mes}*'
---

# Dashboard, painel comercial e relatórios

- **Dashboard "Outro mês"** (NPAC-88, Igor 30/11/2026, "1A, 2A"): ao lado de Hoje · 7 dias · mês atual, o select
  "Outro mês" (`reports.tsx`) escolhe um mês fechado. A lista vai do mês passado até o primeiro mês com dado que a pessoa
  enxerga (1A; `GET /reports/months` → `{ first }`, `firstMonth` em `reports.service.ts`: lead criado, reunião com resultado
  ou venda, sob a RLS; sem nenhum, o select some). A busca recebe `month: 'AAAA-MM'` só com `period: 'MONTH'` (outro
  período 400, mês futuro 400, o mês atual = `MONTH`): o mês inteiro contra o mês anterior **inteiro** (`prevMonthSql`; o
  `dailySql` compara por posição e perderia os últimos dias de um mês anterior mais longo). O cookie do Dashboard guarda
  `mes` + `dia` e o mês só vale no mesmo dia de Brasília; no dia seguinte abre no mês atual (2A, `mesLembrado`). Regras
  puras em `sh/dashboard-mes.ts` (`@npac/shared/dashboard-mes`, fora do `screen-prefs.ts` pelo peso de `/leads`); filtros
  da busca e do cookie em `lib/report-presets.ts` (`periodFilters`, `periodPrefs`). Mês escolhido: borda dourada, atalhos
  sem marca e os balões pretos sem o "Hoje" no fim da linha (`ateHoje`). Testes: `shared/test/dashboard-mes.test.ts`,
  `api/test/dashboard-mes.e2e.test.ts`, `e2e/dashboard-mes.spec.ts`, `e2e/mobile-layout-dashboard-mes.spec.ts`.
- **Painel comercial** (NPAC-97, 01/12/2026; plano `docs/plans/npac-97-painel-comercial.md`, 5 partes, **todas prontas
  em 02/12/2026**): as contas da planilha "CONTROLE COMERCIAL" do gestor, calculadas das reuniões do CRM.
  **Tela** (Parte 2, 02/12/2026, opção D do protótipo `docs/prototipos/npac-97/prototipo.html?v=D`, Gabriel "mistura da
  A com a B"): `/relatorios/painel` (`app/(app)/(comercial)/relatorios/painel/page.tsx`, servidor; fora da liderança
  `notFound()`), **item próprio da sidebar** "Painel comercial" logo abaixo de Relatórios (Gabriel 02/12/2026; o botão
  no topo de Relatórios saiu), só com `head`: `PAINEL_ITEM`/`comPainel` em `shell/nav-menu.tsx` (só servidor), que também
  dá a Relatórios `match: '/relatorios$'` (o `NavLink` testa `^<match>(/|$)`: com `$` no fim, aceso só em `/relatorios`,
  não em `/relatorios/painel`; sem campo novo porque o JS de `/leads` está no teto); o Ctrl+K vem do
  `navItems`; no celular fica na tela Mais (`mais/page.tsx`), a barra de baixo não muda. Seletor de mês
  `components/painel-mes.tsx` (cliente: `router.push('?mes=AAAA-MM')`; a lista vai do mês atual até o `first` de
  `GET /reports/months`; `?mes=` fora dela abre o mês atual). Blocos em `components/painel-comercial.tsx` (servidor):
  Resumo do mês num painel escuro nos dois temas (anéis de % Conversão e % No Show, marcadas e feitas grandes, barra das
  marcadas, as 5 células com "Mês anterior" e a variação), um cartão por closer, a tabela **Por SDR** (Parte 3, abaixo),
  **Meta e ritmo do mês** (Parte 4, abaixo), Por origem (barras marcadas/feitas/ganhos) com a Conferência ao lado,
  Conversão por perfil em ladrilhos (2 por linha com a página ≥ 900 px, para acompanhar a altura da Meta). CSS **só da rota** em `relatorios/painel/painel.css` (classes `.pc-*`, tokens
  `--pc-*` em `.pc-pagina`), quebras por container query da página (899 px: uma coluna e linhas em cartão; 520 px:
  celular) e do cartão do closer (até 479 px, com 3 ou mais lado a lado: os números em 3 colunas). e2e `painel-comercial.spec.ts`, `mobile-layout-painel.spec.ts`; capturas
  `CAPTURAS=<pasta> … e2e/capturas-painel.spec.ts`.
  `POST /reports/painel` `{ month?: 'AAAA-MM' }` (`@Can('report:all')`: só Head e Diretoria; SDR e closer 403; sem mês = o
  atual; mês futuro 400 "Escolha um mês que já passou"; auditoria `report.painel` sem dados) devolve o `PainelDTO`: `resumo`
  (`atual` × `anterior`), `porCloser`, `porSdr`, `porOrigem`, `porPerfil` (P0, P1, P2, DESCOBRINDO, sempre as quatro), `conferencia`, `meta` e `hoje`.
  Só contagens e nomes da equipe, nada do lead. **Consulta própria** em `api/finance/painel.ts` (`painelDados(tx, mes,
agora)`, `mesDoPainel`; serviço `painel.service.ts`), **fora** da busca de Relatórios (`reports.service.ts` e
  `test/reports-legacy.ts` não mudam). Regras: uma linha por reunião **não cancelada** de lead não apagado, pela **data
  da reunião** (`scheduled_at`), no mês inteiro de Brasília contra o mês anterior inteiro (o Dashboard conta pelo dia do
  resultado e compara os mesmos dias). **Feita** = `DONE` e a primeira realizada do lead (horário, id, em qualquer mês,
  NPAC-83); as outras realizadas são **repetidas** (só em Marcadas e na Conferência). A feita se divide pela **etapa
  atual** do lead: Ganho = `VENDA` (também a venda a registrar), Agendou = `AGENDOU_PAGAMENTO`, Perda = o resto; sempre
  Feitas = Ganhos + Perdas + Agendou, e o número de um mês passado muda quando o lead anda (estorno vira perda).
  Marcadas = todas do mês, também as futuras; "sem resultado" = sem resultado e horário já passado. Contas puras em
  `sh/painel.ts` (`@npac/shared/painel`, sem zod nem importação, fora do barril): `taxa` em pontos-base, **`null` com
  divisor zero** (a tela mostra "-", nunca 0%), `noShow` = no show ÷ marcadas (4A), `conversao` = ganhos ÷ feitas,
  `feitasPorMarcadas`, `ganhosPorMarcadas`, `conversaoFechada` = ganhos ÷ (ganhos + perdas), `variacao` ("+12", "-15",
  "+6,8 pp"). Testes: `shared/test/painel.test.ts`, `api/test/painel.e2e.test.ts` (o cenário chama `painelDados` com um
  "agora" fixo; a rota usa o relógio de verdade).
  **Por SDR** (Parte 3, Igor 02/12/2026, "1B, 2A"): uma linha por SDR da reunião (`meetings.sdr_id`, NPAC-99) com `atual` e `anterior`
  (`SdrMes`: as contagens, Feitas P0/P1/P2 pelo perfil atual, `aPagarCents`, `rendaExtraCents`); entra quem teve reunião
  ou renda extra no mês ou no anterior. **Não há conta paralela de pagamento**: o "A pagar" vem de `valorReunioesPorSdr`
  (`reports.service.ts`: os mesmos `baseCtes`/`calls` e a expressão `valorReunioes` do `metricsSql`, que o Dashboard, os
  Relatórios e o Excel do NPAC-95 usam) e a renda extra de `sdrSaleBonus(…).bySdr` (sem boleto nem venda do
  próprio lead, NPAC-98). Mudou quem recebe ou quanto, mude em `meetingValue`/`calls` e o painel segue; o teste de
  consistência compara com `/reports/search` por SDR. 2A: nenhuma origem sai do pagamento. Contas puras em `sh/painel.ts`:
  `somarSdrs` (linha Total), `custoPorVenda` = (a pagar + renda extra) ÷ ganhos (7B; `null` sem ganho), `participacao` =
  ganhos ÷ ganhos de todos os SDRs, `brl` ("-" para `null`). Tela: os rótulos da planilha, o mês anterior embaixo de cada
  número em cinza (`.pc-sdrs`/`.pc-sdr`); até 899 px cada SDR e o Total viram cartão.
  **Meta e ritmo do mês** (Parte 4, 6A e 2A; fórmulas lidas na planilha em 02/12/2026): uma meta de ganhos da equipe por
  mês em `comercial_metas` (0106: `mes` 'AAAA-MM', `ganhos` 1 a 9999, `version`; RLS `(select app_role()) = 'HEAD'`, sem
  DELETE: a meta muda, não some), digitada pelo Head e pela Diretoria no próprio bloco (`components/painel-meta.tsx`,
  cliente; salva ao sair do campo, com o "Salvo"). `PUT /reports/painel/meta { month, ganhos, version }` (`version` 0 =
  ainda sem meta; `gravarMeta` faz uma escrita só, então de duas pessoas uma recebe 409 `VERSION_CONFLICT`, e a tela
  mantém o número da outra e avisa; mês futuro 400; auditoria `report.meta.set` só com o mês). Contas em `ritmoDoMes`
  (`sh/painel.ts`), com o `hoje` de Brasília que vem no DTO: **hoje conta como dia restante** (no dia 1º o ritmo atual e a
  projeção são 0 e a Situação é "Atrasado"; mês fechado mostra "-"), ritmo atual = ganhos ÷ dias passados, ritmo
  necessário = faltam ÷ dias restantes, projeção = ritmo atual sem arredondar × dias do mês, Situação "Defina a meta",
  "No caminho" (projeção ≥ meta) ou "Atrasado" (o único vermelho do bloco). Sem meta as contas seguem com 0, como a
  célula vazia. Testes: `db/test/comercial-metas.test.ts` e os do painel.
  **% No Show nas telas de hoje** (Parte 5, Gabriel 02/12/2026 "Sim, em tudo"): o `noShowBps` do Dashboard, de
  Relatórios (resumo e Por closer), do CSV do período e do Excel do SDR (`noShowRate`) é a conta do painel: no show ÷
  reuniões marcadas, as duas pela `scheduled_at` no período (`calls` traz `scheduled_at`; `metricsSql` e `people`), e
  `null` sem marcada (tela "-", CSV célula vazia, Excel "Sem dados no período"; `numeric` mantém o nulo só nessa chave).
  A **contagem** de No-show também é pelo dia da reunião (Igor, 02/12/2026, "3A": a de 30/11 anotada em 01/12 é de
  novembro): o `outcome_at` de `calls` é o `scheduled_at` nas realizadas e nos no-shows e o dia do resultado só nas
  **remarcadas**; vale no resumo, Por SDR, Por closer, CSV, Excel (números, conferência e `sdrsDaEquipe`), resumo copiado
  e no `firstMonth`. O Comparecimento (`attendanceBps`) fica com as duas pontas no dia da reunião; os dois não somam 100%
  ("das decididas" × "das marcadas").
  No mês corrente o Dashboard vai até hoje e o painel conta o mês inteiro (reuniões futuras também). Teste
  `api/test/no-show-marcadas.e2e.test.ts` (30 em 183 = 1639; virada do mês em Brasília).

**Relatório** (`reports.service.ts`): resposta travada byte a byte por `test/reports-legacy.ts` (cópia congelada) em
`reports.e2e.test.ts`; mexeu na busca, esse teste diz se algum número mudou (mudança de número pedida: altere a
cópia no mesmo PR). Filtro por linha ligada ao lead = `l.id in(select … union all select …)`, nunca `exists … or exists`:
o `or` infla o custo estimado, liga o JIT e a busca por closer levava 5 s (NPAC-104). `GET /team` usa `peopleOfMonth(tx)` (só por
SDR e por closer). Índices só com plano que os use (`explain` no `npac_e2e_perf`): 0063.
**Relatório do SDR em Excel** (NPAC-95, Igor 01/12/2026, "1A, 2A, 3A, 4A, 5B"; plano `docs/plans/npac-95-relatorio-sdr.md`):
`POST /reports/sdr-xlsx` (mesmo corpo da busca; usa só período e SDR) em `api/finance/sdr-report.service.ts`. Liderança:
o SDR escolhido ou, sem SDR, a equipe toda (aba "Equipe" + uma aba por SDR + "Conferência dos ganhos" com a coluna SDR);
quem atua como SDR (também o SDR e Closer): sempre o dele; só Closer 403. Os números saem das **mesmas consultas da
tela** (`baseCtes`, `metricsSql`, `people`, `sdrSales`, `sdrSaleBonus`, exportadas de `reports.service.ts`) em
`api/finance/sdr-report.ts`; venda do SDR = a que ele marcou ou a registrada sem marcação (3A); bloco financeiro e
faturamento por closer só para a liderança; desconto = `catalog_price_cents − total_cents`; conversão por perfil = turma
dos leads recebidos no período até hoje. Excel (cores, R$, %, A4) em `api/finance/sdr-report-xlsx.ts` (`exceljs`). Na
tela, "Exportar relatório do SDR/da equipe/meu relatório (Excel)" (`components/reports.tsx`); o só SDR não tem mais o CSV
do período. Testes `api/test/relatorio-sdr.e2e.test.ts` (confere com `/reports/search` e a soma da conferência).
Na conferência, a venda no boleto sai como "Venda no boleto: não gera renda extra", sem contar (NPAC-96); a reunião e a
venda em que o SDR foi o closer, como "O SDR foi o closer do próprio lead: não recebe" (NPAC-98; em "Ganhos do período" a
quantidade é só a das que pagam). Na linha da venda, "Closer" é o da venda (`sdr_sale_marks.closer_id`); na da reunião, o
da reunião.

Next 16 tem APIs incompatíveis: em dúvida, `web/node_modules/next/dist/docs/`. Valor exportado de
módulo `'use client'` não é legível em server component: constantes compartilhadas ficam em arquivo
sem `'use client'` (ex.: `lib/last-user.ts`, `role-tag.tsx`).

- **Filtro de SDR fixo no próprio SDR** (NPAC-66, Igor 23/11/2026): para o papel SDR, a API troca qualquer
  `sdrId` pelo id dele (`sdrDoFiltro` em `api/common/sdr-filtro.ts`, em `reports.service.ts` `search`/`csv` e
  `leads.service.ts` `list`/`csv`; o Pipeline passa pelo `list`): pedir outro SDR devolve os dados dele, sem
  erro. `GET /leads/catalog` traz `sdrFixo` (nome do SDR logado, só para o SDR); com ele, "SDR do relatório"
  e "Responsável SDR" (Leads e Pipeline) mostram só esse nome, sem "Todos", e o cookie de filtro não guarda
  `sdrId` (`sdrRule` em `sh/screen-prefs.ts`; cookie antigo com outro SDR cai no vazio). Liderança e closer
  como antes. Testes: `api/test/filtro-sdr.e2e.test.ts`, `e2e/filtro-sdr.spec.ts`.
