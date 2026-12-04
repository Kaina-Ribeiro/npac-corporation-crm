---
paths:
  - 'apps/api/src/collab/chat*'
  - 'apps/api/test/chat*'
  - 'apps/api/test/collab*'
  - 'apps/web/components/chat*'
  - 'apps/web/lib/chat*'
  - 'apps/web/app/*/*/chat/**'
  - 'apps/web/e2e/*chat*'
  - 'packages/shared/src/chat.ts'
  - 'packages/shared/src/drive.ts'
  - 'packages/db/src/schema/collab.ts'
  - 'packages/db/test/chat*'
  - 'apps/api/src/common/media/**'
  - 'apps/web/next.config.ts'
  - 'packages/shared/test/drive*'
---

# Chat

- **Chat** (redesign A1 com vidro, NPAC-73, 24/11/2026; protótipo `docs/prototipos/chat-redesign/`, Gabriel "1A, 2A, 3A,
  4A"): `components/chat.tsx` (estado, rolagem, menção, cápsula), `chat-nova.tsx` (folha "Nova conversa" com "Buscar
  pessoa", filtro só na tela), `chat-icons.tsx`, datas e grupos `lib/chat-format.ts` (hora curta, "Hoje"/"Ontem"/"Segunda,
  23 de nov.", bolhas do mesmo autor juntas até 5 min); CSS só da tela em `app/(app)/(comercial)/chat/chat.css` (classes
  `.ch-*`) e tokens `--chat-*` em `globals.css` (fundo, bolhas, cartão da menção, seleção dourada, vidro; claro e
  escuro). Vidro só nos controles que flutuam (voltar, nome, `#`, cápsula, menu da menção; `.ch-vidro`, sólido com
  `prefers-reduced-transparency`); as mensagens rolam sobre fundo sólido e as bordas somem num degradê **sem** desfoque
  (iPhone antigo). Celular: lista e conversa alternam (`naTela`, NPAC-72); a conversa cobre a tela (`position: fixed`) e
  segue o `visualViewport` com o teclado; a barra de baixo fica por cima e some com o teclado. Botões da cápsula e da busca
  não tiram o foco do campo (`manterFoco`). Antigas (1A): o botão "Ver mensagens anteriores" no topo é observado
  (`IntersectionObserver`) e busca `?before=` sozinho, mantendo o ponto de leitura; o aviso ao vivo não descarta as já
  carregadas. Prévia (2A): `GET /chat/channels` traz `lastMessage` (`authorId`, `authorName`, `text` cortado em 120
  caracteres numa linha, no SQL, sob a RLS; nunca em log, URL ou auditoria). Convite de avisos com `PushInvite
variante="chat"`. Campos de 17 px ficam fora da regra dos 16 px com `.ch-campo`. e2e `chat-redesign.spec.ts`,
  `chat-celular.spec.ts`, ajudantes `e2e/chat-helpers.ts` (`novaConversa`, `buscarLead`, `naConversa`); capturas
  `CAPTURAS=<pasta> … e2e/capturas-chat.spec.ts` (mesmas telas do protótipo)
