# NPAC-97 — Painel comercial igual ao da planilha do Ronaldo

Pedido encaminhado pelo Gabriel em 01/12/2026: a planilha "CONTROLE COMERCIAL" (Google Sheets) é o controle geral do
Ronaldo (Head). "É exatamente o que usamos e precisamos hoje." Respostas e detalhe em `docs/pedidos/caixa.md` (NPAC-97).

**Status:** as 5 partes ✅ prontas em 02/12/2026: 1 (contas e dados), 2 (tela, opção D), 3 (Por SDR), 4 (Meta e ritmo) e
5 (% no show das marcadas). A 4 está na branch `feat/NPAC-97-meta-e-ritmo`, sem PR: entra na release depois da v0.33.

**Objetivo:** a liderança abre Relatórios → "Painel comercial", escolhe o mês e vê os 7 blocos do Painel da planilha e
os 4 do Resumo Geral, com as contas e os rótulos de lá, calculados das reuniões do CRM, sem ninguém digitar de novo.

**Arquitetura:** consulta própria, por reunião e pela **data da reunião**, num arquivo novo (`api/finance/painel.ts`),
sem tocar na busca de Relatórios (`reports.service.ts`, travada byte a byte por `test/reports-legacy.ts`). As contas
(taxas, variação, ritmo) são funções puras em `packages/shared/src/painel.ts` (`@npac/shared/painel`, sem zod, fora do
barril, pelo teto de 150 KB do JS de `/leads`). A tela é componente de servidor numa rota própria.

**Sessões:** uma sessão nova por parte, um PR por parte na `release/vX.Y` aberta (`feat/NPAC-97-painel-<parte>`).

## Decidido (respostas de 01/12)

| Resposta | Regra |
|---|---|
| 1B | P3 fica fora. Perfis do CRM: P0, P1, P2 e Descobrindo renda. |
| 2A | "Agendou" = lead em Agendou Pagamento (`AGENDOU_PAGAMENTO`). |
| 3B | "Perda" = toda reunião feita que não virou venda nem pagamento agendado. |
| 4A | % No Show = no show ÷ marcadas. Vale também no Dashboard, em Relatórios e nas exportações (Parte 5). |
| 5C | Evento, Sala Secreta e "Closer marcou" hoje só na planilha; sobem pelo importar (NPAC-94) os que fizerem sentido. |
| 6A | Uma meta de ganhos da equipe por mês. |
| 7B | Custo do SDR por venda = (valor das reuniões + renda extra) ÷ ganhos. |
| 1A (2ª) | O ganho conta no dia da reunião. |
| 2A (2ª) | Head e Diretoria digitam a meta, na própria tela do painel. |
| 3 (2ª) | "Closer marcou" não vira origem: é o closer dono do próprio lead (NPAC-90, "Atua como SDR"). |
| 4D (2ª) | Só o Igor usa o CRM hoje: o painel mostra só o que está no CRM até a equipe entrar. |

## As contas (uma linha por reunião)

Entram as reuniões **não canceladas** de leads não apagados, com `scheduled_at` dentro do mês de Brasília
(`window({ period: 'MONTH', month })` dá o início; o fim é o 1º dia do mês seguinte, **sempre o mês inteiro**, como a
planilha; o anterior é o mês anterior inteiro). Cada reunião cai em **um** grupo:

| Grupo | Regra |
|---|---|
| Feita | `outcome = 'DONE'` e é a **primeira realizada do lead** (por `scheduled_at`, `id`, em qualquer mês; NPAC-83) |
| Realizada repetida | `outcome = 'DONE'` e não é a primeira: conta só em Marcadas e aparece no bloco 5 |
| No Show | `outcome = 'NO_SHOW'` |
| Reagendou | `outcome = 'RESCHEDULED'` |
| Sem resultado | `outcome is null` e `scheduled_at < agora` (bloco 5) |
| Ainda vai acontecer | `outcome is null` e `scheduled_at >= agora`: só em Marcadas |

A Feita se divide pela **etapa atual do lead**: Ganho = `VENDA` · Agendou = `AGENDOU_PAGAMENTO` · Perda = qualquer
outra. Sempre vale `Feitas = Ganhos + Perdas + Agendou` (Leia-me da planilha).

