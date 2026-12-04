---
paths:
  - 'apps/api/src/admin/**'
  - 'apps/api/src/auth/**'
  - 'apps/api/src/mail/**'
  - 'apps/api/src/mentoria/perfi*'
  - 'apps/api/src/mentoria/mentoria.guard.ts'
  - 'apps/api/test/{access,acesso,admin,auth,cargos,carteira,convite,duas-areas,mail,password,ultimo-uso}*'
  - 'apps/web/components/{admin,access-requests,acessos-card,areas-conta,cargo-field,cargo-tag,role-tag,tag-acesso}.tsx'
  - 'apps/web/components/login/**'
  - 'apps/web/components/acompanhamento/perfis*'
  - 'apps/web/app/*/login/**'
  - 'apps/web/app/*/*/admin/**'
  - 'apps/web/lib/{equipe,access-requests,admin-tabs,login-path,last-user,session,otp-input}.ts'
  - 'apps/web/e2e/{access,acesso,admin,duas-areas,esqueci,login}*'
  - 'apps/web/proxy.ts'
  - 'packages/shared/src/{areas,cargos,acessos,alcance,permissions}.ts'
  - 'packages/shared/src/schemas/account.ts'
  - 'packages/shared/test/{areas,cargos,acessos,permissions}*'
  - 'packages/db/src/schema/{areas,auth,access-requests}.ts'
  - 'packages/db/test/{areas,cargos,carteira,access}*'
  - 'scripts/caixa-falsa.mts'
  - 'packages/db/src/reset-password.ts'
  - 'apps/web/components/acompanhamento/acessos.tsx'
  - 'apps/web/e2e/acompanhamento-carteira*'
---

# Acessos, cargos, áreas, login, senha e e-mail

- **Regra única de quem gerencia quem** (NPAC-54, Fase 2, 0073): função pura `podeGerenciar` em `sh/areas.ts`
  (`@npac/shared/areas`, sem zod) e a gêmea em SQL `area_regra`, que rodam o **mesmo arquivo de casos**
  (`packages/shared/test/areas-casos.ts`, nos testes `shared/test/areas.test.ts` e `db/test/areas-regra.test.ts`, que
  compara veredito e frase): mudou uma, mude a outra e os casos. A Diretoria (Mestre) faz tudo, menos mexer no próprio
  cargo; o Head de cada área (Head do Comercial; Admin do Acompanhamento) vê e gerencia só as contas com vínculo na área
  dele, convida e aprova com cargo dessa área, **nunca dá nem tira Head/selo** (D9), não mexe em outro Head e, em conta com
  duas áreas, só troca o cargo da área dele (senha, MFA, desativar e e-mail só a Diretoria, M5). Pôr ou tirar área e dar
  Diretoria: só a Mestre. Respostas: invisível 404, enxerga mas não pode 403 com o motivo (`MOTIVO`), o próprio cargo 400.
  Na API: `admin/areas.ts` (`lerContas`/`lerConta` por `area_contas()`, `aplicar`, `definirMembro`/`removerMembro`/
  `definirMestre`, que auditam `area.membro.definido`/`removido`/`area.mestre.definido` com área, cargo e Head) e a guarda
  `@Gerente()` (Diretoria ou Head de alguma área; comercial sem isso 403, Acompanhamento sem o selo 404) em
  `admin/users` e `admin/access-requests`; transferir leads continua do comercial (`admin:manage`). No banco,
  `area_definir_membro`, `area_remover_membro`, `area_definir_mestre`, `area_gerencia` e `push_purge_user` decidem por
  `area_decidir` (regra com quem está logado). A API não grava mais `user.role`: conta nova é INSERT + `area_definir_membro`;
  troca de cargo vai pelas funções. `GET admin/users` traz `mestre`, `areas` (o Head vê só as da área dele) e `outraArea`;
  `/api/me` traz `mestre` e `areas`, e `modules.mentoria` vem do vínculo. Na RLS, `app_role()` devolve `'HEAD'` para
  DIRETOR (0021).
