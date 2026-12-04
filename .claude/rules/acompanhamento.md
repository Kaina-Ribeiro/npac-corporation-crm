---
paths:
  - 'apps/api/src/mentoria/**'
  - 'apps/api/test/mentoria*'
  - 'apps/api/test/acompanhamento*'
  - 'apps/web/components/acompanhamento/**'
  - 'apps/web/app/*/acompanhamento/**'
  - 'apps/web/lib/acompanhamento*.ts'
  - 'apps/web/e2e/acompanhamento*'
  - 'packages/shared/src/mentoria/**'
  - 'packages/shared/src/schemas/mentoria.ts'
  - 'packages/shared/test/mentoria*'
  - 'packages/db/src/schema/mentoria.ts'
  - 'packages/db/src/seed-mentoria.ts'
  - 'packages/db/test/mentoria*'
  - 'packages/db/test/fila-equivalencia.test.ts'
  - 'apps/api/src/common/media/**'
  - 'apps/api/src/auth/all-roles.decorator.ts'
  - 'apps/web/e2e/mobile-layout-evolucao*'
---

# Acompanhamento (mentorados): base, acesso, PMEs, Fila e cobrança

- **Acompanhamento (mentorados), v2 em 5 partes** (plano `docs/superpowers/plans/2026-11-10-acompanhamento-v2-fase-1.md`, protótipo `docs/acompanhamento/prototipo/canvas/`):
  API `api/mentoria/*` (guarda 404 + MFA: `MentoriaController` em `mentoria.guard.ts`; perfil `perfil.guard.ts`,
  `perfis.*`; inscrição e ficha `inscricoes.*`, `ficha.service.ts`, `historico.ts`; mídia `midia.controller.ts`,
  `media-store.ts`, `media-sniff.ts` e `media-worker.ts` em `api/common/media` desde o NPAC-102 (`semMetadados`: foto sem EXIF/GPS; MP4/MOV com `udta`/`meta`/`uuid` virando `free`
  zerado, mesmo tamanho e posições, NPAC-57; PDF como veio); cifra `mentoria-crypto.ts`; onboarding e Caixa `onboarding.*`
  (regras puras `sh/mentoria/onboarding.ts`; CAIXA e IDR são derivadas, gatilhos da 0048); importação `importacao/*`, junção das
  fontes `sh/mentoria/importacao.ts`, planilha lida por título em `ler-planilha.ts`, CPF descartado ali; `importacao_chave` impede
  reimportar quem foi renomeado; reimportar só acrescenta, quem já está não muda; tela em Configurações > Importação, com
  atalho "Importar" no topo de Mentorados só para Admin, 18/11/2026); reuniões e contatos `reunioes.*`, `contatos.controller.ts` (0052: estados e
  remarcar/excluir no banco; IDR realizada → `data_idr`/início de Brasília + ATIVO + ações em `iniciarPelaIdr`;
  reunião realizada conclui a ação do mesmo `reuniao_tipo`; Especialista vê só inscrições/reuniões que conduz,
  nunca IDR; **gravação** NPAC-78, 0090: na reunião Realizada, card "Gravação" (`reuniao-gravacao.tsx`) com o link do
  Google Drive colado (`gravacao` no PATCH, cifrado com AAD, só arquivo do Drive por `idDoDrive` em `sh/drive.ts`,
  senão 400 "Cole o link da gravação no Google Drive") e o vídeo pela prévia do Drive num `<iframe>` (CSP `frame-src
https://drive.google.com` em `proxy.ts`); quem edita o registro cola, quem vê a reunião assiste; fora do CSV, histórico
  só com o nome do campo, a anonimização apaga; o vídeo não sobe para o sistema); Fila do dia `fila.*` (0053: `mentoria_fila(agora)` calcula na leitura, SECURITY INVOKER;
  0064: sem função por linha que releia tabela, porque cada uma reavalia a RLS (era 0,6–1 s); o mês da
  jornada e os dias parados repetem a conta de `mentoria_mes_jornada`/`mentoria_dias_pausados`: mudou
  uma delas, mude a Fila e `api/mentoria/contas-lista.ts`; `db/test/fila-equivalencia.test.ts` compara com a versão da 0053; quem vê cada item `sh/mentoria/fila.ts` `itemVisivel`; `mentoria_fila_feitos` conclui o que não tem estado;
  relógio `MENTORIA_CLOCK` em `relogio.ts`); mensagens-modelo `mensagens.controller.ts` + `sh/mentoria/mensagens.ts`
  (0054; `{nome}`/`{nomes}`, WhatsApp copia e abre `wa.me/<número>` sem texto); push da Fila `avisos.scheduler.ts`
  (0055: um timer, `mentoria_aviso_proximo`/`_reclamar`, `mentoria_avisos_enviados`; `AvisosRearme` no
  `MentoriaController` rearma depois de toda escrita do módulo); CSV `exportacao.controller.ts`; excluir,
  anonimizar e transferir carteira `carteira.controller.ts` (0056); **Fase 2** (cobrança, plano
  `docs/superpowers/plans/2026-11-11-acompanhamento-v2-fase-2.md`, spec `docs/superpowers/specs/2026-11-11-acompanhamento-v2-fase-2-design.md`),
  Parte 1 (0057): catálogo `mentoria_pmes` em Configurações > PMEs (`pmes.controller.ts`, só Admin; a migration traz o 1º e o 2º do PDF),
  ciclos e tarefas do ciclo `ciclos.*` + `sh/mentoria/pmes.ts`, card "PME atual" na Jornada (`components/acompanhamento/pme-atual.tsx`);
  Parte 2 (0058): metas `metas.*` + `sh/mentoria/metas.ts`, tarefas da reunião (`POST reunioes/:id/tarefas`, `DELETE tarefas/:id` em
  `ciclos.*`), cobrança e blocos do registro (`components/acompanhamento/tarefas-reuniao.tsx`, `metas.tsx`), % do PME em SQL
  (`mentoria_pct_tarefas`; barra por meta); 0059 tira a segunda chance do status do ciclo;
  Parte 3 (0069): check-ins `checkins.*`, semáforo (`mentoria_semaforo`, histórico gravado pelo `avisos.scheduler.ts`), rótulos
  `sh/mentoria/semaforo.ts`, tela `components/acompanhamento/semaforo.tsx`, colunas e filtro em `mentorados-lista.tsx`;
  Parte 4 (0070): itens novos da Fila (`mentoria_fila`, `fila.service.ts`, degraus em `sh/mentoria/fila.ts`), contato do degrau
  (`reunioes.service.ts`), aba 7 `pmes-ciclos.controller.ts` + `web/app/(app)/acompanhamento/pmes`, `components/acompanhamento/pmes-ciclos.tsx`;
  **Evolução** (NPAC-57, 22/11/2026, spec `docs/superpowers/specs/2026-11-21-aba-evolucao-design.md`, plano
  `docs/plans/npac-57-aba-evolucao.md`, opção A): aba da ficha com cartões antes → hoje, Momento inicial (do diagnóstico
  da aba Pessoas, NPAC-76) × Momento atual com foto e tópicos, Pontos de partida dos 4 pilares, Conquistas e "Baixar PDF". Banco 0076:
  `mentoria_evolucao` (uma por inscrição, textos cifrados com AAD, `version`; `atual_atualizado_em/por` gravados pelo gatilho
  `mentoria_evolucao_guarda`) e `mentoria_conquistas` (sem UPDATE; sai só por `mentoria_conquista_excluir`), área `EVOLUCAO`
  em `mentoria_edita`. Veem e baixam o PDF Admin, Acompanhamento ("só a carteira": a carteira) e Operação
  (`mentoria_ve_evolucao`; leitura por `mentoria_ids_carteira()`, nunca `_visiveis`); editam Admin e Acompanhamento; a
  **Especialista recebe 404** (aba, rotas e PDF). API `evolucao.controller.ts` + `evolucao.service.ts` (`GET` e
  `PUT inscricoes/:id/evolucao` com `version`, `POST inscricoes/:id/conquistas`, `DELETE conquistas/:id`; histórico só com nomes
  de campo); fotos pelo `midia.controller.ts` com os donos `evolucao-inicial`, `evolucao-atual` (dono = inscrição, uma foto
  por momento) e `conquista`, conferidos no banco por `mentoria_midia_do_dono` (mídia de outro registro, 22023). **Cópia do
  legado ao subir e depois de cada importação** (`evolucao-legado.ts`, 2A; `ImportacaoService.importar` chama
  `copiarDepoisDeImportar` após o commit, sem lançar, pois em prod a importação veio depois do deploy): uma instância por vez (advisory lock), percorre `mentoria_legado` pelas funções
  SECURITY DEFINER `mentoria_evolucao_legado_pendentes`/`_gravar`, que só rodam sem sessão (`app_user_id() IS NULL`; pedido
  logado recebe 42501); nunca sobrescreve campo escrito nem duplica conquista, marca `legado_copiado_em`, **não grava
  histórico** e loga só "evolução: N inscrições copiadas do legado" (ilegível: só o id, fica pendente). Excluir e anonimizar
  a inscrição levam evolução, conquistas e mídias; nada da evolução no CSV. Tela `components/acompanhamento/evolucao*.tsx`
  (fila de salvamento `evolucao:<id>`; grades por container query `.evs`, não pela largura da tela); regras puras
  `sh/mentoria/evolucao.ts`. **PDF pela impressão do navegador**: rota `app/(impressao)/acompanhamento/ficha/[id]/evolucao/pdf/`
  (grupo fora da casca do app, CSS `evolucao-pdf.css`, A4 com `@page { margin: 0 }`, `imprimir-ao-abrir.tsx`). e2e
  `acompanhamento-evolucao.spec.ts`, `mobile-layout-evolucao.spec.ts`; capturas `CAPTURAS=<pasta> … e2e/capturas-evolucao.spec.ts`
  · banco `db/src/schema/mentoria.ts`
  - 0044–0045 (`mentoria_perfil()`, `mentoria_admin()`, `mentoria_ve()`, `mentoria_edita()`, funções `mentoria_*`) ·
    seed `db/src/seed-mentoria.ts` · lógica pura `sh/mentoria/*` (cliente: `@npac/shared/mentoria`, sem zod) ·
    telas `web/app/(app)/acompanhamento/*` (`fila` é a entrada, `mentorados`, `mentorados/nova`, `ficha/[id]`, `onboarding` = Dashboard, `configuracoes`, `mais`,
    `reunioes`, `reunioes/[id]`, `reunioes/nova`, `em-breve/[aba]`), `web/components/acompanhamento/*`, CSS só do módulo sob `.ac` em `acompanhamento/modulo.css`,
    fila de salvamento `sh/mentoria/field-queue.ts` + `web/lib/acompanhamento-saver.ts`, perfil no servidor
    `web/lib/acompanhamento.ts` (`lerEu`) · backup cifrado `infra/backup/*` (age)