| Indicador | Conta (rótulo da planilha) |
|---|---|
| Reuniões marcadas | todas as do mês |
| % No Show (no show ÷ marcadas) | `noShow ÷ marcadas` |
| % Conversão (ganhos ÷ feitas) | `ganhos ÷ feitas` |
| Feitas ÷ marcadas · Ganhos ÷ marcadas | idem |
| Conversão fechada | `ganhos ÷ (ganhos + perdas)` |
| Variação | diferença simples (`-15`, `+12`); nas taxas, em pontos (`+6,8 pp`) |

Divisor zero mostra `-` (como a planilha), nunca `0%`. Conferido contra novembro da planilha: 41 + 49 + 40 = 130 feitas;
130 + 23 + 30 = 183 marcadas.

## Blocos da tela (rótulos copiados da planilha)

1. **Resumo do mês:** Reuniões marcadas, Reuniões feitas, Ganhos, Perdas, Agendou (decisão em aberto), Reagendou,
   No Show, % No Show, % Conversão × Mês analisado | Mês anterior | Variação.
2. **Por closer:** Closer | Marcadas | Feitas | Ganhos | Perdas | Agendou | Reagendou | No Show | % No Show |
   % Conversão | Feitas ÷ marcadas | Conversão fechada | Ganhos ÷ marcadas (o funil do Resumo Geral na mesma tabela).
3. **Por SDR:** SDR | Feitas P0 | Feitas P1 | Feitas P2 | Total feitas | Ganhos | No Show | % Conversão | % No Show |
   A pagar (R$) + linha Total; mês atual × anterior; Custo do SDR por venda; Participação nas vendas (Parte 3).
4. **Por origem:** Origem | Marcadas | Feitas | Ganhos | No Show | % Conversão (origens de `LEAD_SOURCE_LABELS`).
5. **Conferência:** Reuniões sem resultado · Realizadas repetidas do mesmo lead. ("Sem SDR/origem" e "sem perfil"
   da planilha não existem no CRM: os dois são obrigatórios.)
6. **Conversão por perfil:** Perfil | Feitas | Ganhos | % Conversão | % das feitas (P0, P1, P2, Descobrindo renda).
7. **Meta e ritmo do mês:** Meta de ganhos do mês, Ganhos até agora, Faltam, % da meta, Dias restantes, Ritmo
   necessário (ganhos/dia), Ritmo atual (ganhos/dia), Projeção do mês (ganhos), Situação (Parte 4).

## Partes

| # | Parte | Depende de | Status |
|---|---|---|---|
| 1 | Contas e dados: blocos 1, 2, 4, 5 e 6 (shared + API) | nada | ✅ 02/12 |
| 2 | Tela "Painel comercial" (liderança) com esses blocos | Parte 1 | ✅ 02/12 |
| 3 | Por SDR com A pagar, custo por venda e participação (bloco 3) | Parte 1 + perguntas 1 e 2 (Igor, 02/12: "1B, 2A") | ✅ 02/12 |
| 4 | Meta e ritmo (bloco 7) | Parte 2 + fórmulas da planilha (lidas em 02/12) | ✅ 02/12 (branch, sem PR) |
| 5 | % No Show = no show ÷ marcadas no Dashboard, Relatórios e exportações | nada (Gabriel, 02/12: "Sim, em tudo") | ✅ 02/12 |

### Parte 1 — Contas e dados

**Arquivos:** criar `packages/shared/src/painel.ts` (+ entrada `./painel` no `package.json` do shared),
`packages/shared/test/painel.test.ts`, `apps/api/src/finance/painel.ts`, `apps/api/src/finance/painel.service.ts`,
`apps/api/test/painel.e2e.test.ts`; alterar `reports.controller.ts` (rota) e `finance.module.ts` (provider).

**Interfaces (o que as outras partes usam):**