- **Registro de acessos** (D10, D11): `GET admin/acessos?page=` (`admin/acessos.ts`), só a Diretoria (demais 404), 20 por
  página, lido do `audit_log`: conta criada, pedido aprovado/recusado, cargo, Head/selo, área posta/tirada, Diretoria,
  senha, MFA, desativar/reativar; cada linha com `tipo`, `ator`, `alvo` (nomes lidos da conta na hora), `area`, `cargo`,
  `head`. Logins e o resto da auditoria ficam fora. `admin.user.update` com `registro: 2` (desde a Fase 2) só entra se
  mudou `ativo`; o cargo vem de `area.*`. Tela (Fase 3, opção 2A, D13): quadro "Acessos" no topo de Admin → Usuários, só
  a Diretoria, 5 linhas + "Ver tudo" (janelinha paginada) + "novo" (cookie `npac_acessos_<hash>`, `Path=/admin`, só o maior
  id visto); frase montada por `fraseAcesso`/`quandoAcesso` (`sh/acessos.ts`, tipos `Acesso`/`TIPOS_ACESSO` também lá).
  A Diretoria filtra a Equipe por área ("Comercial | Acompanhamento | Todas", lembrado em `npac_f_admin_*`).
- **Equipe por área na tela** (NPAC-54, Fase 3, 19/11/2026, D13 = "1A, 2A, 3A"): a aba Perfis do módulo
  (`components/acompanhamento/perfis-admin.tsx`) é a equipe do Acompanhamento pelas rotas `admin/users` e
  `admin/access-requests` (o Admin do módulo é o Head da área): "Convidar" no topo da página abre janelinha (campo
  "Perfil"), pedidos de acesso só do Acompanhamento, perfil por `PUT mentoria/perfis`, "Nova senha" e
  "Desativar"/"Reativar" na linha; o interruptor de Admin só para a Diretoria. A tela esconde o que `podeGerenciar` recusa e
  mostra a frase da regra; quem decide é a API. **"Entrou há X"** (D12, M12): `user.ultimo_uso` (0074), gravado pela
  `SessionGuard` via `UltimoUso` (`api/auth/ultimo-uso.ts`: no máximo 1 gravação a cada 15 min por pessoa e instância, e o
  UPDATE confere a data no banco); `user` fica fora do canal ao vivo; o Sair não apaga. Vem em `GET admin/users` como
  `ultimoUso`; frase `entrouHa` (`sh/acessos.ts`, dias de calendário de Brasília). e2e `e2e/acesso-por-area.spec.ts`.
- **Alcance "Só a carteira"** (NPAC-54, Fase 3B, 19/11/2026, 0075; Gabriel aprovou formulário, textos e (a)–(e)): no
  cargo Acompanhamento sem o selo, `area_membros.alcance` = `TODOS` (padrão, igual a antes) ou `CARTEIRA` (só as
  inscrições em que a pessoa é `responsavel_id`). Não é cargo novo: o perfil continua `ACOMPANHAMENTO` (guardas `@Perfis`,
  responsável, transferência e catálogos iguais). Grava pela regra única como troca de cargo: `area_definir_membro(…,
alcance)` (5 argumentos; a de 4 mantém o alcance), por convite, aprovação, `PATCH admin/users` e `PUT mentoria/perfis`
  (campo `alcance`; "Só a carteira" em outro cargo = 400); trocar o cargo ou dar o selo volta a `TODOS` (gatilho
  `area_membros_alcance` + CHECK). Recorte só no banco: `mentoria_so_carteira()`, `mentoria_ids_carteira()`,
  `mentoria_carteira_ok(inscricao)`; `mentoria_ve_todas()` exclui quem tem "só a carteira"; as políticas que liam
  `mentoria_ids_especialista()` leem `mentoria_ids_visiveis()` (Especialista + carteira); reuniões, tarefas, metas,
  check-ins e histórico do semáforo ganham `OR inscricao_id = any (carteira)`; funções por linha, semáforo, pausar,
  retomar, excluir reunião e sequência de check-ins recortam. Ela cria inscrição só com ela de responsável e não troca o
  responsável (política da inscrição; API força no cadastro e dá 403 na troca; ficha `pode.responsavel`). Fila só "Minha"
  (API força `escopo`), CSV só da carteira (RLS), push "a todos do perfil" sem ela (`mentoria_destinatarios`,
  `mentoria_avisos_candidatos.acomp_todos`), inscrição tirada da carteira some na hora. `GET mentoria/eu` traz
  `soCarteira`; `admin/users` e `/api/me` trazem `alcance`. Tela: nas listas, o selo "Acompanhamento"
  e a tag neutra "Carteira" ao lado (`.role-TAG`, `CargoTag`); no quadro "Acessos", a frase do cargo com a tag
  (`FraseAcesso.tag`). Nunca "Acompanhamento · só a carteira" (reprovado).
  **Escolha "Acessos"** (opção A, Gabriel 03/12/2026; `components/acompanhamento/acessos.tsx`, CSS `.acs*` em `modulo.css`,
  textos `ALCANCE_DICA`): quem dá o acesso lê as duas opções antes de escolher. Na aba Perfis, `AcessosCampo` é um campo
  igual ao do Perfil com o acesso atual; tocar abre as duas explicadas (folha de baixo até 767 px, menu preso ao campo
  depois; `<dialog>` com `menuitemradio`), só a escolha troca (setas, Esc, fora e rolar não mudam nada). Em "Convidar" e no pedido,
  `AcessosOpcoes` deixa as duas abertas (`radiogroup`, setas trocam). A lista vira uma linha por pessoa, com a coluna
  "Acessos", quando o cartão tem largura (container query `perfis`, não a da tela); sem ela o campo fica embaixo do Perfil
  e, no tablet em pé, ao lado.
  A tag das listas (`TagAcesso`, `components/tag-acesso.tsx`) explica com `ComDica` (`components/dica.tsx`, `.dica-tip`): abre
  **embaixo** da tag, com bico, no mouse, no foco e no toque (fica até tocar fora, tocar de novo ou rolar), liga por
  `aria-describedby`, na camada `popover`, sem passar da borda. `CargoTag` mora em `components/cargo-tag.tsx` (fora de
  `role-tag.tsx`, que entra no JS de `/leads`). Extras por pessoa
  (ex.: Envios) ficam para quando houver o primeiro extra real. Rótulos e regra pura em `sh/alcance.ts`
  (`@npac/shared/alcance`, fora de `cargos.ts` pelo peso de `/leads`). Testes: `db/test/carteira.test.ts`,
  `api/test/carteira.e2e.test.ts`, `e2e/acompanhamento-carteira.spec.ts`, `e2e/mobile-layout-acessos.spec.ts` (iPhone);
  capturas `CAPTURAS=<pasta> … e2e/capturas-carteira.spec.ts`.
