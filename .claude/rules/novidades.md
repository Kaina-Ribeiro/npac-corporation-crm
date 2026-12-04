---
paths:
  - 'packages/shared/src/novidades.ts'
  - 'packages/shared/test/novidades*'
  - 'apps/api/src/me/**'
  - 'apps/api/test/novidades*'
  - 'apps/web/components/shell/{novidades-janela,versao-rodape,command-palette,command-palette-panel,conta-card}.tsx'
  - 'apps/web/e2e/{novidades,versao}*'
  - 'packages/db/test/novidades*'
---

# Versão e novidades: como funciona

Como escrever uma entrada (regra de todo PR): `CLAUDE.md`, seção "Versão e novidades".

Spec `docs/superpowers/specs/2026-11-25-npac-77-versao-e-novidades-design.md`, plano `docs/plans/npac-77-versao-e-novidades.md`,
mock `docs/prototipos/novidades/index.html`. Gabriel: "1A, 2A, 3A, 4A". Fases 1 e 2 prontas (número, "já vi" e a janela).

- **Número**: o adaptador Cubeship do release-kit grava `APP_VERSION=<tag>` no app a cada deploy (kit PR #17; até a release
  do kit, "dev"). A API lê (`api/config/env.ts`) e `GET /api/me` traz `versao` = `versaoNaTela(tag)`: X.Y.Z sem `-rc`/`-hf`
  (a produção roda a última rc); local e e2e, "dev".
- **Novidades**: `sh/novidades.ts` (`@npac/shared/novidades`, sem zod), a mais nova primeiro. Quem vê: `para` (`todos`, `comercial`, `sdr` = SDR + Head,
  `closer` = Closer + Head, `acompanhamento`, `acompanhamento-admin`) e os recortes opcionais `cargos` (comercial) e `perfis`
  (módulo); a Diretoria vê tudo (`novidadeVisivel`, casos em `shared/test/novidades.test.ts`).
- **"Já vi"**: `user.novidades_vista` (0088, id da mais nova vista; sem RLS, como o resto de `user`). Vazia (conta criada depois):
  o `/api/me` grava a mais nova e nada abre (S2). Quem já existia na subida: a 0089 gravou `npac-75-dashboard` (logo abaixo
  de `npac-77-versao`), então a janela abre uma vez só com a própria novidade. `POST /api/me/novidades/vista { ate }` (todos os cargos) só avança
  (`vistaAvanca`); id desconhecido 400; sem auditoria. Não vistas = `naoVistas(pessoa, vista)`; id que saiu do arquivo = tudo visto.
- **Rodapé** (`components/shell/versao-rodape.tsx`, componente de servidor: o arquivo não vai para o JS): "• Versão X.Y.Z · O que
  mudou" embaixo de Sair/Alternar tema, dentro do `.side-fold` (some com a barra recolhida e no tablet em pé); no celular, no
  `ContaCard` do `/mais` e do `/acompanhamento/mais` (`me` inteiro como prop). Ponto dourado com não vista (`data-novo`; o "já vi" põe
  `html[data-novidades-vistas]` e o CSS esconde o `[data-novidades-ponto]` sem recarregar). e2e `e2e/versao-rodape.spec.ts`;
  API `test/novidades.e2e.test.ts`.
- **Janela "O que mudou no CRM"** (Fase 2): o gatilho mora no `CommandPalette` (`shell/command-palette.tsx`, props `novo` e
  `novidades` = pessoa, vista e versão, vindas do layout de `(app)`), que já tinha o efeito e o carregamento sob demanda: a
  janela `shell/novidades-janela.tsx` vem no **mesmo pacote** do painel da paleta (`command-palette-panel.tsx` a reexporta),
  baixado só quando há não vista, no clique em qualquer `[data-novidades]` ou no Ctrl+K. Componente ou `import()` novo na casca
  não cabia no teto do `/leads`. Abre sozinha
  uma vez por carga com não vista para a pessoa (D4: sem nada para ela, não abre); nunca no login, na troca de senha obrigatória
  (o layout redireciona antes) nem na impressão (fora da casca). Novas agrupadas por data ("Atualização de 25/11", S1), as `acao`
  no topo em "Precisa de você"; "Ver versões anteriores" e o rodapé abrem o histórico ("Todas as atualizações", tudo o que a
  pessoa vê). Entendi, X, Esc, clique fora, "Ver versões anteriores" e o link de um item marcam "já vi" (`POST …/vista` com a
  mais nova do arquivo, `keepalive`); o link fecha na hora e navega. `<dialog class="dlg nov">` com `closeWithMotion`; até
  767 px é folha de baixo. CSS `.nov*` em `globals.css`. e2e `e2e/novidades.spec.ts` (Eduarda, SDR, Sônia, Diretoria, celular);
  capturas `CAPTURAS=<pasta> … e2e/capturas-novidades.spec.ts`.
