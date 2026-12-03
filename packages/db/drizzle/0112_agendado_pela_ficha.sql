-- NPAC-105 (Igor, 02/12/2026): o "Agendar reunião" da ficha criava a reunião e deixava o lead na etapa
-- em que estava ("criei o lead, ele ficou em criando relacionamento e quando agendei a reunião ele
-- continuou"). A API passa a levar o lead para o Agendado; aqui, quem já ficou para trás: lead com
-- reunião marcada (futura, sem resultado, não cancelada) que ainda está em Criando Relacionamento vai
-- para Agendado Direto; em Em follow-up ou na etapa do "Ligar para a pessoa", para Agendado do Follow
-- (a mesma regra do "Agendou reunião" do Concluir tarefa). Sem linha na timeline, como na 0099.
UPDATE leads l
SET stage_id = (SELECT id FROM pipeline_stages
                WHERE key = CASE WHEN s.key = 'SONDAGEM' THEN 'AGENDADO_DIRETO' ELSE 'AGENDADO_FOLLOW' END),
    version = l.version + 1,
    updated_at = now()
FROM pipeline_stages s
WHERE s.id = l.stage_id
  AND (s.key IN ('SONDAGEM', 'EM_FOLLOW') OR s.call_target)
  AND l.deleted_at IS NULL
  AND l.income_band::text <> 'DESCOBRINDO'
  AND EXISTS (SELECT 1 FROM pipeline_stages a
              WHERE a.key = CASE WHEN s.key = 'SONDAGEM' THEN 'AGENDADO_DIRETO' ELSE 'AGENDADO_FOLLOW' END)
  AND EXISTS (SELECT 1 FROM meetings m
              WHERE m.lead_id = l.id AND m.canceled_at IS NULL AND m.outcome IS NULL
                AND m.scheduled_at > now());