- **Pessoa em duas áreas** (NPAC-54, Fase 4, 19/11/2026): só a Diretoria põe, troca ou tira alguém de uma área, por
  `PUT admin/users/:id/areas/:area` (`{ cargo, head? }`; `head` só no Acompanhamento, ausente mantém) e
  `DELETE admin/users/:id/areas/:area` (`definirArea`/`removerArea` em `admin/users.ts`; a última área não sai, 400). O
  Head recebe 404 na conta que não enxerga e 403 "Só a Diretoria põe ou tira alguém de uma área" na que enxerga.
  `PATCH` com cargo (`role`/`perfil`/`moduloAdmin`/`alcance`) de conta com duas áreas: a Diretoria recebe 400 (usa a
  rota por área; dar Diretoria e as caixas "Atua como" seguem pelo `PATCH`); o Head troca o cargo da área dele pelo
  `PATCH` (Comercial) ou pela aba Perfis (M5). O módulo é aberto pelo **vínculo**, não pelo resumo `role`:
  `MentoriaGuard` e `PerfilGuard` leem `lerAcesso` (`perfil.guard.ts`: perfil, selo, carteira e `membro` = Diretoria ou
  vínculo no Acompanhamento, uma consulta por pedido, guardada em `req.mentoriaAcesso`); o MFA do módulo (`session.guard.ts`)
  consulta o mesmo só em rota com `@RequiresMfa`, sem autenticador e com `MFA_LIGADO`. Rotas do comercial seguem pelo
  resumo (cargo comercial), sem consulta nova. Web: `modules.mentoria` (do vínculo) decide menu, `/`, Mais, 404 e o aviso
  de MFA (`precisaMfa`); quem tem as duas áreas navega como a Diretoria (menu do comercial + Acompanhamento) e cada tela de
  entrada leva à área dela. No Admin da Diretoria (`components/areas-conta.tsx`): "Adicionar a outra área" (select com
  os cargos da área que falta), numa conta com as duas um campo Cargo por área, o selo e "Tirar de uma área"; as
  etiquetas mostram o cargo de cada área. e2e `apps/api/test/duas-areas.e2e.test.ts`, `e2e/duas-areas.spec.ts`.
