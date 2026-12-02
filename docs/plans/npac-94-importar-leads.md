# NPAC-94 — Importar leads em lote

Pedido do Igor (01/12/2026, WhatsApp): "importar leads, com as informações que eu tiver… o mais importante nome e
telefone apenas, depois os dados o sdr acrescenta na ficha do lead". Detalhe em `docs/pedidos/caixa.md` (local).

**Status:** 🚧 partes 1 a 6 prontas (01/12); falta PR, CI e ITODEV. Respostas do Igor: **1C, 2A (CSV ou modelo Excel), 3A, 4A, 5A, 6B**.

## O que já está decidido (regras de hoje, não mudam)

- O lead importado segue o cadastro (`leadCreateSchema`): nome 2–120, telefone **ou** Instagram, e-mail opcional,
  descrição = "Resumo / dor principal" (até 5.000). Sem renda = "Descobrindo renda" em Criando Relacionamento (NPAC-86).
- Telefone, Instagram ou e-mail que já está no CRM: a resposta não diz de quem é (`lead_contact_taken`).
- Contato nunca em log, URL ou auditoria; auditoria só com contagens.
- O closer não cadastra lead (`lead:create`).

## Perguntas ao Igor (01/12)

1. Quem importa e de quem fica o lead (só liderança com um SDR / só liderança dividindo / liderança e o SDR para si).
2. Planilha, colar lista ou as duas.
3. Origem: uma para a lista toda, coluna na planilha ou sem origem.
4. Telefone que já existe: pula e avisa, ou completa o lead que existe.
5. Entram no Hoje do SDR ou ficam sem data.
6. A lista pode trazer a renda.

Sugestão nossa: 1C, 2C, 3A, 4A, 5B, 6B.

## Partes

| # | Parte | Depende de | Status |
|---|---|---|---|
| 1 | Leitura da lista (`sh/leads-importacao.ts`, `@npac/shared/leads-importacao`): CSV com vírgula, ponto e vírgula ou tab (células copiadas da planilha), títulos reconhecidos, sem títulos = A Nome e B Telefone, validação por linha, repetidos na própria lista, limite de 2.000 linhas. Leitor CSV comum `sh/csv-ler.ts` (o do cronograma passou a usá-lo) | — | ✅ 01/12 (`shared/test/leads-importacao.test.ts`, 21 casos) |
| 2 | Prévia na API `POST /leads/import/preview { texto }` (`api/leads/lead-import.*`): lê a lista e marca cada linha como nova, já no CRM ou com erro (uma consulta só ao `lead_contact_taken`); descrição cortada em 140 letras na prévia; corpo até 6 MB (`app.setup.ts`) | permissão (1) | ✅ 01/12 com `lead:create` provisório (`api/test/importar-leads.e2e.test.ts`, 6 casos) |
| 3 | Importar `POST /leads/import`: refaz a prévia na transação, advisory lock por contato, insere os novos com `lead.imported` na timeline (0101: não gera aviso), próximo contato 23:59 de hoje (Hoje), auditoria `lead.import` com contagens; coluna Renda (`lerRenda`) | — | ✅ 01/12 |
| 4 | Tela `/leads/importar` (3 passos) + botão "Importar" em Leads, montado no servidor (o JS de `/leads` ficou logo abaixo dos 150 KB) | — | ✅ 01/12 (capturas 375/768/1024/1440) |
| 5 | `.xlsx` → texto na API (`POST /leads/import/planilha`) e "Baixar modelo" (`GET /leads/import/modelo`, renda em lista) | — | ✅ 01/12 |
| 6 | Novidade na janela "O que mudou", `CLAUDE.md`, e2e por cargo (`e2e/importar-leads.spec.ts`: SDR, Head, closer) | — | ✅ 01/12 |

## Decisões nossas (a conferir)

- Próximo contato às 23:59 do dia da importação: o lead fica no Hoje o dia todo; no dia seguinte, em Atrasados.
- Renda abaixo de R$ 5 mil é erro na linha (a mesma regra do formulário do Google).
- Telefone ou Instagram basta, como no cadastro.

## Suposição

Até 2.000 linhas por vez (limite da leitura); mais que isso, dividir o arquivo.
