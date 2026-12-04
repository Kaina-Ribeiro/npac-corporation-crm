---
paths:
  - 'apps/web/components/**'
  - 'apps/web/app/**'
  - 'apps/web/lib/{screen-prefs,screen-memory,read-preference,use-latest-prefs,user-cookie,dialog-motion,button,typed-search,rolando,leads-prefs,acompanhamento-prefs,acompanhamento-abas}.ts'
  - 'apps/web/e2e/{mobile-layout,navegacao,preferencias,resposta,rolagem,vidro,interacao,sidebar,busca}*'
  - 'packages/shared/src/screen-prefs.ts'
---

# Visual: cores, movimento, rolagem, celular e navegação

- **Cores e contraste** (achados de design de 17/11/2026, plano `docs/plans/achados-design-17-11.md`): todo texto
  passa de 4,5:1 (WCAG AA) no claro e no escuro. Cada cor tem um significado: **dourado = marca, progresso e
  seleção** (barras da jornada, do PME e das metas; `--gold-deep` em barra/borda, `--gold-text` em texto dourado);
  **vermelho único = atraso e erro** (`--danger` e `--tag-bad`, mesma família); **amarelo = só o semáforo do Acompanhamento**
  (`--tag-warn`, Parte 3: o PDF pede verde, amarelo e vermelho); **cinza neutro = estado sem alarme**
  (Cancelado, Pausado, "N a cobrar", etiqueta RDV/2M/6M em toda tela); azul `--tag-info` = informação/link de meta.
  Avatares com pouca saturação. Na Fila, "X dias" fica vermelho só acima de `ATRASO_ALARME_DIAS` (14, `fila.tsx`).
  `.field` tem versão escura em `globals.css`; a caixa do login (`.auth-card`) fixa os tokens claros nos dois temas.
  Botão desativado mantém o fundo translúcido com o texto inteiro (nunca cinza sobre cinza). Cor nova: mesmo
  significado de uma dessas, ou pergunte.
- **Movimento e resposta** (NPAC-47, Fase 4): entrada de página em `globals.css` (`.page-reveal`, `.reveal`,
  `.reveal-grid`; opção B do Gabriel: sobe 6 px, `--dur-enter` 220 ms, cascata de 3 blocos × `--stagger` 30 ms,
  tudo pronto em 280 ms, sem desfoque; cards do Pipeline não animam um a um) · janelinhas `<dialog class="dlg">`
  entram por `@starting-style` e saem por `closeWithMotion` (`lib/dialog-motion.ts`: anima com a janela ainda
  modal, depois `close()`) · aviso "Salvo" `components/toast.ts` (`showToast()`, sem React: região `role="status"` do layout, um por vez, 2,5 s;
  único texto aprovado, D3) · `startNavProgress(href)` (`shell/nav-progress.tsx`) antes de `router.push` ·
  movimento reduzido zera duração e atraso (`globals.css`, `prefers-reduced-motion`) · e2e `e2e/resposta-imediata.spec.ts`
- **Rolagem leve** (NPAC-106, 03/12/2026; Gabriel: a GPU de uma placa antiga batia 90% ao rolar o Dashboard): com o mouse
  parado e a página rolando, o conteúdo passa embaixo do ponteiro e entra e sai do hover dezenas de vezes por segundo; cada
  troca iniciava as transições de hover (sombra e escala do card do Dashboard, fundo da linha em Hoje e Leads), que
  redesenham a camada inteira a cada quadro (~900 repinturas por segundo). Um script embutido no HTML pelo layout raiz
  (`lib/rolando.ts`, com o nonce da CSP, **fora dos pacotes de JS**) marca o `<html>` com `data-rolando` enquanto o conteúdo rola
  e até 300 ms depois; `html[data-rolando] main *:not(:focus-visible)` (`globals.css`, só com mouse) deixa o conteúdo sem
  transição nesse intervalo. Rolagem de fora do `<main>` (a barra lateral) não liga a
  marca e o controle com foco do teclado segue animando o anel. e2e que lê `transition` de algo do conteúdo logo depois
  de rolar o conteúdo espera `html:not([data-rolando])` antes. Nada muda no clique nem no arrastar. Efeito de hover novo: **transição**,
  nunca `@keyframes` (a regra não cobre), e nada que anime sozinho com a tela parada. Rolar não pode iniciar animação
  (e2e `e2e/rolagem-leve.spec.ts`). Medir a GPU de verdade: `apps/web/scripts/gpu-rolagem.mjs` (Comandos).
  **Segunda rodada (03/12/2026, o grosso do gasto):** tirar só a animação quase não mudou a GPU; o que pesava era refeito a
  cada quadro da rolagem. (1) **Fundo:** o degradê mora em `body::before` (`position: fixed`, camada própria); nunca
  `background-attachment: fixed`. (2) **Desfoque:** nenhum elemento que rola com a página tem `backdrop-filter` (atrás dele só
  há o degradê, e desfocar um degradê dá o mesmo degradê; eram até 14 desfoques de 30 px por quadro no Dashboard); a cor que o
  `saturate` dava está pintada em `--wash`, `--gl2`, `--gl-liquid` e, na barra lateral, `--wash-vivo`. (3) **Hover:** o passo do
  build `apps/web/postcss-hover-parado.mjs` (em `postcss.config.mjs`) põe em **toda** regra `:hover`, a do `.css` e a do
  Tailwind, a condição "a página não está rolando" (`data-rolando`): o hover some ao rolar e volta 300 ms depois; regra nova
  já sai certa, não escreva a condição à mão. Os gráficos (`main svg[role='img']`) não abrem a dica enquanto rola. (4) Área com
  rolagem própria e fundo translúcido usa `.scroll-thin` (camada própria). Medido na placa integrada (AMD, 1920x1080, antes →
  depois): Dashboard 36 → 13%, Hoje 43 → 16%, Fila 44 → 9%, Leads 16 → 4%, Pipeline 23 → 11%, Relatórios 31 → 8%,
  Mentorados 33 → 12%.