- **Próximo no Acompanhamento** (Gabriel, 19/11/2026): a gestão vem antes da área do mentorado, que fica por último.
  Bloco 1 (NPAC-56, venda vira mentorado + cargo Envios e aba Envios físicos): spec
  `docs/superpowers/specs/2026-11-19-acompanhamento-gestao-bloco-1-design.md`, plano `docs/plans/acompanhamento-gestao-bloco-1.md`.
  O Acompanhamento mexe no comercial quando precisar (G1, 19/11/2026). Partes 1 e 2 prontas (22 e 23/11/2026).
  Bloco 2 (NPAC-79, Renovações): spec `docs/superpowers/specs/2026-11-26-renovacoes-design.md`, plano
  `docs/plans/npac-79-renovacoes.md`. Partes 1 (banco e API) e 2 (telas) prontas (26/11/2026); Parte 3 (PMEs do 2º
  ano) espera a Duda.

- **Acompanhamento** (`ACOMPANHAMENTO`, 04/11/2026): só o módulo de mentorados; dentro dele, o **perfil**
  (`mentoria_perfis`: Acompanhamento, Operação, Especialista, Mentor, Envios) e o selo de Admin decidem o resto, por RLS
  (`mentoria_ve`, `mentoria_edita`; Diretoria é Admin sem linha). Cargo sem perfil vê "Peça ao Admin" e Mentor vê
  "Seu painel chega em breve", sem menu (`components/acompanhamento/sem-acesso.tsx`, no layout de `(app)`); API 404 em tudo menos
  `mentoria/eu`. MFA obrigatório nas rotas `mentoria/*` para quem usa o módulo (Diretoria ou vínculo no Acompanhamento), 404 para os demais. O cargo não vê nada do comercial
  (05/11/2026): `PermissionsGuard` dá 404 em toda rota sem `@AllRoles()` (`api/auth/all-roles.decorator.ts`;
  hoje `me`, `events`, `push` e o módulo), e o web mostra só as abas do módulo (`hasCommercialAccess`,
  sidebar/Ctrl+K/Mais/rodapé). Telas comerciais ficam em `web/app/(app)/(comercial)/`, cujo layout
  manda o cargo ao módulo com carga completa (o layout de `(app)` não roda na navegação do
  navegador; redirect do servidor ali deixava o módulo em branco). Entrada única: login, troca de
  senha e MFA vão para `/`, que escolhe o destino pelo cargo; a tela do Acompanhamento manda para
  `/?area=acompanhamento`, que leva ao módulo quem o vê (Diretoria cai na Fila) e os demais à tela do cargo. Rota nova que o cargo use leva
  `@AllRoles()`; o teste `acompanhamento-sem-comercial` varre todas. Texto sensível cifrado com AAD
  (`MENTORADO_ENCRYPTION_KEY`); mídia fora do banco em `MEDIA_DIR`; sem DELETE para `npac_app`
  (exclusão só pelas funções, que enfileiram a mídia). Push (D12, 11/11/2026): `PushController` tem `@AllRoles()`
  e o link "Avisos neste aparelho" aparece para o cargo; o push da Fila não leva nome (`AVISO_PAYLOAD`), vai a
  quem responde pelo item ou a todos do perfil, um por pessoa a cada disparo; pausado, cancelado e o que veio antes
  do sistema não avisam. Fila: só ONBOARDING e ATIVO; "hoje" e 8h de Brasília; responsável desativado ou sem
  perfil cai no perfil (`mentoria_perfil_de`). Responsável pela inscrição (11/11/2026): só perfil Acompanhamento
  ativo, como quem recebe carteira (400 no cadastro e na troca); `GET mentoria/responsaveis` traz também quem saiu
  e ainda responde por inscrições (`elegivel`, `ativo`, `carteira`), para a ficha mostrar, o filtro achar e o
  Admin transferir. CSV do módulo: Admin e perfil Acompanhamento, auditado
  (`mentoria.csv`), contato só para Admin, nunca dor, sonho, meta, anotações ou textos de reunião. Excluir e
  anonimizar (LGPD) só Admin, pela ficha; anonimizar mantém inscrição, reuniões e ações para as contagens.
  **Excluir contato e anotação** (NPAC-70, Duda 24/11/2026, "1A, 2C"): só a Admin do módulo e a Diretoria, pelo
  "Excluir" de cada item na ficha > Histórico (janelinha de confirmação). `DELETE mentoria/contatos/:id` e
  `DELETE mentoria/anotacoes/:id` (`@SoAdmin`, demais 404) chamam `mentoria_contato_excluir`/`mentoria_anotacao_excluir`
  (0084, SECURITY DEFINER; o `npac_app` segue sem DELETE nas duas tabelas), que gravam `contato.excluido`/
  `anotacao.excluida` no histórico, sem o texto. Contato excluído sai do "último contato" e, se fechava um degrau
  do "PME atrasado", o item volta à Fila. Testes: `db/test/mentoria-excluir-registro.test.ts`,
  `api/test/mentoria-v2-excluir-registro.e2e.test.ts`, `e2e/acompanhamento-excluir-registro.spec.ts`.
  Salvar ao sair do campo: em 409 a fila reaplica se o outro não mexeu naquele campo; se mexeu, avisa e mantém o dele (`resolverConflito`).
  Datas (18/11/2026, print da Eduarda): campo de data do módulo leva `min={DATA_MIN}`/`max={DATA_MAX}` (`sh/mentoria/datas.ts`,
  1900 a 2999, a faixa da API); sem eles o Chrome aceita ano "25" (0025) ou de 6 dígitos e a API recusava. `CampoPr` de data
  confere antes de enviar (`DATA` em `campo.tsx`, aviso `AVISO_DATA`); no cadastro o aviso de erro sai quando a pessoa mexe num campo.
  e2e `e2e/acompanhamento-datas.spec.ts`.
  **PMEs e ciclos** (Fase 2, Parte 1, 11/11/2026): cada PME dura 30 dias do envio (`prazo` e `data_cobranca` são colunas
  geradas); o envio (`POST inscricoes/:id/ciclos`, Admin, Acompanhamento e Operação, área `PME` de `mentoria_edita`) cria o
  ciclo do número seguinte (1 a 12) com uma tarefa EXTRA por atividade do catálogo e uma ENCERRAMENTO (texto cifrado; sem texto
  no catálogo, "Encerramento do Nº PME"); só ATIVO, antes do término; ciclo aberto vira `nao_concluido_em`; o 1º preenche
  `pme1_enviado_em`, e o "Enviado" do 1º PME na Fila também abre o ciclo 1. Status derivado em `mentoria_ciclo_status(concluido,
nao_concluido, prazo, hoje)`: aberto = em andamento com "N dias de atraso" (do `MENTORIA_CLOCK`); não concluído só com o
  seguinte enviado. Encerramento FEITA fecha o ciclo por gatilho; voltar reabre (recusa se o seguinte já saiu). Ciclo anterior ao sistema
  (`ciclos/anterior`) sem tarefas, fecha à mão (área `TAREFA`). Marcar tarefa (resultado, motivo só em parcial/não feita,
  comprovante foto/vídeo/PDF em `tarefa-comprovante/:id/midia`): Admin e Acompanhamento; Especialista só as REUNIAO das próprias
  reuniões (`mentoria_ve_tarefa`/`mentoria_edita_tarefa`); Operação envia mas não marca. Até 3 tarefas por reunião (gatilho, para a
  Parte 2). Pausa não estica o prazo do PME (pergunta aberta à Eduarda).
  **Metas e tarefas da reunião** (Fase 2, Parte 2, 12/11/2026): metas (`mentoria_metas`, casal ou de uma pessoa, pilar, alvo/atual
  `numeric`, unidade, prazo, descrição cifrada) leem Admin, Acompanhamento e Operação (`mentoria_ve_meta`); escrevem Admin e
  Acompanhamento (área `META`); a **Especialista não vê metas**. Meta nasce no ciclo aberto (se houver). Status da meta (E10,
  Parte 3): ATINGIDA, NAO_ATINGIDA ou nulo (sem marcação; sem "Em andamento"), nunca num %. **Sem exclusão de meta ou tarefa**
  (não está na spec; pendências no plano da Fase 2, Parte 2). Registro da reunião:
  "Cobrança da reunião anterior" (tarefas REUNIAO da última reunião REALIZADA antes desta, entre as que quem abre vê), "Tarefas da
  semana" (até 3, prazo obrigatório, meta opcional, entra no ciclo aberto) e "Metas definidas ou ajustadas"; os textos da Fase 1
  continuam. Só a tarefa REUNIAO muda texto, prazo e meta; reunião com tarefa/meta não se exclui (a FK apagaria as tarefas).
  Vínculos (ciclo, reunião, pessoa, meta) da mesma inscrição por gatilho. % do PME (E5, `mentoria_pct_tarefas`, `SECURITY
DEFINER`, a Especialista vê o número inteiro): só tarefas FEITA ÷ total do ciclo (PARCIAL não conta). Metas não viram número
  único (pendente com a Eduarda): cada meta com alvo tem a própria barra (`pct` na leitura); sem alvo (S4), nenhum %. Ficha >
  Jornada: card do PME (extras e encerramento + barra de tarefas), Tarefas (as da reunião por PME) e Metas.
  **Layout** (achados de design de 17/11, plano `docs/plans/achados-design-17-11.md`, Fase 2): meta é um resumo (descrição,
  pilar, prazo, barra); "Editar" abre os campos, uma meta por vez, e "Pronto" recarrega quando a fila de salvamento esvazia
  (`metas.tsx`). Plano > Esta semana: lista vazia vira uma linha e as Atrasadas ficam na coluna larga. Quem veio de antes do
  sistema não vê os seis passos do onboarding, só o aviso. Perfis tem títulos de coluna (o interruptor guarda o rótulo inteiro).
  **Check-in e semáforo** (Fase 2, Parte 3, 18/11/2026, spec E9–E16 e §5): check-in (`mentoria_checkins`) lançado na ficha por Admin
  e Acompanhamento (área `CHECKIN`), um por semana (segunda a domingo de Brasília; `semana` = coluna gerada do `enviado_em`);
  `respondeu` ⇔ `respondido_em`; avanço, o que travou e próximo passo cifrados; Operação lê; **a Especialista não vê check-in nem
  semáforo**. Semáforo só ATIVO, em SQL (`mentoria_semaforo_calc`, interna; `mentoria_semaforo(inscricao, dia)` para a API, nada
  para quem não é Admin/Acompanhamento/Operação): `CHECKIN_1/2` = a última/as 2 últimas semanas encerradas sem check-in
  respondido (enviado ou não); `TAREFA_1/2` = a última/as 2 últimas tarefas **da reunião** vencidas (prazo < hoje) NAO_FEITA ou
  PENDENTE; `PME_7/15` = atraso do ciclo aberto contado do prazo atual. Pior cor; sem motivo, verde. **Conta só da entrada no
  ar**: `mentoria_semaforo_inicio.desde` (a 0069 grava o dia em que roda, cada ambiente o seu); semanas válidas começam depois
  dele e do início da jornada; tarefas com prazo a partir dele; o atraso do PME conta de `greatest(prazo atual, desde)`. Testes
  mudam `desde` e restauram. Histórico (`mentoria_semaforo_historico`, só `mentoria_semaforo_gravar(hoje)`, idempotente): o
  `AvisosScheduler` grava em todo disparo e arma o timer também para a segunda 00:00 de Brasília. Sequência de semanas com
  check-in: `mentoria_sequencia_checkins`. **Segunda chance** (E15, E16): `PATCH ciclos/:id {segundaChanceAte}` (área
  `SEGUNDA_CHANCE`: Admin e Acompanhamento; o gatilho barra a Operação), só no ciclo aberto, depois do prazo e não antes de hoje
  (a tela sugere hoje + 7); status `SEGUNDA_CHANCE` ("Segunda chance até DD/MM") enquanto vale, depois "Em andamento" com o
  atraso do novo prazo; histórico `pme.segunda_chance`. Mentorados: PME atual, semáforo e % do PME, filtro por semáforo
  (lembrado). Amarelo do semáforo é token novo (`--tag-warn`, `--sem-amarelo` em `modulo.css`). Pendências no plano.
  **Fila da cobrança** (Fase 2, Parte 4, 18/11/2026, spec E17–E22 e §6; 0070): `COBRANCA` (`cobranca:<tarefa>`) = tarefa
  PENDENTE com prazo ≤ hoje (qualquer origem), do responsável pela inscrição ou, na reunião conduzida por Especialista ativa,
  dela; sai com o resultado; push às 8h do dia do prazo, só nele. `SEMAFORO` (`semaforo:<inscrição>:<segunda>`) = ATIVO em
  amarelo/vermelho, do responsável; sai no verde ou com "Visto nesta semana" (`fila_feitos` da semana); vermelho = atrasado;
  push só vermelho, 1x por semana por mentorado (`semaforo-vermelho:…`), não depois do visto; Especialista não recebe.
  `ENVIAR_PME` (`enviar-pme:<ciclo>`) = ciclo mais recente CONCLUIDO, < 12, ATIVO e antes do término, para a Operação; "Registrar
  envio" chama o envio; sem push. `PME_ATRASADO` (`pme-atrasado:<ciclo>:<prazo atual>:<degrau>`) = só o degrau mais alto
  (3, 7, 10, 15 dias do prazo atual; textos do PDF em `DEGRAU_LABEL`), do responsável; "Registrar contato" grava
  `mentoria_contatos.ciclo_id/degrau/degrau_prazo` (o gatilho põe o prazo atual; a API recusa antes do degrau) com o texto do
  degrau no motivo; segunda chance recomeça a escada; push 1x por degrau. Ação `FIM_PME` (3A, `mentoria_acao_data`, IMMUTABLE):
  ciclo do número do mês aberto = espera; fechado = data do `concluido_em`; sem ciclo ou NAO_CONCLUIDO = data da Fase 1; mês 2
  aparece com 15 dias de atraso do prazo atual (Fila e push; o Plano ainda mostra a data da Fase 1, pendência). O semáforo na
  Fila e no push vem de `mentoria_semaforo_lote(dia)` (uma chamada; `_lote_calc` interna = a conta da `mentoria_semaforo_calc`:
  mudou uma, mude a outra; `fila-equivalencia` compara). O despertador acorda também às 8h de todo dia. Aba 7 "PMEs e ciclos"
  (`/acompanhamento/pmes`, `POST mentoria/pmes-ciclos`): ATIVO com o ciclo mais recente, envio, prazo atual, status, % de tarefas,
  extras, encerramento e próximo PME; filtros por PME e status (lembrados, `PMES_REGRAS`); Admin, Acompanhamento e Operação
  (`mentoriaCiclos` no menu; Especialista 404); `/acompanhamento/em-breve/pmes` redireciona. CSV de Mentorados: PME atual, status
  do PME e semáforo (pelo dia de hoje de verdade, como o mês da jornada).
