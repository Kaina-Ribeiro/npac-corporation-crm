---
paths:
  - apps/api/src/meetings/**
  - apps/api/src/leads/next-step.ts
  - apps/api/src/admin/users.ts
  - apps/api/src/admin/closer-que-sai.ts
  - apps/api/test/reuniao-acompanha-lead.e2e.test.ts
  - apps/api/test/closer-que-sai.e2e.test.ts
  - apps/web/components/no-show-dialog.tsx
  - apps/web/components/passar-reunioes.tsx
  - apps/web/components/lead-detail.tsx
  - apps/web/components/admin.tsx
  - apps/web/components/acompanhamento/perfis-admin.tsx
  - packages/db/src/schema/**
  - packages/db/drizzle/*.sql
---

# Reuniões: closer que remarca e closer que sai

As regras de antes (agendar, No-show, "Remarcado" do SDR, cancelar, Sem Perfil, uma por minuto) estão no `CLAUDE.md`,
seção "Regras de escrita e negócio".

## O closer marca "Remarcado" e põe a nova data (NPAC-108, Igor 03/12/2026, "1A"; 0114)

- `POST /meetings/:id/outcome` com `RESCHEDULED` pelo closer (`papelNoLead` = CLOSER) exige `next: 'MEETING'` + `at` futuro +
  `closerId` = ele mesmo (`checkRescheduledNext` em `api/leads/next-step.ts`). Sem data, 400 "Escolha a nova data da
  reunião."; outro closer, 403 "A nova reunião fica com você.". Segue pelo mesmo caminho do SDR: reunião nova de origem
  Follow, Agendado do Follow, `meeting.outcome` + `meeting.scheduled` no histórico e aviso ao SDR do lead.
- Lead com outra reunião não cancelada **depois** daquela, de qualquer closer: aceita sem data (só o resultado) e, com data,
  409 `MEETING_EXISTS`. O closer não vê as reuniões dos outros, então quem responde é o banco:
  `reuniao_ja_remarcada(reuniao)` (SECURITY DEFINER, só sim/não). `GET /meetings?leadId=` traz `replaced` por reunião, só para
  o closer; com ele a ficha marca direto, sem a janelinha.
- RLS: a `meetings_insert` ganhou um caso só para o closer: no nome dele, no futuro, sem resultado, não cancelada e com
  `closer_pode_remarcar(lead)` (a última reunião não cancelada do lead é dele e está Remarcada). Criada a substituta, a última
  passa a ser ela: só cabe uma. Fora disso o closer continua sem agendar ("Agendar reunião" não aparece, `POST /meetings` 403).
- Tela: a janelinha do No-show (`NoShowDialog`) com `rescheduled`, título "Remarcar reunião": data e closer para o SDR e a
  liderança; com `ownCloser`, só a data.

## Dados acertados pela 0113 (NPAC-107, sem timeline)

Lead no Agendado só com reunião cancelada → Em follow-up; tarefa aberta de um SDR que não é mais o dono do lead → o dono.

## O closer sai e tem reuniões marcadas (NPAC-108, Igor 03/12/2026, "2A")

- Vale para **todo jeito de deixar de ser closer**: Desativar, trocar o cargo, desmarcar "Atua como Closer"
  (`PATCH admin/users/:id`) e mudar ou tirar a área Comercial (`PUT`/`DELETE admin/users/:id/areas/:area`). As três aceitam
  `meetingsTo` (id do closer que assume). `api/admin/closer-que-sai.ts`: `ehCloser` antes e depois da mudança (ativo e
  `canClose`) e `passarReunioes` na mesma transação.
- Reunião marcada = futura, sem resultado, não cancelada, de lead não excluído. Com alguma e sem `meetingsTo`: 409
  `MEETINGS_TO_PASS` ("Sônia tem 2 reuniões marcadas. Escolha o closer que assume.") e nada muda. Closer inativo, que não fecha
  ou a própria pessoa: 400 "Escolha um closer ativo". Sem reunião marcada, tudo como antes.
- Cada reunião passada ganha `meeting.rescheduled` (campo `closerId`) depois da troca: o closer novo e o SDR são avisados.
  Auditoria `admin.user.transfer_meetings` `{ to, moved }`; `rearm()` depois do commit. As que já passaram sem resultado ficam
  com quem saiu (a liderança marca). `GET admin/users` traz `meetings` por conta (RLS de quem pede).
- Tela: `components/passar-reunioes.tsx` ("Closer que assume"), aberta pelo Admin (`aoDeixarDeSerCloser` em `admin.tsx`) e pela
  aba Perfis do Acompanhamento. Sem reunião marcada, a confirmação de antes (`confirm()`).
- Closer desativado antes desta regra continua com as reuniões dele: "Reatribuir closer" na ficha, uma a uma.

Testes: `api/test/reuniao-acompanha-lead.e2e.test.ts`, `api/test/closer-que-sai.e2e.test.ts`, `db/test/closer-remarca.test.ts`,
`e2e/reuniao-acompanha-lead.spec.ts`, `e2e/closer-que-sai.spec.ts` (com `CAPTURAS=<pasta>`, as capturas das duas janelinhas).
