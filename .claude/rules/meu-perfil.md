---
paths:
  - 'apps/api/src/conta/**'
  - 'apps/api/test/meu-perfil*'
  - 'apps/web/components/conta/**'
  - 'apps/web/components/avatar.tsx'
  - 'apps/web/app/*/conta/**'
  - 'apps/web/lib/{crop,team-photos}.ts'
  - 'apps/web/e2e/*perfil*'
  - 'packages/shared/src/profile.ts'
  - 'packages/db/test/meu-perfil*'
---

# Meu perfil (NPAC-53, 18/11/2026)

Spec `docs/superpowers/specs/2026-11-18-meu-perfil-design.md`, plano `docs/superpowers/plans/2026-11-18-meu-perfil.md`,
protótipo no canvas "Meu perfil". Gabriel aprovou com "1A, 2A, 3A".

- `/conta/perfil` (`app/(app)/conta/perfil`, dentro da casca, todos os cargos): foto, nome (salva ao sair do campo,
  "Salvo"; 2–80 caracteres, `cleanProfileName` em `sh/profile.ts`, `@npac/shared/profile`, fora do índice), usuário só
  leitura, e-mail com código, senha recolhida ("Trocar senha" abre ali; `authClient.changePassword` derruba os outros
  aparelhos) e "Avisos neste aparelho". O cargo Acompanhamento vê as abas do módulo no celular. Tela `components/conta/perfil.tsx`.
- No menu, "Meu perfil" no lugar de "Trocar senha": rodapé da sidebar (foto, nome e cargo são o link), cartão do Mais
  (CRM e módulo) e Ctrl+K. `/conta/senha` só no primeiro acesso; sem troca pendente, vai para `/conta/perfil`.
- Foto: o navegador lê o arquivo como `data:` (a CSP de imagens só aceita `'self'` e `data:`), recorta em círculo
  (`components/conta/foto-recorte.tsx` por `next/dynamic`, matemática em `lib/crop.ts`; arrastar, setas, − / +) e manda
  256 px em WebP 0,85 (JPEG se o navegador não gerar WebP). `PUT /api/me/photo` (multipart, até 200 KB, tipo pelos bytes
  com `farejar`/`semMetadados`, nunca SVG), `DELETE /api/me/photo`. Banco: `user_photos` (0071, sem RLS como `user`,
  CHECK de tipo e tamanho) e a versão em `user.image`. `GET /api/users/:id/photo?v=` para quem está logado, com
  `private, max-age=31536000, immutable` e `nosniff`. `/update-user` e `/change-email` do Better Auth em `disabledPaths`.
- Foto dos outros: `GET /api/team/photos` → `{ photos: id → URL, names: nome único → URL }` (o feed da equipe só traz o
  nome; não mexer em `finance/`), lido por `getTeamPhotos()` (`lib/team-photos.ts`) e passado às telas. `Avatar`
  (`components/avatar.tsx`, sem `'use client'`) mostra foto ou inicial: sidebar, Mais, topo do módulo, Equipe, Dashboard
  e Relatórios (mesa, tabela por SDR, feed), Hoje (selo do closer; a sua com anel dourado), Chat (conversa e autor),
  Admin, Mentorados e Fila (responsável). `/api/me` e `/admin/users` trazem `photo`.
- E-mail: `POST /api/me/email/code { email }` → 6 dígitos no endereço novo (10 min, 5 tentativas, 3 por hora por conta,
  linhas `npac-email:`/`npac-email-sent:` em `verification`, advisory lock da conta; pedido novo invalida o anterior);
  `POST /api/me/email/confirm { code }` troca e avisa o endereço antigo (sem o novo). Em uso → 409 "Esse e-mail já está em
  uso." (não diz de quem). Sem `SMTP_HOST` (2A): as rotas dão 404 e o perfil mostra "Para trocar o e-mail, peça à
  liderança. Ela muda no Admin." Janelinha `components/conta/email-troca.tsx` (6 caixas sobre um campo, confirma no 6º).
- Auditoria `user.photo_set`/`photo_removed`/`name_changed`/`email_code_sent`/`email_changed`, sem nome, e-mail ou foto.
- e2e: `meu-perfil*.spec.ts` e `mobile-layout-perfil.spec.ts` (iPhone: nada sai da tela em 375/390/768/1024, também
  dentro de `overflow: hidden`, toques de 44 px e campos de 16 px); capturas `CAPTURAS=<pasta> … e2e/capturas-perfil.spec.ts`.
  Pendência anterior: Mentorados em 1024 com a sidebar aberta passa ~96 px (`test.fixme`).