- **Editar e apagar no Chat** (NPAC-102, Parte 1, 0109; Igor 02/12/2026: "editar msg, ter um tempo pra apagar, anexar
  print, vídeo, etc, parecido com telegram"; Gabriel "1A, 2A, 3B"; plano `docs/plans/npac-102-chat.md`, desenho
  `docs/prototipos/npac-102/`; Partes 2 e 3 nos itens seguintes). Quem escreveu edita e apaga até **48 h** do envio (`CHAT_PRAZO_MS` em `sh/chat.ts`,
  `@npac/shared/chat` = `chat_prazo()` no banco; mudou um, mude o outro); editar não renova o prazo. A apagada **some sem
  deixar nada**: texto e menção saem do banco, fica a linha vazia com `deleted_at`. Head e Diretoria apagam qualquer mensagem
  do **Geral**, sem prazo; nas privadas, nunca. O `npac_app` segue só com SELECT e INSERT: escrita por `chat_editar(id,
texto, lead)` e `chat_apagar(id)` (SECURITY DEFINER; invisível, de outro ou já apagada = não acha, 404; fora do prazo
  `CHAT_PRAZO`, 409). **`rev`** = número da mudança por conversa (`chat_channels.rev`, gravado em `chat_messages.rev`): sobe a
  cada edição, exclusão ou reação, nunca com mensagem nova. `GET /chat/channels` traz o `rev`; a tela só rebusca quando ele difere do
  dela (edição em outra conversa não busca nada) e manda `?rev=`, que devolve `changed`, `removed` e `reset` (mais de 200
  mudanças). `PATCH`/`DELETE /chat/messages/:id` → 200 `{ rev }`. Editar e apagar não geram push, Telegram nem não lida;
  apagada sai da prévia, das não lidas e do `chatUnread`. Auditoria `chat.message.edited`/`deleted` só com `{ kind, own }`.
  Tela: `components/chat-bolha.tsx` (gesto de segurar 450 ms, "…" e botão direito), `chat-menu.tsx` (`popover` na camada de
  cima, posição calculada pela bolha; véu liso no toque), `chat-apagar.tsx` (foco no "Cancelar"), regras puras
  `lib/chat-mensagem.ts`. A edição acontece na cápsula (faixa "Editando mensagem", Enter salva, Esc devolve o rascunho, seta
  para cima com o campo vazio edita a última). Rolagem: `marcarPonto()` antes de trocar as mensagens guarda o ponto de
  leitura (`overflow-anchor: none`), e `acertarRolagem()` mantém a mensagem em edição à vista com o teclado aberto. Testes:
  `db/test/chat-mensagens.test.ts`, `api/test/chat-editar-apagar.e2e.test.ts`, `e2e/chat-mensagem.spec.ts` (puro),
  `e2e/chat-editar-apagar.spec.ts`, `e2e/mobile-layout-chat.spec.ts` (`segurar`, `abrirMenu`, `bolha` em `chat-helpers.ts`)
- **Foto, PDF e link do Drive no Chat** (NPAC-102, Parte 2, 0110; mesmo plano e desenho, 02/12/2026). **Um arquivo por
  mensagem**, nas colunas `anexo_*` de `chat_messages` (tipo `FOTO`/`PDF`, mime, bytes, nome, medidas, `anexo_chave` e
  `anexo_chave_mini` no `MEDIA_DIR`): a RLS da conversa vale para o arquivo e o `npac_app` segue só com SELECT e INSERT.
  Corpo vazio só com arquivo. **Vídeo não sobe**: vai por link do Google Drive, que mora no texto. Arquivo que sai da mensagem
  (apagar, LGPD, linha excluída) vai pelo gatilho `chat_anexo_fora` para a fila do Acompanhamento (`mentoria_midia_exclusao`),
  que o `media-worker` esvazia. API `collab/chat-anexos.controller.ts` + `chat-arquivo.ts`:
  `POST /chat/channels/:id/anexos` (multipart `arquivo` até 20 MB + `mini` até 512 KB; tipo pelos bytes, foto sem EXIF/GPS;
  413, 415 e 429 de 60 arquivos por hora por pessoa, com a frase pronta) e `GET /chat/anexos/:id` e `/mini` (404 a quem não lê
  a conversa; foto `inline`, PDF `attachment`). **`requestKey`** (único por autor, também no `POST …/messages`): "Tentar de
  novo" nunca duplica nem avisa duas vezes. Push e Telegram iguais aos do texto. `lastMessage.kind` (`FOTO`, `PDF`, `DRIVE`) põe o
  ícone na prévia da lista. **Tela:** cápsula `components/chat-anexos.tsx` (clipe, Ctrl+V, arrastar, até 5 por vez, prévias),
  redução no navegador `lib/chat-foto.ts` (2560 px + miniatura de 800 px; a conversa só carrega a miniatura), regras puras
  `lib/chat-anexo.ts`, envio por XHR com porcentagem `lib/chat-envio.ts`. Os **envios desta tela** ficam em `envios` de
  `chat.tsx`, fora da página (`comEnvios`, `sobram`): ID negativo até a mensagem de verdade chegar, trocar de conversa não
  perde, e `daqui` guarda a chave e a prévia para a foto não piscar; pé do bloco `chat-pe.tsx` ("Enviando N%", "Não enviada",
  "Tentar de novo", "Descartar"). Tela cheia `chat-visor.tsx` (`next/dynamic`; foto com setas e baixar, ou o player do Drive),
  com passo próprio no histórico (`PASSO_VISOR`): o voltar fecha só ela. **Links** (`partesDaMensagem` em `sh/drive.ts`,
  `@npac/shared/drive`, fora do barril; `idDoDrive` também da gravação das reuniões): `https` abre em outra aba, o primeiro
  arquivo do Drive vira o cartão "Google Drive" e nada é pedido ao Google antes do toque. A CSP não mudou (prévia em `data:`).
  **O Next cortava envio acima de 10 MB, sem erro**: `experimental.proxyClientMaxBodySize` (26 MB) em `next.config.ts`; rota
  nova com corpo maior que isso precisa subir esse número. Testes: `db/test/chat-anexos.test.ts`,
  `api/test/chat-anexos.e2e.test.ts`, `shared/test/drive.test.ts`, `e2e/chat-anexo.spec.ts` (puro), `e2e/chat-anexos.spec.ts`,
  `mobile-layout-chat.spec.ts`; capturas `CAPTURAS=<pasta> … e2e/capturas-chat-anexos.spec.ts`
