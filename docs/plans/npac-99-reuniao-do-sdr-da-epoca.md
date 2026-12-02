# NPAC-99: a reunião fica com o SDR da época quando o lead muda de dono

**Origem:** Igor pelo Gabriel, 02/12/2026, "2B": quando os leads de um SDR passam para outra pessoa, as reuniões
"continuam com o SDR da época". Dúvida levantada pela auditoria da v0.33 (achado P2).
**Estado:** ✅ código pronto na branch `feat/NPAC-99-reuniao-do-sdr-da-epoca` (02/12/2026, migration 0107), para a
`release/v0.33`. Falta conferir no ITODEV com um login por cargo.

## O que muda para quem usa

Exemplo: o Ale fez uma reunião P1 em novembro (R$ 7). Em dezembro os leads dele passam para outra pessoa.

| | Hoje | Depois |
|---|---|---|
| Novembro do Ale | perde a reunião e os R$ 7 | continua com a reunião e os R$ 7 |
| Novembro de quem recebeu | ganha a reunião e os R$ 7 (ou R$ 0, se foi o closer dela) | nada muda |
| Reunião futura do lead | do novo dono | do novo dono |

As vendas já funcionam assim: a venda registrada (`deals.sdr_id`) e a marcada (`sdr_sale_marks.sdr_id`) guardam o SDR do
dia. Só a reunião segue o dono atual do lead (`leads.sdr_id`).

## Regras

- R1. A reunião guarda o SDR dela em `meetings.sdr_id`, gravado pelo banco na criação (dono do lead naquele momento).
- R2. Quando o lead muda de dono, as reuniões **que já aconteceram ou já têm resultado** ficam com o SDR antigo. As futuras
  sem resultado passam para o novo. Vale para a transferência em massa (Admin) e para a troca do responsável num lead.
- R3. Reunião antiga sem resultado remarcada para o futuro depois da troca passa para o dono atual.
- R4. Usam o SDR da reunião: A pagar, contagens de reunião por SDR (marcadas, feitas, no-show, remarcadas), % e ganhos por
  SDR do Painel, Dashboard, Relatórios, CSV e Excel. "Leads novos" continua no dono atual do lead.
- R5. O SDR que foi o closer da própria reunião (NPAC-98) compara o closer com o **SDR da reunião**, não com o dono atual.
- R6. "Só a primeira reunião realizada do lead conta" não muda (1A).

## Suposições (corrigir se não for isso)

- S1. Quem perdeu o lead e continua na equipe segue vendo no próprio Dashboard o valor e a contagem das reuniões dele,
  **sem o nome nem o contato do lead**, que saiu do acesso dele. No Excel a linha sai como "um lead fora do seu acesso".
- S2. Trocas de dono feitas antes desta versão: as reuniões antigas ficam com o dono de hoje. Dá para recuperar só as da
  transferência em massa, porque a auditoria guarda de quem para quem; a troca num lead só não guarda o dono anterior.
  Antes de escrever isso, contar em produção quantas trocas já houve: se for zero, não há o que recuperar.

## Onde mexe

- Banco: migration nova (`meetings.sdr_id`, preenchimento, gatilhos em `meetings` e em `leads` na troca de `sdr_id`, coluna
  fora do alcance de escrita do `npac_app`). `meetings` é tabela do canal ao vivo: ver "Migration que grava numa tabela do
  canal ao vivo" no `CLAUDE.md`.
- Leitura sob a RLS para a S1: o SDR antigo não vê mais o lead. Função que devolve só data, resultado e valor das reuniões
  dele, no formato das políticas sem função por linha.
- API: `reports.service.ts` (`scope`, `calls`, `meetingValue`, `proprioLead`, Por SDR), `painel.ts`, `sdr-report.ts`.
- Lembretes, agenda, Hoje e avisos continuam pelo dono atual do lead: não mudam.

## Como ficou (02/12/2026)

- `meetings.sdr_id` por dois gatilhos; a cancelada também fica com o SDR antigo (o Excel conta "Canceladas" pelo dia).
- O filtro de SDR da liderança perdia a **venda** do lead que mudou de dono, embora `deals.sdr_id` guardasse o SDR do dia.
  Corrigido junto, senão o mês fechado mudaria em Relatórios, CSV e Excel. O próprio SDR antigo também segue vendo a
  contagem das vendas dele (sem R$, como sempre).
- A reunião futura vai para o novo dono (R2). Por isso "Agendamentos", que conta pelo dia em que a reunião foi **marcada**,
  pode diminuir no mês do SDR antigo e aumentar no do novo: só para reunião que ainda ia acontecer no dia da troca.
- Com filtro de perfil, origem, etapa ou produto, a tela do SDR antigo não conta os leads que saíram do acesso dele.
- S2 sem recuperação: as reuniões de antes ficam com o dono de hoje. **Resolvido em 02/12/2026**: leitura em
  produção, só contagens, deu 0 leads com troca de SDR, 0 transferências em massa e 0 reuniões com resultado anteriores a
  uma troca; o preenchimento com o dono de hoje fica certo para todas. Vale para esse dia: se alguém trocar o dono de um
  lead antes do deploy, as reuniões daquele lead nascem com o dono novo.

## Velocidade (02/12/2026, depois do #254)

- O #254 deixou lenta toda consulta de relatório com filtro de SDR (busca da liderança: 82 ms → 4,2 s com 11.651 reuniões;
  Excel da equipe: 0,6 s → 14,3 s). Causa: a junção de `reunioes` com a CTE `first_done` virava laço, porque o Postgres
  esperava 1 reunião depois do filtro e achava milhares (25 milhões de comparações por consulta).
- Conserto: `reunioes` traz a coluna `primeira`, por `row_number()`, numa passada só. Busca com filtro: 118 ms. Respostas
  idênticas às do #254 em todos os cargos, com e sem leads trocados.
- Fica como estava, de antes do NPAC-99: a busca com **filtro de closer** leva ~5 s nesse volume (o `exists … or exists` de
  `filtrosDoLead`).

## Pronto quando

- Testes: transferência em massa e troca num lead só; reunião passada, futura e passada sem resultado; mês fechado igual
  antes e depois da troca em Dashboard, Relatórios, CSV, Excel e Painel; próprio closer (R5); SDR antigo ativo e desativado;
  SDR antigo não recebe nome nem contato do lead.
- `CLAUDE.md` e novidades no mesmo PR. Conferido no ITODEV com um login por cargo.
