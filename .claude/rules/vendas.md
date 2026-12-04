---
paths:
  - 'apps/api/src/finance/finance*'
  - 'apps/api/src/finance/schemas.ts'
  - 'apps/api/src/finance/conflict.ts'
  - 'apps/api/src/leads/**'
  - 'apps/api/src/today/**'
  - 'apps/api/test/{finance,venda,pagamento,today,campos,sdr-e-closer}*'
  - 'apps/web/components/{sale-flow,sale-mark,sold-fields,direct-sale,payment-complete,finance-panel,lead-detail,lead-form,pipeline,today,stage-options-after-meeting}.tsx'
  - 'apps/web/lib/{leave-sale,sold-fields}.ts'
  - 'apps/web/e2e/{venda,boleto}*'
  - 'packages/db/src/schema/finance.ts'
  - 'packages/db/test/{renda-extra,boleto,closer}*'
  - 'packages/shared/src/finance.ts'
---

# Vendas: registrar, marcar, venda direta e renda extra

- Venda: uma ativa por lead; `requestKey` idempotente + hash do payload; entrada + parcelas = total,
  parcelas futuras; só liderança estorna; lead com venda ativa não é excluído.
- **Etapa VENDA = venda ativa ou venda a registrar**: entra por `POST /finance/deals` ou pelo
  cadastro em Venda Fechada; sai pelo estorno. PATCH recusa entrar (409 `SALE_REQUIRED`) e sair com
  venda (409 `ACTIVE_SALE`). Selects usam `<StageOptions>` (Venda desabilitada; `allowSale` só no
  cadastro); ação em massa não oferece Venda.
- **Venda Fechada no cadastro** (NPAC-39, 05/11/2026): todos que cadastram (SDR e liderança; closer
  não cadastra) informam a reunião já realizada (`meeting`, até agora; criada `DONE` com `outcome_at`
  = horário, origem DIRETO: o SDR recebe por ela nesse dia) e o closer dela vira o do lead. "Registrar
  a venda agora" (`sale`, só `sale:register`; SDR → 403) usa `insertSale` de `finance.service.ts`:
  `closedOn` (nunca futuro) vira `deals.closed_at`, entrada recebida nesse dia, closer = o da reunião,
  idempotente por `requestKey` + hash do pedido. Sem a venda: **venda a registrar** (`saleToRegister`
  no DTO, `lead_sale_pending()` da 0038), selo na ficha/Pipeline e aviso `sale.pending` ao closer.
  Registrar depois mantém em Venda; o estorno dessa venda volta para EM_FOLLOW (`previous_stage_id`).
  Regra em `api/leads/leads.service.ts` (`checkSoldLead`/`registerSold`); tela `components/sold-fields.tsx`
  - `lib/sold-fields.ts`. **Produto vendido** (NPAC-41, Igor 06/11/2026, "2A"): obrigatório, do closer
    da reunião (409 `PRODUCT_REQUIRED`); SDR vê só o nome, sem R$. Sem a venda fica em
    `leads.sold_product_id` (0039): "Produto: X" na ficha e pré-preenche o registro; apagado ao
    registrar ou sair da Venda (o gatilho deixa o closer zerá-lo sem trocar a etapa).
