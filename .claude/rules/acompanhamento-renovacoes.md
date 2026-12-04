---
paths:
  - 'apps/api/src/mentoria/renovacoes*'
  - 'apps/api/src/mentoria/ficha.service.ts'
  - 'apps/api/test/mentoria-v2-renovacoes*'
  - 'apps/web/components/acompanhamento/renovac*'
  - 'apps/web/components/acompanhamento/ui.tsx'
  - 'apps/web/components/acompanhamento/ficha*'
  - 'apps/web/app/*/acompanhamento/renovacoes/**'
  - 'apps/web/e2e/*renovacoes*'
  - 'packages/shared/src/mentoria/renovacoes.ts'
  - 'packages/shared/test/mentoria-renovacoes*'
  - 'packages/db/test/mentoria-renovacoes*'
---

# Acompanhamento: renovações

- **Renovações** (NPAC-79, Parte 1, 0092; Duda 1A, 2C, 3B, 4B, 5A, 6A, 7A, 8A; Gabriel G1–G6): a renovação fica na
  **mesma ficha**. `mentoria_renovar(inscricao, version, mentoria, data)` (SECURITY DEFINER, advisory lock + `FOR UPDATE`,
  área `RENOVACAO` de `mentoria_edita`: Admin e Acompanhamento com a carteira; Operação, Especialista, Envios e Mentor
  42501 = 404) grava `mentoria_renovacoes` (ano 2, 3…, data, mentoria e término de antes e depois, status de antes,
  `acoes` criadas, quem registrou), anda o término **12 meses** (G3), troca a mentoria (RDV, 2M, 6M; a variante fica),
  volta Concluído a **Ativo** (G1: a ficha renovada continua ATIVO, então Fila, semáforo, check-ins, PMEs, envios, push e
  transferência seguem iguais; não mexer nessas funções) e gera as ações do plano-modelo da mentoria nova **só do novo
  ano** (`mentoria_gerar_acoes_desde(inscricao, hoje, mês)`, interna; teto "data ≤ término" de sempre, então a 1ª
  renovação da 2M cria 13, 19 e 25). `mentoria_gerar_acoes(uuid, date)` corta em 12 × nº de renovações + 1. Data: não
  futura nem de mais de 1 ano (400 com a frase do banco); versão velha 409. Histórico `inscricao.renovada` só com nomes.
  **Desfazer** (G5) `mentoria_renovacao_desfazer(inscricao, version)`: só a Admin, só a última, ficha Ativo, nenhuma das
  `acoes` dela FEITA; volta término (pela diferença), mentoria, status e o `concluida_em` de antes, apaga as ações
  pendentes que ela criou e grava `inscricao.renovacao_desfeita`. **Status**: "Renovado" à mão é recusado (gatilho
  `mentoria_inscricao_status_regras` + API: 400 "Para renovar, use Registrar renovação."); quem já está fica.
  `mentoria_inscricoes.concluida_em` é gravada pelo mesmo gatilho quando a ficha **muda** para Concluído (sai ao voltar;
  quem nasce concluído, como na importação, fica sem data; `npac_app` não escreve a coluna). Tabela `mentoria_renovacoes`:
  lê quem vê a ficha (política `(select …)`, como as pausas), só as funções gravam. **Aba** `mentoria_renovacoes_painel(hoje)`
  (SECURITY INVOKER, `SET jit = off`, 42501 fora de Admin e Acompanhamento): ATIVO com término e `término − 1 mês ≤ hoje +
60`, mais quem renovou nos últimos 60 dias (G6); reunião = a de Renovação mais recente do ciclo atual (início ≥ término −
  12 meses), sem as remarcadas; números = renovações e Concluídos (com data) dos últimos 12 meses (G4). API
  `renovacoes.controller.ts`: `GET mentoria/renovacoes` (`@Perfis('ACOMPANHAMENTO')`, devolve `{ hoje, numeros, itens }` com a
  situação da conversa e o rótulo do mês prontos), `POST inscricoes/:id/renovacoes` `{ version, mentoria, data }`,
  `DELETE inscricoes/:id/renovacoes/ultima` `{ version }` (`@SoAdmin`). Ficha: `renovacoes` e `pode.renovar`/
  `pode.desfazerRenovacao`. Regras puras (situação 5A, "Mês 12 de 12"/"O 12º mês começa em"/"Terminou em", %, filtros)
  `sh/mentoria/renovacoes.ts` (`@npac/shared/renovacoes`, fora do barril do módulo pelo peso de `/leads`). Testes: `db/test/mentoria-renovacoes.test.ts`, `rls-por-consulta`,
  `shared/test/mentoria-renovacoes.test.ts`, `api/test/mentoria-v2-renovacoes.e2e.test.ts`.
  **Telas** (Parte 2, 26/11/2026; janelinha 2 e, na aba, a mistura das opções 1 e 2 que o Gabriel escolheu no canvas
  "Renovações e gestão" depois de achar a tabela "meio sem graça"; capturas em `docs/acompanhamento/prototipo/renovacoes/`):
  aba `/acompanhamento/renovacoes` "Renovações e gestão" (`components/acompanhamento/renovacoes.tsx` +
  `renovacoes-topo.tsx`, CSS `.rv-*` em `modulo.css`): **painel escuro** (escuro nos dois temas) com o anel dourado do %,
  Renovaram/Não renovaram, Chegando/Já tiveram a reunião e os **degraus da conversa** (as 6 situações com a contagem; tocar
  num degrau é o filtro de situação, `aria-pressed`; a contagem e os números não mudam com o filtro); filtro "Responsável"
  (só os que estão na lista; some para "só a carteira"); filtros lembrados em `AC_PREFS.renovacoes` (`renovacoesRegras`,
  no navegador); **linha do término** ("Quando cada um termina", só a partir de 768 px): cada rosto no dia do término, anel
  com a cor da situação (vermelho terminou, verde quer, azul marcada, cinza o resto), faixa "Já terminou" antes de "Hoje",
  meses no eixo, até 4 faixas (acima/abaixo) para os rostos não se cobrirem, quem renovou fica fora; e a tabela (cartões abaixo de 1280 px): nome com os rostos, responsável com foto, mês (vermelho em "Terminou em"; quem
  renovou mostra "2º ano"), término e o selo da situação (dourado renovou, verde quer, azul marcada, cinza o resto). Menu,
  Ctrl+K e Mais só para Admin e Acompanhamento (`veRenovacoes` em `lib/acompanhamento.ts`, `mentoriaRenovacoes` no
  `navItems`); os demais 404; `em-breve/renovacoes` redireciona. Ficha (`renovacao-ficha.tsx`): topo da Jornada com
  "Desfazer" (Admin) e "Registrar renovação" (janelinha com RDV/2M/6M em botões de 44 px, "Data da renovação" de hoje a 1
  ano atrás e o resumo "Novo término" e "Nº ano: Meses 13 a 24"); selo dourado "Renovado em DD/MM" ao lado do status;
  "Mês 14 de 24"; a faixa e a trilha do topo mostram o ano em que a pessoa está (13 a 24, etiqueta "2º ano"; `anoDoMes`: quem renova no mês 12 segue no 1º ano até o mês 13); status sem "Renovado"
  (a não ser na ficha que já está nele). Mentorados e Plano: `InscricaoItem.renovacoes` faz "Mês 13" e a trilha do ano
  atual em vez de "Jornada concluída" (`rotuloMes`, `mesNoAno` em `ui.tsx`). e2e `acompanhamento-renovacoes.spec.ts`,
  `mobile-layout-renovacoes.spec.ts`; capturas `CAPTURAS=<pasta> … e2e/capturas-renovacoes.spec.ts`.
