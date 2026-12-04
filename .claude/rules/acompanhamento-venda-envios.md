---
paths:
  - 'apps/api/src/mentoria/venda/**'
  - 'apps/api/src/mentoria/envios*'
  - 'apps/api/src/mentoria/fila*'
  - 'apps/api/src/mentoria/onboarding*'
  - 'apps/api/src/finance/finance.service.ts'
  - 'apps/api/test/mentoria-v2-venda*'
  - 'apps/api/test/mentoria-v2-envios*'
  - 'apps/web/components/acompanhamento/envios*'
  - 'apps/web/components/acompanhamento/fila*'
  - 'apps/web/app/*/acompanhamento/envios/**'
  - 'apps/web/e2e/acompanhamento-venda*'
  - 'apps/web/e2e/acompanhamento-envios*'
  - 'packages/db/test/mentoria-venda*'
  - 'packages/db/test/mentoria-envios*'
  - 'packages/shared/src/mentoria/fila.ts'
  - 'apps/api/src/mentoria/avisos.scheduler.ts'
---

# Acompanhamento: venda vira mentorado e envios físicos

- **Venda vira mentorado** (NPAC-56, Parte 1, 0077; Eduarda 1A–5A): `insertSale` (`api/finance/finance.service.ts`) recebe
  `InscricaoDaVenda` (`api/mentoria/venda/inscricao-da-venda.ts`, exportado pelo `MentoriaModule` com o `AvisosScheduler`)
  e, se o produto tem `products.mentoria` (`RDV`/`2M`/`6M`; Admin > Produtos "Vira mentorado", "Não" = nulo; a 0077
  preencheu os de mentoria pelo código ou nome, como a 0066), cria a inscrição **na transação da venda** (G9): decifra o
  contato do lead (chave do comercial), cifra com a do Acompanhamento (AAD da pessoa) e chama
  `mentoria_inscricao_da_venda` (SECURITY DEFINER; só quem criou a venda, venda não estornada e sem inscrição): ONBOARDING,
  INDIVIDUAL, sem responsável, `data_compra` = dia de Brasília do `closed_at`, valor = total, forma Cartão/Pix/Boleto/Parcial,
  pessoa 1 com nome, WhatsApp, e-mail e Instagram, as 6 etapas, histórico `inscricao.criada_pela_venda` e auditoria
  `mentoria.inscricao_da_venda` (sem nome nem e-mail). Falhou: 409 "Não foi possível criar o mentorado no Acompanhamento.
  Tente de novo; se continuar, avise a liderança." e a venda inteira volta (o log leva só o código do erro). Vale para
  `POST /finance/deals` e o cadastro em Venda Fechada com a venda; o mesmo `requestKey` não duplica; vendas de antes da 0077
  não viram (M2); pessoa já mentorada ganha outra inscrição (M3). Depois do commit, `avisos.rearm()` (venda e estorno).
  `mentoria_inscricoes.deal_id` **sem FK** (a FK travaria o `truncate deals` dos testes; venda não se apaga), único quando
  não nulo; só o banco grava (gatilho `mentoria_inscricoes_venda_guarda`, que também recusa mudar `status_financeiro` de
  inscrição com venda: 400 "A situação do pagamento vem das parcelas do comercial"). **Estorno** (gatilho
  `deals_mentoria_estorno`): a inscrição vira CANCELADO (pausa aberta fecha no dia), nada é apagado, histórico
  `inscricao.cancelada_pelo_estorno` e auditoria. **Situação do pagamento** `mentoria_status_financeiro(inscricao)`: sem venda
  a coluna; com venda QUITADO (nada em aberto), EM_ATRASO (parcela sem baixa vencida) ou EM_DIA; nulo para quem não vê. Ficha
  e CSV leem por ela; a ficha traz `dealId`, mostra o selo "Veio da venda de DD/MM" e o Financeiro só leitura. **Fila**:
  `NOVA_INSCRICAO` (`nova-inscricao:<inscrição>`, inscrição com venda sem responsável e não cancelada; só de quem é Admin,
  `SO_ADMIN` em `sh/mentoria/fila.ts`; o painel tem o seletor "Responsável" e "Já tem inscrição: <mentoria>, <status>"
  pelo índice cego, `jaTem` no DTO) e `VENDA_ESTORNADA` (`venda-estornada:<inscrição>`, CANCELADO com o histórico do estorno;
  da responsável ou do perfil; sai com "Visto", `FILA_FEITO_MANUAL`). Push: nova à Admin (selo; sem nenhuma, a Diretoria) e
  estornada à responsável, uma vez cada (`mentoria_avisos_candidatos`). O closer só executa a função: não lê o módulo (404
  na ficha). Testes: `db/test/mentoria-venda.test.ts`, `fila-equivalencia` (bloco NPAC-56), `api/test/mentoria-v2-venda.e2e.test.ts`,
  `e2e/acompanhamento-venda.spec.ts`. Venda de RDV/2M/6M nos testes do comercial agora também cria inscrição.