- **Celular** (Fase 1, 18/11/2026; regras no fim de `globals.css`, e2e `e2e/mobile-layout-celular.spec.ts`, projeto `iphone`):
  na tela de toque (`pointer: coarse`) campo de texto e select têm 16 px (abaixo disso o iPhone dá zoom ao tocar; campo
  novo maior que 16 px entra na exceção da regra), `.btn` tem 44 px de altura e `.toque` aumenta a área de toque para 44 px
  sem mudar o desenho (`::after`; não serve com `overflow: hidden`; caixa pequena vai dentro de `<label class="toque">`) ·
  barra de baixo do celular leva `barra-celular` (some enquanto um campo de texto tem foco) · `viewport-fit=cover`
  (`app/layout.tsx`): o que encosta na borda usa `env(safe-area-inset-*)` (`.shell` nas laterais, barras e `.nf-barra`
  embaixo) · ícone (NPAC-55, opção C: N dourado degradê com contorno) na aba `app/favicon.ico` + `app/icon.png`, na Tela de Início do iPhone `app/apple-icon.png` (180 px) e no Android `public/icon-192.png`, `icon-512.png`, `icon-maskable-512.png` (manifesto); refazer: desenho em HTML com a fonte Anton, foto por Playwright · menu de CSV fica dentro da tela (`caberNaTela`) · Chat no celular (NPAC-73, 24/11/2026): abrir a conversa
  grava um passo no histórico (`PASSO_CONVERSA` em `components/chat.tsx`, mesmo endereço), então o voltar do aparelho
  (gesto do iPhone) fecha a conversa antes de sair do Chat; a mensagem enviada fica na tela até a real tomar o lugar
  dela (`rascunhosQueFicam`), sem sumir e voltar

**Navegação e carregamento** (desempenho, Fase 2, 12/11/2026): o menu usa o `prefetch` padrão do Next
(rota dinâmica sem `loading.tsx` não pré-carrega a página); `semPrefetch` (Ficha e itens "Em breve")
vira `prefetch={false}`; link de linha ou card de lista leva `prefetch={false}`. Nunca `prefetch`
completo (renderizava telas inteiras e gravava auditoria em segundo plano) nem `router.refresh()` ao
montar (o clique já traz o dado fresco); `router.refresh()` só depois de ação. **Sem `loading.tsx`**:
com ele a carga direta começa a ser enviada antes da página, e `notFound()` sai 200 e `redirect()` vira
redirecionamento no navegador (quebra o 404 de quem não vê). O esqueleto (`components/shell/page-skeleton.tsx`)
vem escondido na casca (`main` e `.ac`) e o `NavProgress` marca `data-nav-pending` no `<html>` no clique
de link para outra tela (CSS `.nav-skeleton` em `globals.css`); sai quando a URL muda. Erro de tela:
`app/(app)/error.tsx` (reexporta `ErroDaTela` de `shell/live-updates.tsx`), "Não foi possível carregar." + "Tentar de novo" (`retry()`, que rebusca;
`reset()` não). `BottomNav` é componente de servidor (ícones fora do JS). Prova: `e2e/navegacao-leve.spec.ts`.

