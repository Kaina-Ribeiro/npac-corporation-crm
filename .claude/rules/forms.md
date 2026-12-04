---
paths:
  - 'apps/api/src/forms/**'
  - 'apps/api/test/forms*'
  - 'apps/web/e2e/forms*'
  - 'docs/integracao-forms/**'
  - 'packages/db/src/schema/forms.ts'
  - 'packages/db/test/forms*'
---

# Google Forms (NPAC-42, 10/11/2026)

- `POST /webhooks/forms` (`api/forms/*`, `@Public`, cabeçalho `x-forms-token`): sem
  `FORMS_WEBHOOK_TOKEN` ou com token errado, 404. Apps Script e passo a passo em `docs/integracao-forms/`.
- Acha o lead por telefone, Instagram e e-mail (`form_find_lead`); não altera o lead nem troca o dono.
  Sem lead: cria só com faixa do CRM (acima de 5 mil) e telefone ou Instagram, dono =
  `FORMS_OWNER_USERNAME`, origem `FORMULARIO`, etapa Criando Relacionamento; senão descarta, sem guardar.
- `form_responses`: respostas cifradas, gravação só por `form_response_record` (timeline
  `form.received` + auditoria), LGPD zera. Aviso ao dono e à liderança, sem excluir o autor; bloco
  "Formulários novos" no Hoje e card na ficha. `truncate leads` nos testes inclui `form_responses` e `sdr_sale_marks`.