- **Responder e reagir no Chat** (NPAC-102, Parte 3, 0111; "5A"; mesmo plano e desenho, 02/12/2026). **Resposta:**
  `chat_messages.reply_to_id` (gatilho `chat_resposta`: mesma conversa e original não apagada no envio, senão 400
  `CHAT_RESPOSTA`, frase `CHAT_SEM_ORIGINAL` em `sh/chat.ts`); a citação é **lida na hora** (`reply: { id, authorId, authorName, text, kind }` no DTO,
  sob a RLS, até 120 caracteres por `citacao` de `sh/chat.ts`; apagada = `kind: 'DELETED'`, sem autor nem texto, "Mensagem apagada"). `replyToId` em
  `POST …/messages` e `…/anexos`; avisa como mensagem normal. **Reações:** 👍 ❤️ 😂 🔥 👏 🎉 (`CHAT_REACOES`, iguais no CHECK
  `chat_reacoes_ok`: mudou uma, mude a outra), uma por pessoa, sem prazo, na própria mensagem (`reacoes` jsonb, pessoa →
  emoji; sem tabela). Só `chat_reagir(msg, emoji ou nulo)` escreve; sobe o `rev`, e a outra tela busca só a mudança
  (`?rev=`, que também devolve as respostas de uma original mudada). `PUT`/`DELETE /chat/messages/:id/reaction` → 200 `{ rev }`;
  DTO `reactions: [{ emoji, count, mine, names }]` (`names` = só os outros). Reagir não gera push, Telegram, não lida nem
  auditoria. **Tela:** três atalhos ao lado da bolha com mouse (`.ch-atalhos`: Reagir, Responder, "…"; entre 768 e 1199 px ficam
  por cima da ponta da bolha comprida, conta `--ch-cabe`), fileira das seis no cartão ou barra solta no toque
  (`chat-menu.tsx`, posição pura em `lib/chat-lugar.ts`), arrastar a bolha para a esquerda responde (`chat-bolha.tsx`: vale a
  partir de 56 px, nunca a menos de 24 px das bordas nem na vertical; o `touchmove` sem `passive` só existe durante o arrasto,
  senão o Chrome do Android engole o toque seguinte), faixa "Respondendo a <nome>" na cápsula, `irPara` busca as antigas até a
  original e ela pisca (`data-piscando`). A reação aparece no toque e volta com aviso se falhar; toques seguidos vão em fila e
  fica o último. Testes: `db/test/chat-respostas.test.ts`, `api/test/chat-respostas.e2e.test.ts`, `e2e/chat-mensagem.spec.ts`
  (puro), `e2e/chat-respostas.spec.ts`, `mobile-layout-chat.spec.ts` (`arrastar` em `chat-helpers.ts`); capturas
  `CAPTURAS=<pasta> … e2e/capturas-chat-respostas.spec.ts`

- Chat: selo de não lidas (`chatUnread` em `/notifications`) e `(N)` no título, pelo SSE. Push sem
  texto: "Nova mensagem no Chat" (Geral → todos menos o autor) ou "de <nome>" (DM → destinatário).
- **Chat só carrega o que está na tela** (NPAC-72, Igor 24/11/2026: "pesado no iPhone"; `components/chat.tsx`): abaixo
  de 768 px a lista e a conversa são telas separadas, e a conversa só busca as mensagens e só grava o "lido até" quando
  está na tela (`naTela`), e só grava havendo não lidas. Tocar na conversa já selecionada não a esvazia. O aviso ao
  vivo (qualquer escrita do CRM) confere a lista (`GET /chat/channels`) e só rebusca as mensagens se a conversa aberta
  tem não lidas, outra mensagem mais nova (`lastMessageAt` × `vistoAte`) ou outro `rev` (edição, exclusão ou reação, NPAC-102). e2e `e2e/chat-celular.spec.ts`; capturas
  em `docs/capturas/npac-72/`. Redesign do Chat: pedido à parte.