- **Fonte do cargo = `area_membros`** (NPAC-54, Fase 1, 0072; plano `docs/plans/acesso-por-area.md`, spec
  `docs/superpowers/specs/2026-11-19-acesso-por-area-design.md`): uma linha por (pessoa, área `COMERCIAL`/`ACOMPANHAMENTO`,
  cargo, `head`); a Diretoria é `user.mestre` (sem linha). Comercial: cargo SDR/CLOSER/HEAD, `head` = HEAD. Acompanhamento:
  cargo = perfil (nulo = "falta perfil"), `head` = selo de Admin. **`user.role` é resumo** calculado por gatilho
  (`area_sincronizar`: mestre → DIRETOR, senão o cargo comercial, senão ACOMPANHAMENTO; acerta as caixas de SDR, Closer e
  Acompanhamento). `app_role()`, `mentoria_perfil()`, `mentoria_perfil_de()`, `mentoria_admin()`, destinatários do push e
  aviso de formulário leem da fonte, com o mesmo resultado (`db/test/areas-equivalencia.test.ts`). Escrita só por
  `area_definir_membro`, `area_remover_membro`, `area_definir_mestre` (`area_gerencia` responde "pode mexer na conta"),
  com a regra única (item acima). Invariantes no commit: conta ativa que não é Diretoria tem
  vínculo; sempre uma Diretoria ativa. **Compatibilidade até a Fase 5**: escrita em `user.role` (API de hoje, seeds,
  testes) é traduzida para o vínculo (um cargo por pessoa, como antes); `mentoria_perfis` é visão (npac_app só lê; o dono
  do banco grava por ela) e `mentoria_definir_perfil` chama `area_definir_membro`. Coluna `mestre` só pelas funções.
- **Cargo em um passo** (11/11/2026, spec `docs/superpowers/specs/2026-11-11-cargos-design.md`): no
  Admin, um campo "Cargo" agrupado (Comercial: SDR, Closer, Head, Diretoria; Acompanhamento:
  Acompanhamento, Operação, Especialista, Mentor, Envios). Rótulos, dicas e o mapa cargo ↔ (`role`, perfil) em
  `sh/cargos.ts` (`@npac/shared/cargos`, sem zod); regra pura `resolverCargo`, aplicada por
  `api/admin/cargo.ts` em convite, aprovação de pedido e PATCH (mesmo schema `sh/schemas/account.ts`).
  Cargo do Acompanhamento grava `role = ACOMPANHAMENTO` + perfil (`mentoria_definir_perfil`) na mesma
  transação; sem perfil, 400. Sair do cargo apaga o perfil. "Atua como SDR/Closer" (`can_prospect`/
  `can_close`): Head/Diretoria escolhem as duas (sem vir, mantêm o que tinham); SDR e Closer, só a da
  outra função (NPAC-90, em `leads-e-etapas.md`); a do próprio cargo não sai (400) e o Acompanhamento é `f/f`
  (`caixasDoCargo` em `sh/cargos.ts`, `CHECK user_cargo_caixas` refeito na 0097).
  `GET /admin/users` traz `perfil`/`moduloAdmin` para a Diretoria e o Admin do Acompanhamento. A aba Perfis do módulo
  troca perfil (`PUT /mentoria/perfis` recusa `null`) e, desde a Fase 3 do NPAC-54, convida, aprova e desativa; "Peça ao
  Admin" fica para conta antiga sem perfil (selo "falta perfil"). O selo aparece como "Admin do Acompanhamento".

- Login por **usuário** (`/sign-in/username`, `[a-z0-9_.]{3,30}`, minúsculo); login por e-mail e
  `/is-username-available` desligados. Senha mínima 3 (provisório, decisão de 29/10/2026: no dev
  todas são `123`; as regras voltam no fim).
- **Pedido de acesso** (29/10/2026): `/login/solicitar` grava em `access_requests`, fora de `user`
  (pendente não loga). Quem aprova escolhe o cargo (regra única: a Diretoria vê todos e aprova em qualquer área; o
  Head de cada área vê e aprova só os da área dele, com cargo dessa área, M9);
  recusar apaga; expira em 7 dias; 3/hora por IP; resposta igual exista ou não o usuário (hash
  sempre, para o tempo não revelar). Guarda a **área** da tela (`access_requests.area`, 0068: `COMERCIAL` por
  `/login/solicitar`, `ACOMPANHAMENTO` por `/login/acompanhamento/solicitar`; `ACCESS_AREAS` em `sh/enums.ts`) e o
  Admin mostra a etiqueta (os do Acompanhamento aparecem também na aba Perfis do módulo, NPAC-54 Fase 3). A liderança segue redefinindo a senha no Admin;
  Diretoria trancada: `reset-password-cli.js <usuário> [--mfa]` no shell da api (`db/src/reset-password.ts`).
