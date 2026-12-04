---
paths:
  - 'apps/api/src/mentoria/cronograma*'
  - 'apps/api/src/mentoria/ciclos*'
  - 'apps/api/src/mentoria/importacao/cronograma*'
  - 'apps/api/test/mentoria-v2-cronograma*'
  - 'apps/web/components/acompanhamento/cronograma*'
  - 'apps/web/components/acompanhamento/importar-cronograma*'
  - 'apps/web/components/acompanhamento/pme-atual*'
  - 'apps/web/e2e/*cronograma*'
  - 'packages/shared/src/mentoria/cronograma*'
  - 'packages/shared/test/cronograma*'
  - 'packages/db/test/mentoria-cronograma*'
---

# Acompanhamento: cronograma do PME

- **Cronograma do PME** (NPAC-60, Eduarda 24/11/2026: "1A, 2B, 3A, 4A"; desenho
  `docs/superpowers/specs/2026-11-24-cronograma-design.md`, plano `docs/plans/npac-60-cronograma.md`, protótipo
  `docs/acompanhamento/prototipo/cronograma/`). A planilha "CRONOGRAMA" (experiências, desafios, filmes, livros e EAP de
  cada PME) passa a morar no sistema. **Fase 1 (banco e API, 0091) pronta; telas (fase 2) e importação (fase 3) depois.**
  Banco de itens `mentoria_cronograma_itens` (texto claro, único por bloco pelo `texto_norm` = `normalizarItem` do
  shared, sem DELETE: esconder = `ativo = false`): só a Admin escreve; lêem Admin, Acompanhamento e Operação. Cada item
  escolhido no envio vira **tarefa de origem `PME`** do ciclo (`cronograma_bloco`, `cronograma_item_id`; nulo = "só desta
  pessoa"; CHECK origem PME ⇔ bloco; único por ciclo e item; o gatilho põe o bloco do item), texto cifrado como as extras,
  prazo do ciclo, ordem extras → cronograma → encerramento, e entra na % do PME. A **Operação cria** (política
  `mentoria_tarefas_criar`: PME pela área `PME`); **marcar** segue `mentoria_edita_tarefa` (Admin e Acompanhamento).
  `mentoria_cronograma_anteriores` = o que veio da planilha e não virou tarefa (`RECEBIDO`, `NAO_FEZ`, `JA_TINHA` sem
  número, `PLANEJADO` com número; `tarefa_id` quando o planejado sai num envio, pelo gatilho
  `mentoria_tarefa_cronograma_planejado`); o npac_app só lê (a importação da fase 3 grava por função). **Já recebido**
  (`mentoria_cronograma_recebidos(inscricao)`, SECURITY INVOKER, sob a RLS de quem chama): tarefas PME com item e linhas
  da planilha desta inscrição e das outras com **WhatsApp ou e-mail igual** (índice cego, C7: RDV → 2M não repete);
  `PLANEJADO` da própria não conta (reservado ao PME dele). Regras puras em `sh/mentoria/cronograma.ts` (`BLOCOS`,
  `MODELO_PME` 3 EAP/1/1/2/1, `sugerirItens`, `jaRecebido`, `motivoJaRecebido`, `semCronograma`). API
  (`api/mentoria/cronograma.controller.ts` + `prepararCronograma`/`inserirCronograma` em `ciclos.service.ts`):
  `POST inscricoes/:id/ciclos` aceita `cronograma: [{ itemId? | texto?, bloco }]` (até 20; repetido 409 "Esse item já foi
  do 2º PME"/"…do RDV"/"Esse item já está neste PME", escondido 400; histórico `pme.enviado` com o campo `cronograma`);
  `GET inscricoes/:id/cronograma` (banco, recebidos, próximo número, sugestão do modelo, `semCronograma`, `podeEscolher`);
  `POST ciclos/:id/cronograma` (ciclo aberto, `pme.cronograma_incluido` com os blocos); `DELETE tarefas/:id/cronograma`
  `{ version }` (204; `mentoria_cronograma_remover`: só pendente, sem comprovante, ciclo aberto; `pme.cronograma_removido`);
  banco só Admin: `GET/POST cronograma/itens`, `PATCH cronograma/itens/:id` (`envios` = tarefas que usam; texto repetido
  409 "Esse item já está no banco"). Ficha: `pode.verCronograma`. **A Especialista recebe 404 em tudo** e não vê as
  tarefas PME. **Fila e push não cobram item** (`COBRANCA` ignora `origem = 'PME'`, C10; o atraso segue no
  `PME_ATRASADO`). Testes: `shared/test/cronograma.test.ts`, `db/test/mentoria-cronograma.test.ts`, `fila-equivalencia`
  (bloco NPAC-60), `rls-por-consulta`, `api/test/mentoria-v2-cronograma.e2e.test.ts`. O CSV real da planilha nunca entra
  no repositório nem em ferramenta. **Telas (fase 2, 26/11/2026, protótipo v2):** peças comuns em
  `components/acompanhamento/cronograma-ui.tsx` (ícone por bloco, título/link do EAP por `partesItem`, `TagResultado`); CSS
  `.cr-*` no fim de `modulo.css`. Configurações → **Cronograma** (aba depois de PMEs, só Admin; `cronograma-banco.tsx`:
  seletor `.seg` dos 5 blocos, busca por `normalizarItem`, "Novo <bloco>", lista `.pl-lista` com "N envios"/"Nunca
  enviado"/"Escondido · N envios", tocar abre a janela com texto e Esconder/Mostrar). **Janela "Enviar o Nº PME"**
  (`cronograma-envio.tsx`, por `next/dynamic`; modo `envio` ou `incluir` = "Montar o cronograma" do ciclo aberto sem itens):
  carrega `GET …/cronograma`, vem com a sugestão, lista por bloco com "N de M", rodapé preso; tocar no item abre a troca
  (`cronograma-troca.tsx`): ≥ 768 px caixa suspensa presa ao item, busca primeiro, setas e Enter; < 768 px tela própria com
  "Voltar". "Já recebeu" vem apagado com onde ("1º PME", "RDV", "Já tinha"); "Escrever só para ele" = item sem banco.
  Abre pelo card da ficha (sem `pode.verCronograma`, a janela antiga) e pela Fila `ENVIAR_PME` ("Registrar envio" deixou
  de ser um clique). Card "PME atual": extras → grupo "Cronograma deste PME · N de M feitos" → encerramento; o comprovante
  das tarefas do cronograma só em Feita/Parcial. Aba **Cronograma** da ficha (depois de Evolução, `pode.verCronograma`,
  `cronograma-aba.tsx`; `?aba=cronograma` de quem não vê cai na Jornada): grupos por PME do sistema, "antes do sistema ·
  da planilha" (EAP recolhido em "e mais N EAP"), "No <mentoria> · outra inscrição" e "Já tinha antes", filtro por bloco.
  No módulo o `.btn` tem 38 px; nas telas do cronograma, 44 px no toque. e2e `acompanhamento-cronograma-banco|envio|aba.spec.ts`,
  `mobile-layout-cronograma.spec.ts`; capturas `CAPTURAS=<pasta> … e2e/capturas-cronograma.spec.ts`. A janela de envio
  troca o botão "Registrar envio" por "Enviar o Nº PME" (e2e antigos atualizados).
  **Importação da planilha (fase 3, 26/11/2026; desenho §8, C8, C13–C15):** Configurações → Importação, card "Planilha do
  cronograma" depois do da carteira (`components/acompanhamento/importar-cronograma.tsx`, 3 passos Arquivo → Revisar colunas
  → Importar), só a Admin. A tela manda o CSV como texto para `POST mentoria/cronograma/importar/previa` e `…/importar`
  (`api/mentoria/importacao/cronograma-importacao.*`, `@SoAdmin`, 404 aos demais; rota no formato do limite de 25 MB;
  `{ csv ≤ 5 MB, arquivo?, decisoes?: { <coluna A=0>: inscrição | 'IGNORAR' } }`); `.xlsx`/zip → 400 "Baixe a aba
  CRONOGRAMA em CSV". Leitura e casamento puros em `sh/mentoria/cronograma-planilha.ts` (`lerCsv` RFC 4180 com BOM,
  `lerCronograma`: bloco muda na linha-título da coluna B com a C repetindo um nome, "Column N" ou vazia; item = coluna B com
  texto e A vazia/número/"Column N", o modelo do fim fica de fora; célula `lerCelula`: "Nº mês" 1–12 com as variações,
  "já leu/leram/viram…" = `JA_TINHA`, "não fez/concluiu/fizeram" = `NAO_FEZ`, o resto contado por motivo sem o texto;
  item repetido e coluna repetida juntam no menor mês, `marcaPrimeiro`; `casarColunas`: pessoa da coluna = o cabeçalho de
  cima, casal "A e B"/"A/B" só com CASAL pelas duas pessoas, **liga sozinha só com uma candidata**, RDV e 2M da mesma pessoa
  = dúvida; `dicaDaDuvida` = a dica azul). Plano (mesmo na prévia e na importação, refeito dentro da transação com advisory
  lock): fichas não anonimizadas; **C8** com ciclo aberto Nº N: mês N vira tarefa PME pendente desse ciclo
  (`inserirCronograma`), mês < N `RECEBIDO`, mês > N `PLANEJADO`; sem ciclo aberto tudo `RECEBIDO`; **só acrescenta** (item
  que a ficha já tem como tarefa ou linha fica como está; itens novos no fim do bloco, na ordem do arquivo). As linhas da
  planilha entram por `mentoria_cronograma_importar(inscricao, itens[], numeros[], resultados[])` (0093, SECURITY DEFINER,
  só `mentoria_admin()`, `ON CONFLICT DO NOTHING`; o npac_app segue sem INSERT na tabela). Sem histórico por inscrição;
  auditoria `mentoria.cronograma_importado` só com as contagens. Fixture fictícia `packages/shared/test/fixtures/cronograma-ficticio.csv`
  (gerada com a forma do arquivo real; o real nunca entra). Testes: `shared/test/cronograma-planilha.test.ts`,
  `db/test/mentoria-cronograma.test.ts` (bloco 0093), `api/test/mentoria-v2-cronograma-importacao.e2e.test.ts`,
  `e2e/acompanhamento-cronograma-importacao.spec.ts` (com `CAPTURAS=<pasta>`, as capturas dos passos 2 e 3).