```ts
// packages/shared/src/painel.ts
export type Contagem = {
  marcadas: number; feitas: number; ganhos: number; perdas: number;
  agendou: number; reagendou: number; noShow: number;
};
export type PainelDTO = {
  mes: string;            // 'AAAA-MM'
  mesAnterior: string;
  resumo: { atual: Contagem; anterior: Contagem };
  porCloser: (Contagem & { id: string; name: string })[];
  porOrigem: (Contagem & { origem: string })[];          // chave de LEAD_SOURCE_LABELS
  porPerfil: { perfil: string; feitas: number; ganhos: number }[];  // P0, P1, P2, DESCOBRINDO, nesta ordem
  conferencia: { semResultado: number; repetidas: number };
};
/** Pontos-base (1640 = 16,4%); `null` quando o divisor é zero (a tela mostra "-"). */
export function taxa(parte: number, todo: number): number | null;
export const noShow = (c: Contagem) => taxa(c.noShow, c.marcadas);
export const conversao = (c: Contagem) => taxa(c.ganhos, c.feitas);
export const feitasPorMarcadas = (c: Contagem) => taxa(c.feitas, c.marcadas);
export const ganhosPorMarcadas = (c: Contagem) => taxa(c.ganhos, c.marcadas);
export const conversaoFechada = (c: Contagem) => taxa(c.ganhos, c.ganhos + c.perdas);
/** "+12", "-15", "0"; com `pp`, "+6,8 pp". `null` de um dos lados devolve "-". */
export function variacao(atual: number | null, anterior: number | null, pp?: boolean): string;

// apps/api/src/finance/painel.ts
export async function painelDados(tx: Tx, mes: string, agora: Date): Promise<PainelDTO>;
```

Rota: `POST /reports/painel` `{ month?: 'AAAA-MM' }` (sem mês = o atual; mês futuro 400 "Escolha um mês que já
passou", como `window`), `@Can('report:all')` (conferido em 02/12 em `sh/permissions.ts` da `release/v0.31`: SDR e Closer não
têm, só a liderança; os demais recebem 403), dentro de `withUser`, `Cache-Control: no-store` do padrão. Auditoria `report.painel` sem
dados. Uma consulta com um CTE das reuniões classificadas e `count(*) filter(...)` por bloco (sem função por linha).

- [x] Teste do shared (falha primeiro): `taxa(30, 183) === 1639`, `taxa(41, 130) === 3154`, `taxa(0, 0) === null`,
      `conversaoFechada({ ganhos: 41, perdas: 49, ... }) === 4556`, `variacao(183, 198) === '-15'`,
      `variacao(40, 28) === '+12'`, `variacao(1639, 960, true) === '+6,8 pp'`, `variacao(null, 5) === '-'`.
- [x] Implementar `painel.ts` do shared. `pnpm --filter @npac/shared test -- painel` verde.
- [x] Teste da API (falha primeiro), com reuniões criadas pelo seed do próprio arquivo, num mês fixo:
      lead A (2 realizadas, lead em Venda) → 2 marcadas, 1 feita, 1 ganho, 1 repetida; lead B (realizada, Agendou
      Pagamento) → agendou; lead C (realizada, Em follow-up) → perda; lead D (no-show); lead E (remarcada); lead F
      (passada sem resultado); lead G (futura); lead H (cancelada, não entra); lead I (apagado, não entra).
      Espera `resumo.atual = { marcadas: 8, feitas: 3, ganhos: 1, perdas: 1, agendou: 1, reagendou: 1, noShow: 1 }`,
      `conferencia = { semResultado: 1, repetidas: 1 }`, e a soma das linhas de `porCloser` e de `porOrigem` igual ao resumo.
- [x] Mais 4 casos: reunião às 23:30 do último dia do mês (Brasília) fica no mês; a primeira realizada do lead em
      outubro e a segunda em novembro → novembro tem 1 marcada, 0 feitas, 1 repetida; venda estornada (lead volta a
      Em follow-up) → vira perda; SDR e closer recebem 403.
- [x] Implementar `painelDados` e a rota. `pnpm --filter @npac/api exec vitest run test/painel.e2e.test.ts` verde;
      `test/reports.e2e.test.ts` continua verde sem mexer em `reports-legacy.ts`.
- [x] `pnpm lint && pnpm typecheck`, commit, PR `feat(NPAC-97): contas do painel comercial`.