- **Esqueci minha senha por e-mail** (NPAC-50, 18/11/2026, plano `docs/plans/pedidos-18-11.md`, Fase 2):
  `/login/esqueci` (usuário ou e-mail) → `POST /api/auth/forgot-password` → e-mail "Crie a sua senha nova"
  com o botão "Criar senha nova" e `/login/nova-senha#t=<token>` (fragmento: não vai a servidor nenhum; sem
  e-mail ou usuário no link) → a tela confere o link ao abrir (`POST …/forgot-password/check` → usuário, para
  "Para o usuário ana", ou "Link vencido") → `POST /api/auth/forgot-password/reset` troca a senha, apaga `must_change_password`, derruba **todas** as
  sessões e devolve o usuário, e a tela entra pelo login normal (`signIn.username`, mesma auditoria e TOTP).
  Plugin `api/auth/password-reset.ts`: resposta igual e com piso de 400 ms exista ou não a conta; 3/hora por IP
  (rate limit da rota) e por conta (linhas `npac-reset:` em `verification`, advisory lock); link de uso único
  (DELETE … RETURNING), 1 h, só o SHA-256 no banco; trocar a senha mata os outros links da conta; conta
  desativada não recebe nem usa link; auditoria `auth.password_reset.requested`/`auth.password_reset` sem
  e-mail. `/request-password-reset` e `/reset-password` do Better Auth ficam em `disabledPaths`. Sem envio
  configurado, `GET forgot-password/status` diz `enabled: false`, o POST dá 404 e a tela manda pedir à liderança.
  Telas e textos seguem o protótipo do canvas "Login da equipe" (linha "Esqueci minha senha (fase 2)", 4 telas);
  "Enviar de novo" libera 1 minuto depois de cada envio. "Link vencido" e o aviso sem SMTP não estão no protótipo.
- **Envio de e-mail** (`api/mail/*`): `MailSender` (`MAIL_SENDER`, módulo global) com SMTP pelo nodemailer;
  variáveis `SMTP_HOST`, `SMTP_PORT` (465 = TLS; 587 = STARTTLS), `SMTP_USER`, `SMTP_PASS`, `MAIL_FROM` (Zod em
  `api/config/env.ts`; `MAIL_FROM` obrigatória com host; usuário e senha juntos). Gmail do sistema hoje
  (temporário, "2C"); Resend, SES ou Brevo = trocar as cinco variáveis. Sem `SMTP_HOST`, desligado. Envio sem
  `await` depois da resposta; `send` nunca lança e loga `e-mail enviado: <host>` ou `e-mail não enviado: <código>
<host>`, nunca destinatário ou texto. E-mail só com o primeiro nome (`mail/templates.ts`). Testes: `MemoryMailSender`
  em `test/helpers.ts`; caixa falsa SMTP+HTTP `scripts/caixa-falsa.mts` (`pnpm mail:caixa` no dev: SMTP 2525,
  mensagens em `http://localhost:2526/mensagens`), que o e2e sobe na porta da API + 25/26 (`e2e/esqueci-senha.spec.ts`).
- **Limite de tentativas de login DESLIGADO** (temporário, 04/11/2026: travava os acessos):
  `customRules[SIGN_IN] = false` em `api/auth/auth.ts`; antes era 5/min por IP. O pedido de
  acesso (3/h) e o TOTP (3/10 s, padrão do plugin) continuam limitados. Religar depois.
- **MFA DESLIGADO** (temporário, 05/11/2026, pedido do Gabriel): `MFA_LIGADO = false` em
  `sh/enums.ts`. Login não pede código (o gancho do `twoFactor` em `api/auth/auth.ts` fica vazio), o
  Acompanhamento não exige, a tela `/conta/mfa` e os links somem; autenticadores cadastrados ficam
  guardados e os testes de MFA ligado são pulados. Religar depois: `true` e rodar as suítes.
- MFA (TOTP) **opcional** (28/10/2026, vale com `MFA_LIGADO`): cada um liga/desliga em `/conta/mfa`; quem ligou confirma o
  login, código enviado sozinho aos 6 dígitos (`lib/otp-input.ts`). Primeiro acesso só obriga trocar a senha.

- Desativar usuário derruba sessões; leads dele vão por `POST /admin/users/:id/transfer-leads`; as reuniões marcadas do
  closer que sai, pelo `meetingsTo` da própria mudança (NPAC-108, `.claude/rules/reunioes.md`).
  Login de conta desativada: 401 com o mesmo corpo da senha errada (gancho `session.create.before` em
  `api/auth/auth.ts` lança o erro do plugin `username`; `return false` ali vira 500).