- Cookies em vez de localStorage: último usuário `npac_last_user` (`Path=/login`, vale nas duas telas de entrada); ordem dos cards
  `npac_dash_<hash do id>` (`Path=/dashboard`, só IDs, o servidor já renderiza na ordem); colunas
  ocultas `npac_pipe_<hash>` (`Path=/pipeline`; com texto buscado, a coluna oculta que tem resultado aparece marcada "Oculta" e, no celular, abre se a aberta ficou vazia, NPAC-64) e filtro do Hoje `npac_hoje_<hash>` (`Path=/hoje`),
  helpers em `lib/user-cookie.ts`.
- **Filtros lembrados** (NPAC-46, 11/11/2026, Gabriel "A, no aparelho"): cada tela grava filtro, aba e
  período em `npac_f_<tela>_<hash>` só no `Path` da tela (`PREFS` em `lib/screen-prefs.ts`; `rememberPrefs`
  não grava > 1 KB); valor `chave=valor&…` validado na leitura por `sh/screen-prefs.ts` (sem zod): ID de quem
  saiu, etapa/produto excluído e intervalo sem as duas datas caem. O servidor lê o cookie e já busca filtrado;
  a tela, ao montar, reaplica o cookie se ele for mais novo (voltar do navegador). URL com parâmetro
  (`/leads?view=`) vence e vira o lembrado; filtro que a API recusa (400) abre sem ele e apaga o cookie.
  Comercial: Leads (filtro salvo ou filtros), Pipeline (+ coluna do celular), Dashboard (período, SDR),
  Relatórios, Admin (aba), Chat (conversa). **Busca por texto e página só na memória da aba**
  (`lib/screen-memory.ts`, por pessoa): voltam ao trocar de tela, somem no F5; nunca em cookie, URL ou
  storage. Seleção em massa não é lembrada. **Filtros aplicam ao mudar** (sem "Aplicar filtros",
  "Filtrar Hoje", "Buscar" do Pipeline, "Atualizar relatório"); a busca de Leads e do Pipeline roda ao digitar (NPAC-63, Igor 23/11/2026: 300 ms depois da última tecla, campo vazio na hora, Enter na hora; `useTypedSearch` em `lib/typed-search.ts`); "Limpar
  filtros" aparece com filtro ativo. `CsvExport` de `/leads` vem sob demanda (`next/dynamic`) pelo limite
  de 150 KB.
  **Acompanhamento** (PR 2): mapa à parte `AC_PREFS` em `lib/acompanhamento-prefs.ts` (cookies `npac_f_ac_*`,
  fora de `PREFS` para não pesar em `/leads`), com as regras de Fila (`ver` Minha/Equipe, grupo), Mentorados
  (mês, status, responsável, completar; "Limpar filtros"), Onboarding (etapa, painel) e Ficha (aba para qualquer
  ficha, filtro do histórico; `?aba=` do link vence e vira a lembrada; mês do plano só na memória, por ficha).
  Reuniões, Plano e Configurações guardam a **última URL por aba** (`lib/acompanhamento-abas.ts` no servidor,
  `components/acompanhamento/lembrar-url.tsx` no navegador): URL com chave da tela vence; sem nenhuma (menu),
  abre a última aba com os filtros dela; links das abas levam a consulta salva de cada uma; semana (`dia`) e
  mês do Controle (`mes`) só no mesmo dia de Brasília. O valor vai codificado (o `cookies()` do Next decodifica).
  **Leitura no navegador** (`readPreference` em `lib/read-preference.ts`): o JS só enxerga cookies do caminho
  em que a página foi _carregada_; depois de navegar pelo menu, o cookie da tela fica invisível ao `document.cookie`
  (mas vai nas requisições). Por isso `savePreference` espelha o valor na memória da aba e `readPreference(nome,
valorDoServidor)` lê memória → `document.cookie` → valor do servidor. Toda reconciliação passa o valor do servidor.

- Ação de um clique (concluir na Fila, marcar feita no Plano, mover card no Pipeline): `useOptimistic` +
  `startTransition`, a tela muda no clique; erro desfaz e mostra a mensagem da API; sucesso chama `showToast()`.
  Ação nova do mesmo tipo segue o padrão.

- **Barra do celular** (NPAC-48, Igor 16/11/2026): Dashboard, Hoje, Pipeline, **Chat** (com selo de não
  lidas), Mais; Leads vai para a tela Mais (`BOTTOM_HREFS` em `shell/nav-items.tsx`). Desktop sem mudança.