**Pronto quando:** os dois arquivos de teste passam e o PR está verde no CI.

**Como ficou (02/12):** a rota valida o mês com `mesDoPainel` (em `painel.ts`), não com `window`: o painel é sempre o mês
inteiro, também o atual. `porCloser` e `porOrigem` trazem só quem tem reunião no mês (a mais marcada primeiro; empate
por nome e pela ordem de `LEAD_SOURCES`); `porPerfil` traz sempre as quatro linhas. O cenário do teste chama `painelDados`
com um "agora" fixo (dia 20 do mês), porque "futura" e "sem resultado" dependem do relógio; pela rota, num mês fechado,
a futura já conta como sem resultado. Casos a mais: realizada cancelada não vale como primeira; mês sem reunião.

### Parte 2 — Tela

**Arquivos:** criar `apps/web/app/(app)/(comercial)/relatorios/painel/page.tsx` (servidor),
`apps/web/components/painel-comercial.tsx` (sem `'use client'`), `apps/web/components/painel-mes.tsx` (cliente, só o
seletor de mês com `startNavProgress` + `router.push('?mes=AAAA-MM')`), CSS `.pc-*` em `globals.css`,
`apps/web/e2e/painel-comercial.spec.ts`, `e2e/mobile-layout-painel.spec.ts`, `e2e/capturas-painel.spec.ts`; alterar
`components/reports.tsx` (link "Painel comercial" no topo, só `head`), `shell/nav-menu.tsx` (Ctrl+K, só liderança),
`sh/novidades.ts`, `CLAUDE.md`.

- [x] **Antes do código:** protótipo estático em `docs/prototipos/npac-97/` (dados de novembro da planilha), capturas
      em 1440 e 375 px, claro e escuro, para o Gabriel aprovar. Régua: Linear e Attio; tabela pura já foi reprovada em
      Renovações ("meio sem graça"). Opções A, B, C e D; o Gabriel escolheu a **D** ("mistura da A com a B", 02/12).
- [x] e2e (falha primeiro): Diretoria e Head abrem Relatórios → "Painel comercial" e veem os títulos dos blocos 1, 2,
      4, 5 e 6 com os rótulos exatos acima; trocar o mês muda os números; SDR e closer não veem o link e a rota dá a
      tela de 404; divisor zero mostra "-".
- [x] Implementar a página (lista de meses de `GET /reports/months`; `?mes=` inválido cai no mês atual) e os blocos.
      Abaixo de 900 px de página as linhas viram cartão; nada rola de lado em 375, 768, 1024 e 1440.
- [x] Cores do `CLAUDE.md`: dourado só em progresso e seleção, vermelho só em atraso e erro, variação negativa em
      texto neutro com o sinal (não é erro). Contraste 4,5:1 nos dois temas.
- [x] Medir o JS de `/leads` (< 150 KB; hoje 149,93): o link no menu é servidor, não pode somar.
- [x] Novidade em `NOVIDADES` (`para: 'comercial'`, `cargos` Head; Diretoria vê tudo), `CLAUDE.md`, capturas nas 4
      larguras, PR, ITODEV com `diretor` e `ana`.

**Como ficou (02/12):** opção D (painel escuro do Resumo, cartões por closer, Por origem com barras, perfis em
ladrilhos, "Por SDR" e "Meta e ritmo do mês" como lugar reservado "Em breve"). O CSS ficou só da rota
(`relatorios/painel/painel.css`, como o `chat/chat.css`), não em `globals.css`: nada pesa nas outras telas. Quebras por
container query da página (899 e 520 px). `?mes=` só aceita os meses da lista (do atual até o primeiro com dado).

**Pronto quando:** `pnpm --filter @npac/web e2e e2e/painel-comercial.spec.ts e2e/mobile-layout-painel.spec.ts` verde e as
capturas do ITODEV batem com o protótipo aprovado.

### Parte 3 — Por SDR, a pagar e custo por venda

