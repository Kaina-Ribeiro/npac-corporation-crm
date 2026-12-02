# NPAC-95 — Relatório do SDR em Excel, com a conferência dos ganhos

Pedido do Igor (01/12/2026, modelo com 8 blocos). Gabriel: "a partir desses dados precisamos conferir se está correto e
garantir que os ganhos sejam pagos sem erros". Respostas: **1A, 2A, 3A, 4A, 5B** (detalhe em `docs/pedidos/caixa.md`).

**Status:** 🚧 partes 1 a 3 prontas; falta PR e ITODEV (branch `feat/NPAC-95-relatorio-sdr`, da `release/v0.31`).

## Decidido

- Arquivo **Excel (.xlsx)** (`exceljs`, já na API): títulos, negrito, totais destacados, R$ e % formatados; abre no
  Google Sheets e imprime em PDF (A4, cabe na largura).
- Rota nova `POST /reports/sdr-xlsx` (mesmo corpo do relatório). O CSV de `POST /reports/export` fica para o closer,
  igual a hoje. Liderança com um SDR → planilha do SDR; liderança sem SDR ("Toda a equipe") → planilha da equipe (5B);
  quem atua como SDR (SDR, e SDR e Closer do NPAC-90) → a própria; só Closer → 403.
- **Os números são os da tela.** Resumo, perfis, origem, realizadas, no-show e valor por reunião saem das mesmas
  consultas de `reports.service.ts` (`baseCtes`/`metricsSql`/`people`, com o NPAC-83: só a 1ª realizada do lead conta,
  no dia da reunião); vendas do SDR = `sdrSales` (3A: a que ele marcou; registrada sem marcação conta no dia da venda);
  renda extra = `sdrSaleBonus`. A busca não muda (`reports-legacy.ts` segue travando).
- **R$ de venda só para a liderança** (regra de 04/11): bloco 6 e faturamento por closer não saem para quem não é
  liderança. Ganhos do SDR (reunião + renda extra) saem para ele.
- Indicador sem dado: "Sem dados no período" (nunca um número inventado). Produtos: todos os ativos, mesmo com 0;
  inativo só se teve venda.

## Desenho da planilha

**Aba "Relatório" (uma por SDR):** título "Relatório do SDR — <nome>", "Período: DD/MM/AAAA a DD/MM/AAAA", "Gerado em
… por …".

1. **Resumo geral:** leads recebidos, agendamentos, reuniões realizadas, vendas, no-shows, comparecimento (%).
2. **Ganhos do período** (o que pagar): reuniões realizadas por perfil × valor (P0 R$ 9, P1 R$ 7, P2 R$ 5, Descobrindo
   R$ 0) + renda extra das vendas = **total a receber**.
3. **Leads por perfil** (1A): P0, P1, P2, Descobrindo renda: quantidade e %; total.
4. **Origem dos agendamentos:** Direto, Follow-up: quantidade e %; total.
5. **Reuniões e comparecimento:** agendamentos, realizadas, no-shows, remarcações, cancelamentos, pendentes,
   comparecimento (%), no-show (%).
6. **Vendas por produto** (3A): produto, vendas, %, já registradas pelo closer; total.
7. **Resumo financeiro** (só liderança): faturamento contratado, recebido no período, ticket médio, descontos
   (preço de tabela da época − valor fechado, `deals.catalog_price_cents`), vendas registradas, vendas estornadas.
8. **Desempenho por closer:** agendamentos, realizadas, no-shows, vendas, conversão (vendas ÷ realizadas),
   faturamento (só liderança); total.
9. **Conversão por perfil** (2A): dos leads recebidos no período, quantos agendaram, fizeram a reunião e compraram,
   até o dia da exportação, com %.
10. Rodapé com as regras do valor (por reunião e renda extra).

**Aba "Conferência dos ganhos" (4A):** cada reunião do período (dia, lead, perfil, closer, resultado, entra no valor?,
motivo, R$) e cada venda marcada (dia, lead, produto, closer, registrada pelo closer?, situação, R$), mais as vendas
registradas sem marcação (não geram renda extra). Totais iguais aos do bloco 2.

**Planilha da equipe (5B):** aba "Equipe" (uma linha por SDR: leads, agendamentos, realizadas, no-shows,
comparecimento, vendas, valor das reuniões, renda extra, total a receber; total geral) + uma aba "Relatório" por SDR +
uma "Conferência dos ganhos" com a coluna SDR. Entram os SDRs ativos e quem saiu mas teve movimento no período.

## Partes

| # | Parte | Status |
|---|---|---|
| 1 | Dados por SDR (`api/finance/sdr-report.ts`) com testes de consistência contra `/reports/search` | ✅ 01/12 |
| 2 | Excel (`api/finance/sdr-report-xlsx.ts`), SDR e equipe, testes lendo o arquivo de volta | ✅ 01/12 (`api/test/relatorio-sdr.e2e.test.ts`, 10 casos; `CAPTURAS=<pasta>` grava as planilhas) |
| 3 | Botão em Relatórios ("Exportar relatório do SDR/da equipe/meu relatório (Excel)"), novidade, `CLAUDE.md`, e2e | ✅ 01/12 (`e2e/relatorio-sdr.spec.ts`, 3 casos) |
| 4 | Conferir a planilha aberta de verdade, PR na `release/v0.31`, ITODEV por cargo | 🚧 Excel conferido 01/12 (SDR e equipe) |

## Decisões nossas (a conferir com o Gabriel)

- Conversão por perfil é por **turma**: os leads recebidos no período e o que aconteceu com eles até a exportação.
- Cancelamentos = reuniões canceladas no período; pendentes = agendadas no período ainda sem resultado.
- Perfil usado no valor da reunião = o atual do lead (regra de hoje do relatório).
