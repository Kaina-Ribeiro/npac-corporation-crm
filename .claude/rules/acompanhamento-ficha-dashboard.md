---
paths:
  - 'apps/api/src/mentoria/ficha.service.ts'
  - 'apps/api/src/mentoria/inscricoes*'
  - 'apps/api/src/mentoria/onboarding*'
  - 'apps/api/test/mentoria-v2-engajamento*'
  - 'apps/api/test/mentoria-v2-base*'
  - 'apps/web/components/acompanhamento/ficha*'
  - 'apps/web/components/acompanhamento/engajamento*'
  - 'apps/web/components/acompanhamento/dashboard*'
  - 'apps/web/app/*/acompanhamento/onboarding/**'
  - 'apps/web/e2e/acompanhamento-diagnostico*'
  - 'apps/web/e2e/acompanhamento-engajamento*'
  - 'packages/shared/src/mentoria/engajamento.ts'
  - 'packages/db/test/mentoria-engajamento*'
  - 'packages/shared/src/schemas/mentoria.ts'
  - 'apps/web/e2e/mobile-layout-dashboard.spec.ts'
---

# Acompanhamento: diagnóstico da aba Pessoas, Dashboard e engajamento

- **Diagnóstico na aba Pessoas** (NPAC-76, 24/11/2026; Gabriel: "uma das partes mais importantes"; spec
  `docs/superpowers/specs/2026-11-24-npac-76-diagnostico-design.md`, plano `docs/plans/npac-76-diagnostico.md`, desenho no
  canvas aprovado): a **aba Momento inicial saiu**; a aba Pessoa(s) (`ficha-pessoas.tsx`; **uma só no casal**, sem seletor)
  tem o cabeçalho com os rostos, o **Diagnóstico** (as 20 perguntas da planilha "Diagnóstico" da Duda, numeradas, na ordem
  dela) e "Contato e entrega" (WhatsApp, e-mail e pulseira de cada pessoa; endereço, CEP e foto da família, que Envios e Fila
  usam). Nome e Cidade = pessoa 1 e "Nome do parceiro(a)" = pessoa 2 no casal (área `INSCRICAO`, não travam); no
  individual o parceiro e o resto vão em `mentoria_momento_inicial` (área `MOMENTO`, travam no "Concluir", Admin destrava).
  0086: colunas novas com texto cifrado e AAD pela coluna (`COLUNA_TEXTO` em `ficha.service.ts`, `MOMENTO_TEXTOS` em
  `sh/schemas/mentoria.ts`), `divida_1..3_centavos` e o gatilho `mentoria_momento_dividas_total` (mudou um valor de dívida →
  `dividas_centavos` = soma e `tem_dividas` = total > 0; as três vazias → nulos; sem mexer nos valores, nada muda, como na
  importação); a 0086 copiou o total antigo para a Dívida 1. Renda atual/Dinheiro guardado/Custo médio mensal/Sonhos e
  objetivos são as colunas de antes (`recebe_`, `guardado_`, `custo_centavos`, `sonho`), que a Evolução e o PDF continuam
  lendo (rótulos novos). Saíram da tela, **com o dado guardado**: Como prefere (as mensagens `{nome}` usam o apelido antigo
  ou o primeiro nome), Instagram, Nascimento, UF, Profissão, Ocupação, Filhos, Idades, Tecnologia, Melhor horário, Canal,
  Veio de, Data, Tem dívidas?, dor, meta, Prova e notas dos pilares. `?aba=momento` e cookie com `momento` abrem a aba Pessoas
  (`abaValida` em `ui.tsx`). Exclusão e LGPD apagam a linha inteira; nada do diagnóstico no CSV. Testes: `db/test/mentoria-v2-rls`
  (bloco NPAC-76), `api/test/mentoria-v2-base`, `e2e/acompanhamento-diagnostico.spec.ts`; capturas
  `CAPTURAS=<pasta> … e2e/capturas-diagnostico.spec.ts`. Pré-preencher com o diagnóstico do gerenciador antigo e a aba ACM
  da planilha ficam para depois.
- **Dashboard e engajamento** (NPAC-75, Duda 24/11/2026, "1A, 2B, 3C, 4B" + opção A; spec
  `docs/superpowers/specs/2026-11-24-npac-75-dashboard-engajamento-design.md`, fontes do protótipo em
  `docs/acompanhamento/prototipo/npac-75/`): a tela Onboarding se chama **Dashboard** (menu, Ctrl+K, Mais, título); o
  endereço continua `/acompanhamento/onboarding` (cookies `npac_f_ac_onb` e links). Barra do celular (Gabriel,
  25/11/2026): Dashboard · Mentorados · + · Reuniões · Fila · Mais (`abas-mobile.tsx`); sem o + (Especialista, Mentor),
  Fila · Mentorados · Reuniões · Mais. No topo, o bloco Engajamento
  (`components/acompanhamento/dashboard-engajamento.tsx`): Total (status ≠ CANCELADO e CONCLUIDO, 3C), Engajados, Em
  atenção, Em risco e Sem marcação com "N% do total", barra, listas com o nome (abre a ficha) e "Tipos de mentoria"
  (mentoria + variante, sem diferença de maiúsculas e espaços; `montarEngajamento` em `sh/mentoria/engajamento.ts`, no cliente por `@npac/shared/engajamento`, fora do barril que pesa em `/leads`); no
  celular, tocar num grupo mostra 5 nomes + "Ver todos". Embaixo, o funil com o subtítulo "Onboarding" (grade de 3 colunas
  no celular, nunca desliza). Vem no mesmo `POST mentoria/onboarding/painel` (campo `engajamento`). **Engajamento** =
  `mentoria_inscricoes.engajamento` (0087: ENGAJADO/EM_ATENCAO/EM_RISCO, nulo = "Sem marcação"; todos começam nulos, o
  `legado.statusEngajamento` não é usado), marcado à mão no aside Inscrição da ficha depois de Status (`CampoEngajamento` em
  `components/acompanhamento/engajamento.tsx`, salva ao escolher; histórico `inscricao.editada` só com o nome do campo),
  sem semáforo. Marcam Admin e Acompanhamento (área `ENGAJAMENTO` de `mentoria_edita`, com o recorte da carteira; a API
  confere com `exigirEdicao`, 404); a Operação edita a inscrição mas não o engajamento (gatilho
  `mentoria_inscricoes_engajamento_guarda`, 42501; INSERT pelo app grava nulo); a coluna sai só para
  `mentoria_ve_engajamento()` (Admin, Acompanhamento, Operação): a Especialista recebe `engajamento: null` e
  `pode.verEngajamento = false` e 404 no painel; "só a carteira" conta só a carteira (RLS da inscrição, sem política nova).
  Cores do semáforo (verde/amarelo/vermelho) e cinza neutro; CSS `.eg-*` em `modulo.css`. Testes:
  `db/test/mentoria-engajamento.test.ts`, `shared/test/mentoria-engajamento.test.ts`,
  `api/test/mentoria-v2-engajamento.e2e.test.ts`, `e2e/acompanhamento-engajamento.spec.ts`,
  `e2e/mobile-layout-dashboard.spec.ts`; capturas `CAPTURAS=<pasta> … e2e/capturas-dashboard.spec.ts`.