Linhas por `leads.sdr_id` com as mesmas contas, mais: Feitas P0/P1/P2 (perfil **atual** do lead), **A pagar** = soma de
`MEETING_VALUE_CENTS` das feitas (a expressão `meetingValue` de `reports.service.ts`), renda extra do mês
(`sdrSaleBonus`, já com a regra do boleto do NPAC-96), **R$ por venda** = (a pagar + renda extra) ÷ ganhos (7B),
**% das vendas** = ganhos do SDR ÷ ganhos de todos os SDRs, e as mesmas colunas do mês anterior.

- [x] Respostas do Igor em 02/12, "1B, 2A": (1B) o closer dono do próprio lead não recebe o valor da reunião: muda a
      conta de quem recebe e vira o pedido próprio **NPAC-98** (não é desta parte); (2A) Evento e Sala Secreta pagam o SDR
      dono, como hoje: nenhuma origem sai do pagamento.
- [x] Teste de consistência (`api/test/painel.e2e.test.ts`, bloco "Por SDR"): para cada SDR e um mês fechado, o
      `aPagarCents` do painel = `metrics.meetingValueCents` de `/reports/search` com `sdrId` e o mesmo mês (também o mês
      anterior). Desde o NPAC-83 a realizada conta pela data da reunião, então a ressalva "resultado marcado no próprio
      mês" não é mais preciso.
- [x] Testes: SDR com 0 ganhos → "Custo do SDR por venda" mostra "-"; soma da "Participação nas vendas" = 100% (ou "-"
      sem ganhos); as linhas somam o Resumo; SDR só com renda extra no mês também aparece (`shared/test/painel.test.ts` e
      o e2e da API).
- [x] `PainelDTO.porSdr` e o bloco na tela; novidade `npac-97-painel-por-sdr`, `CLAUDE.md`, ITODEV.

**Como ficou:**
- Linhas por `leads.sdr_id` (todo lead tem dono), com as mesmas contas por reunião do resto do painel e Feitas P0/P1/P2
  pelo perfil atual. Entra quem teve reunião ou renda extra no mês **ou no anterior**; ordem: mais ganhos, mais marcadas,
  nome. Cada SDR traz `atual` e `anterior` (`SdrMes`); a linha Total e as contas saem de `sh/painel.ts` (`somarSdrs`,
  `custoPorVenda`, `participacao`, `brl`).
- **A pagar** = `valorReunioesPorSdr` (`reports.service.ts`), que agrupa pelo SDR os mesmos `baseCtes`/`calls` e a mesma
  expressão `valorReunioes` do `metricsSql` (Dashboard, Relatórios e Excel do NPAC-95). O NPAC-98 mudou quem
  recebe (`meetingValue`: o closer dono do próprio lead recebe R$ 0) e o painel mudou junto; o teste de consistência avisa se divergir.
  **Renda extra** = `sdrSaleBonus(..., team: true).bySdr` (sem o boleto, NPAC-96), pela data da marcação.
- A renda extra inclui a da venda direta (NPAC-65), que não tem reunião: entra no custo por venda do SDR, mas o ganho dela
  não entra no divisor (venda direta fica fora do painel, decisão (d)).
- Tela: tabela com os rótulos da planilha e o mês anterior embaixo de cada número, em cinza, e uma nota com as duas
  contas; até 899 px de página cada SDR (e o Total) vira um cartão com 4 colunas (3 no celular).

**Pronto quando:** os testes passam e o total "A pagar" do painel bate com a aba "Equipe" do Excel do NPAC-95 no mesmo mês.

### Parte 4 — Meta e ritmo

Migration nova (próxima livre no dia; conferir o `when` do journal): `comercial_metas (mes text primary key check
(mes ~ '^\d{4}-\d{2}$'), ganhos int not null check (ganhos between 1 and 9999), version int, updated_by text,
updated_at timestamptz)`; RLS: lê e grava só a liderança (`(select app_role()) = 'HEAD'`, que cobre a Diretoria);
`npac_app` sem DELETE. `PUT /reports/painel/meta { month, ganhos, version }` (409 `VERSION_CONFLICT`), auditoria
`report.meta.set` só com o mês. Na tela, o campo salva ao sair (padrão do módulo) com o "Salvo".