- **Envios físicos** (NPAC-56, Parte 2, 0078; protótipo aprovado pelo Gabriel, "A", capturas em
  `docs/acompanhamento/prototipo/envios/`): cargo **Envios** (perfil `ENVIOS` no Acompanhamento, a Maria; `sh/cargos.ts`,
  convidado pela Admin do módulo na aba Perfis) que **não lê nada pela RLS**: tudo por funções SECURITY DEFINER. Lista
  `mentoria_envios_lista(agora)` (nomes, endereço cifrado, CEP, foto só do presente ainda não entregue; a gestão vê só o que
  a RLS dela deixa) e escrita `mentoria_envio_marcar(inscricao, tipo, envio, version, status, data, rastreio, agora)`
  (advisory lock, 409 por versão, mensagens em português, histórico só com nomes de campo); as duas e o push leem a interna
  `mentoria_envios_calc`. Entram sozinhos: a **Caixa** quando a etapa está pendente e o formulário do endereço foi marcado
  (ou a Boas-vindas dispensada), o **presente da família** quando a foto da família chega; Caixa e presente sem linha vêm com
  `id` nulo e versão 0 e ganham a linha na primeira marcação (ler não grava). Kit e certificado: "Novo envio" da gestão
  (`POST mentoria/envios`, Admin, Acompanhamento e Operação). A Caixa entregue conclui a etapa CAIXA (gatilho
  `mentoria_caixa_segue_envio`, também pelo `PUT …/caixa` do Onboarding). Entregues somem depois de 30 dias. API
  `envios.controller.ts` (`GET mentoria/envios`, `POST mentoria/envios/marcar`); fora disso, de `mentoria/eu` e da foto do
  presente (`mentoria_envio_foto_ve` na política de `mentoria_midia`), o cargo recebe 404 (o `PADRAO` do `PerfilGuard` não
  inclui ENVIOS). Web: `/acompanhamento/envios` (`components/acompanhamento/envios.tsx`, `soEnvios`/`veEnvios` em
  `lib/acompanhamento.ts`): o cargo entra direto nela (`/acompanhamento` redireciona), menu, barra do celular e Mais só com
  ela, sem a busca do topo; a gestão vê "Abrir ficha" e "Novo envio". Fila: `ENVIAR_CAIXA` vai ao perfil Envios quando há
  alguém ativo nele (`mentoria_tem_envios()`), senão à Operação; push "Tem envio para hoje" às 8h (`envios:<dia>`, a quem é
  Envios, havendo algo a enviar; `ENVIOS_PAYLOAD` no `avisos.scheduler.ts`). Testes: `db/test/mentoria-envios.test.ts`,
  `fila-equivalencia` (bloco Parte 2), `api/test/mentoria-v2-envios.e2e.test.ts`, `e2e/acompanhamento-envios.spec.ts`.