- **Marcar venda** (NPAC-48, Igor 16–17/11/2026, "4A, 5B, 1A, 2A"): depois da reunião realizada, o SDR
  do lead (ou a liderança; closer não, 403) usa `POST /leads/:id/sale-mark` `{ version, productId }`
  (`markSale` em `api/leads/lead-mutations.service.ts`; tela `components/sale-mark.tsx`, na última
  reunião realizada da ficha). Um produto por venda, do closer da reunião realizada mais recente (pelo
  horário); sem ela, 409 `MEETING_DONE_REQUIRED`; já em Venda, 409 `ALREADY_SOLD`. O lead vai para
  Venda como **venda a registrar** (`sold_product_id`), o closer da reunião vira o do lead (gatilho
  `leads_guard_owner_columns` da 0066 deixa o SDR só nesse caso) e recebe `sale.pending` (sino + push);
  ele põe o valor registrando a venda, como no cadastro. **Renda extra do SDR** (`sdr_sale_marks`, 0066):
  cada marcação guarda o SDR do lead, o produto e `bonus_cents` = `products.sdr_bonus_cents` do dia
  (valor editável em Admin > Produtos, "Renda extra do SDR"; mudar não altera o já ganho). O cadastro
  em Venda Fechada também grava a marcação (`recordSaleMark` em `api/leads/sale-mark.ts`). Conta na
  data da marcação (1A); sai (`canceled_at`, por gatilho) no estorno, quando o lead deixa a Venda ou é
  excluído. Leitura por RLS: o próprio SDR e a liderança; `npac_app` só SELECT/INSERT. Aparece no
  Dashboard como o balão preto "Valor a receber por venda feita" (card `sale-bonus`, o `RevenueHero` do valor
  por reunião, linha acumulada por `saleBonus.daily`; Igor, 17/11: "outro balão desse preto das reuniões
  realizadas, só que das vendas feitas"), pelo período de `/reports/search`: **cada SDR vê o dele (rodapé por
  produto); a liderança vê o de todos (rodapé por SDR, `bySdr`) ou do SDR filtrado** (Gabriel, 17/11/2026);
  o closer não recebe. Igor, 17/11 ("1A, 2B"): a renda segue o produto que o SDR marcou, mesmo que o
  closer registre outro; venda registrada direto pelo closer, sem marcação, não gera renda. Valores do Igor: Nação Promocional R$ 5, Padrão (Normal) R$ 10, Completo (Cheio) R$ 20,
  RDV R$ 70, 2M R$ 90, 6M R$ 120 (seed e 0066, por código ou nome).
  **Venda vinda de Agendou Pagamento** (NPAC-59, Igor 23/11/2026, "A"): pôr o lead em Agendou Pagamento com o
  produto já é a venda do SDR. Quem registra a venda (closer ou liderança, `POST /finance/deals`) grava a marcação
  (`recordPaymentSaleMark` em `api/leads/sale-mark.ts`, antes de limpar o pagamento): SDR do lead, produto do
  pagamento, reunião realizada mais recente, data e autor do registro. Sem reunião realizada ou com marcação ativa,
  nada. Registro direto de outra etapa segue sem renda (2B). A 0079 deu a marcação às vendas assim registradas
  desde 17/11 (produto da venda, porque o do pagamento some ao registrar; `db/test/renda-extra-agendou-pagamento.test.ts`).
  **SDR marca a venda de quem pagou** (NPAC-68, Igor 23/11/2026: "sem depender que somente o Closer faça"): em Agendou
  Pagamento, o SDR do lead (ou a liderança) usa o "Marcar venda" **ao lado do "Mover para"** (não mais no card Reuniões),
  já com o produto do pagamento. Mesmo `POST /leads/:id/sale-mark`: nessa etapa o closer da venda é o do pagamento
  (`leads.closer_id`; sem ele, o da reunião) e o produto tem de ser dele (400); a reunião realizada continua obrigatória
  (409 `MEETING_DONE_REQUIRED`; NPAC-65, 4.4B: nada automático). O `sale.pending` só leva a reunião como entidade quando o
  closer dela é o da venda (senão o aviso iria ao closer da reunião). Sem reunião realizada, a ficha mostra "Para marcar
  a venda, marque antes a reunião como realizada." e o link "A reunião já aconteceu" (leva ao card Reuniões com a caixa
  marcada). Nos selects de etapa da ficha do SDR, a Venda diz "(use “Marcar venda”)" ou "(depois da reunião realizada)"
  (`saleHint` em `stage-options-after-meeting.tsx`). A 0080 faz o closer do lead ver a venda a registrar (Venda sem venda
  ativa) mesmo sem reunião com o lead (`closer_has_lead`/`closer_lead_ids`). e2e `e2e/venda-agendou-pagamento.spec.ts`.
  **Venda direta do SDR** (NPAC-65, Igor 23/11/2026, "4.1A, 4.3A, 2.1A"; tela aprovada pelo Gabriel): o SDR vendeu sem
  reunião, só à vista, no cartão ou no boleto (sem entrada, sem pagamento agendado). Na ficha, sem reunião realizada e
  fora de Agendou Pagamento, o SDR do lead ou a liderança usa **"Venda direta"** ao lado do "Mover para"
  (`components/direct-sale.tsx`: "Closer" + "Produto vendido", sem R$; dica da Venda "(use “Venda direta”)"); no cadastro
  em Venda Fechada, "Teve reunião ou foi venda direta?" ("Teve reunião" já marcado; `sold-fields.tsx`, campo
  `sf_sold_direct`). API: `POST /leads/:id/sale-mark` com `directSale: { closerId }` e `POST /leads` com
  `directSale: { closerId }` + `soldProductId` (sem `meeting`; os dois juntos, 400). O lead vai para Venda como venda a
  registrar com o closer escolhido (produto dele, ativo, que fecha venda: 400), que recebe `sale.pending`; o SDR ganha a
  renda extra e nada soma em reunião realizada. Com reunião realizada ou em Agendou Pagamento, 409 `NOT_DIRECT_SALE`.
  0081: `sdr_sale_marks.meeting_id` aceita nulo (= venda direta), o gatilho `leads_guard_owner_columns` deixa o SDR pôr
  no lead o closer da venda direta e `lead_direct_sale(lead)` (SECURITY DEFINER, só sim/não) faz o registro da venda
  recusar "Parcial" (400 "Venda direta é à vista, no cartão ou no boleto, sem entrada."; o cadastro com a venda agora não
  oferece Parcial). No relatório do SDR (`sdrSales`), a venda direta conta para o closer do lead. e2e `e2e/venda-direta.spec.ts`.
  **Boleto não dá renda extra** (NPAC-96, Igor 01/12/2026, "1C, 2A, 3A, 4A"): "Marcar venda", "Venda direta" e o cadastro
  em Venda Fechada pedem a "Forma de pagamento" (sem valor de início; `method` no `sale-mark`, `soldMethod` no `POST /leads`
  sem a venda; sem ela, 400 no `sale-mark` e 409 `METHOD_REQUIRED` no cadastro; venda direta sem Parcial). No boleto (`BANK_SLIP`) a venda conta para o
  SDR (Vendas), mas a renda extra vale R$ 0; Pix, Cartão e Parcial ganham normal (2A); o boleto pago depois segue sem renda
  (3A). Registrada a venda, vale a forma do closer (1C). Tudo no banco (0102): `sdr_sale_marks.catalog_bonus_cents` = valor
  do catálogo do dia, `method` = forma, e `bonus_cents` = a renda que vale, gravada pelo gatilho `sdr_sale_marks_bonus`
  (com venda ativa do lead, a forma dela; boleto = 0; a 0103 acrescentou o closer do próprio lead = 0, NPAC-98); `deals_sdr_sale_marks_method` passa a forma do registro às marcações
  ativas. Quem lê a renda soma `bonus_cents`; o balão "Valor a receber por venda feita" (`sdrSaleBonus`) deixa o boleto de
  fora (valor, contagem e produtos). A 0102 deu às marcações ativas a forma da venda já registrada: as do boleto ficaram
  com R$ 0 (4A). Testes: `db/test/boleto-sem-renda-extra.test.ts`, bloco NPAC-96 de `api/test/venda-do-sdr.e2e.test.ts`,
  `e2e/boleto-sem-renda.spec.ts`.

- **Vendas a registrar no Hoje** (NPAC-51, Gabriel 18/11/2026): `salesToRegister` em `POST /today/search`
  (`api/today/today.service.ts`) lista os leads em Venda sem venda ativa, com o produto, para quem
  registra venda: o closer da venda (`leads.closer_id`) vê os dele; a liderança, os de todos (filtros de
  SDR e closer valem); o SDR recebe lista vazia. Bloco "Vendas a registrar" em `today.tsx`, só quando
  há item, com link para `/leads/<id>#vendas`. Sai ao registrar a venda ou quando o lead deixa a Venda.
- **Sair da Venda a registrar pede confirmação** (NPAC-51): `confirmLeaveSale` (`web/lib/leave-sale.ts`,
  `confirm()` nativo como no Admin) na ficha ("Mover para"), no Pipeline (arrastar) e no select da lista.
  Sair cancela a venda feita do SDR e apaga o produto. A ação em massa não pergunta.