**Fórmulas lidas na planilha em 02/12/2026** (trocam as contas deduzidas dos valores):

| Célula | Fórmula |
|---|---|
| Meta de ganhos do mês | digitada |
| Ganhos até agora | os Ganhos do Resumo do mês |
| Faltam | `MÁXIMO(0; meta − ganhos)` |
| % da meta | `SEERRO(ganhos ÷ meta; "-")` |
| Dias restantes | `SE(HOJE() >= início do mês seguinte; 0; SE(HOJE() < início do mês; dias do mês; início do mês seguinte − HOJE()))`. Hoje conta como restante; zero aparece como "-" |
| Ritmo necessário (ganhos/dia) | `SEERRO(faltam ÷ dias restantes; 0)`, uma casa |
| Ritmo atual (ganhos/dia) | `SEERRO(ganhos ÷ (dias do mês − dias restantes); 0)`, uma casa; no dia 1º dá 0 |
| Projeção do mês (ganhos) | `ARRED(ritmo atual × dias do mês; 0)`, com o ritmo sem arredondar |
| Situação | sem meta "Defina a meta"; projeção ≥ meta "No caminho"; senão "Atrasado" (fundo vermelho claro) |

Conferência, novembro/2026 fechado: meta 70, ganhos 41, faltam 29, 58,6%, dias restantes "-", ritmo necessário 0,0, ritmo
atual 1,4, projeção 41, "Atrasado".

- [x] Fórmulas das 9 células copiadas da planilha (02/12).
- [x] Teste do shared: novembro, dia 1, dia 10 e último dia de um mês de 30, mês futuro, meta vazia, meta batida.
- [x] Migration 0105 + teste de RLS (`db/test/comercial-metas.test.ts`): SDR, closer e Acompanhamento não leem nem gravam;
      o teste-guarda do `rls-por-consulta` varre as políticas novas.
- [x] API, tela, e2e (Head digita 70 → recarrega → continua 70; 409 com duas pessoas; SDR e closer não veem), novidade
      `npac-97-meta-e-ritmo`, `CLAUDE.md`.
- [ ] PR na release depois da v0.33 (a sessão do NPAC-99 também cria uma 0105: quem entrar por último renumera e refaz o
      `when`) e conferência no ITODEV.

**Como ficou:**
- O bloco fica no lugar reservado do desenho aprovado (ao lado de Conversão por perfil): o arco dourado com a "% da meta",
  o campo da meta, os outros números na ordem da planilha e a Situação embaixo, vermelha só em "Atrasado".
- O bloco da meta é mais alto que os ladrilhos de perfil numa linha só; por isso, no computador (página ≥ 900 px), a
  Conversão por perfil passou a 2 por linha. Números e rótulos dela não mudaram.
- A `version` 0 no `PUT` quer dizer "ainda sem meta". No 409 a tela mantém o número da outra pessoa e avisa com a frase que
  o Acompanhamento já usa ("Outra pessoa mudou este campo; o valor dela foi mantido.").
- Meta de mês fechado pode ser digitada e corrigida; de mês futuro não, porque o seletor não oferece (400, como a leitura).
- Pela regra da tabela (1 a 9999, sem DELETE), a meta gravada se troca, mas não se apaga: campo vazio avisa "Digite um
  número inteiro de 1 a 9999.".
- Igual à planilha: no dia 1º a Situação é sempre "Atrasado", porque o ritmo ainda é 0.

**Pronto quando:** com a meta 70 e os dados de teste de novembro, a tela mostra os 9 valores da planilha.

### Parte 5 — % No Show nas telas que já existem (decisão (a))

Hoje `noShowBps = no show ÷ (realizadas + no show)` em `metricsSql` e em `people` (por closer). Passa a
`no show ÷ marcadas`, as duas pela data da reunião no período. Toca: `reports.service.ts` (CTE `calls` ganha
`scheduled_at`; `metricsSql`, `people`), `test/reports-legacy.ts` (**a cópia congelada muda no mesmo PR**, regra do
`CLAUDE.md`), `sdr-report.ts:271` (`noShowRate`, Excel do NPAC-95), `components/reports.tsx:64, 557, 973` (o texto
"das reuniões decididas" vira "das reuniões marcadas"), CSV de `exportReport`. "Comparecimento" (`attendanceBps`) não
muda, então Comparecimento + No-show deixa de somar 100%: conferir as telas onde aparecem lado a lado.

- [x] Aprovado pelo Gabriel em 02/12 ("Sim, em tudo"). Novidade `npac-97-no-show-marcadas` para `comercial`.
- [x] Teste: 30 no-shows em 183 marcadas → 1639 (`api/test/no-show-marcadas.e2e.test.ts`: painel, busca, linha do
  closer, SDR, CSV e Excel); o `reports.e2e.test.ts` passa com a cópia nova.
- Feito: `noShowBps` = `round(no show ÷ marcadas)` pela `scheduled_at` (resumo e Por closer; a linha do closer entra
  também quando só tem reunião marcada no período), `null` sem marcada (tela "-", CSV célula vazia, Excel "Sem dados no
  período"). Na tela, no formato do painel ("16,4%"): "No-show X das reuniões marcadas" no Funil e "das marcadas" em
  Relatórios; o Comparecimento ganhou "das decididas". No **mês corrente** o Dashboard vai até hoje e o painel conta o
  mês inteiro (com as reuniões futuras): o % só é igual num mês fechado ou sem reunião futura marcada.

**Pronto quando:** Dashboard, Relatórios, CSV e Excel mostram o mesmo % que o painel para o mesmo mês.

## Falta saber

1. Quando o próprio closer marcou a reunião (o lead é dele), ele recebe o valor da reunião como SDR, como o Murilo
   (NPAC-90), ou não recebe, como na planilha? (pergunta já enviada em 01/12)
2. Lead de Evento ou Sala Secreta que subir para o CRM fica com um SDR dono (o importar pede um). Esse SDR recebe pela
   reunião feita, ou Evento e Sala Secreta não pagam SDR, como na planilha ("Leads que não vieram de SDR")? Se não
   pagam, é regra nova de pagamento (mexe no Dashboard e no Excel do NPAC-95) e vira pedido próprio.
3. ✅ Meta e ritmo: respondido pelas fórmulas da planilha em 02/12 (Parte 4).

## Decisões nossas (a conferir com o Gabriel)

- (a) ✅ **Confirmada pelo Gabriel em 02/12 ("Sim, em tudo"):** o 4A troca o % de no-show também nas telas e
  exportações de hoje (Parte 5), para não haver dois números.
- (b) O painel compara sempre **mês inteiro × mês anterior inteiro**, como a planilha (o Dashboard compara os mesmos dias).
- (c) Feita = só a primeira realizada do lead (NPAC-83); o ganho conta no dia dela. Ganho/Agendou/Perda saem da
  **etapa atual** do lead, então o número de um mês passado muda quando o lead anda, e venda marcada pelo SDR que o
  closer ainda não registrou (lead já em Venda) conta como ganho.
- (d) Venda direta (sem reunião, NPAC-65) fica fora do painel, como ficaria fora da planilha (não há linha de reunião).
- (e) "Reagendou" = resultado "Remarcada". Trocar a data de uma reunião que ainda não aconteceu não deixa linha: ela
  conta só na data nova (na planilha vira duas linhas).
- (f) Perfil usado = o atual do lead (regra de hoje do relatório); "Descobrindo renda" aparece como linha (vale R$ 0).
- (g) O bloco "Por origem" mostra **todos** os leads por origem; "fora de SDR" depende da pergunta 2.
- (h) Sem exportação do painel nesta entrega (o Excel do NPAC-95 já cobre o pagamento).

## Pontos de atenção na revisão

- Fuso: reunião nas últimas horas do último dia do mês (teste na Parte 1).
- Lead com duas realizadas em meses diferentes: o segundo mês não ganha "feita" (teste na Parte 1).
- Lead anonimizado (LGPD) continua contando; lead apagado não.
- Só 26 reuniões em prod em novembro: tabelas quase vazias e divisores zero são o caso comum hoje.
- Nenhum nome de lead, telefone ou e-mail sai nesta rota: só contagens e nomes da equipe.
