-- NPAC-107 (Igor, 03/12/2026, "1A, 2A, 3A, 4A"): o lead e as tarefas acompanham o que acontece com a reunião
-- e com a troca de SDR.
--
-- 1A: cancelar a única reunião devolve o lead para Em follow-up. O closer só enxerga as reuniões dele, então
-- "o lead tem outra reunião pendente?" (não cancelada e sem resultado, de qualquer closer e horário) sai
-- daqui. SECURITY DEFINER: devolve só sim/não, e a API chama apenas para o lead que a pessoa já enxerga.
CREATE FUNCTION lead_outra_reuniao_pendente(p_lead uuid, p_meeting uuid) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = public, pg_temp
AS $$
  SELECT (SELECT app_user_id()) IS NOT NULL
    AND EXISTS (SELECT 1 FROM meetings m
      WHERE m.lead_id = p_lead AND m.id <> p_meeting AND m.canceled_at IS NULL AND m.outcome IS NULL)
$$;
--> statement-breakpoint
ALTER FUNCTION lead_outra_reuniao_pendente(uuid, uuid) OWNER TO npac_owner;
--> statement-breakpoint
REVOKE ALL ON FUNCTION lead_outra_reuniao_pendente(uuid, uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION lead_outra_reuniao_pendente(uuid, uuid) TO npac_app;
--> statement-breakpoint
-- Quem já tinha ficado para trás (1A): lead no Agendado que só tem reunião cancelada. Sem linha na
-- timeline, como na 0112.
UPDATE leads l
SET stage_id = (SELECT id FROM pipeline_stages WHERE key = 'EM_FOLLOW'),
    version = l.version + 1,
    updated_at = now()
FROM pipeline_stages s
WHERE s.id = l.stage_id
  AND s.key IN ('AGENDADO_DIRETO', 'AGENDADO_FOLLOW')
  AND l.deleted_at IS NULL
  AND EXISTS (SELECT 1 FROM pipeline_stages a WHERE a.key = 'EM_FOLLOW')
  AND EXISTS (SELECT 1 FROM meetings m WHERE m.lead_id = l.id AND m.canceled_at IS NOT NULL)
  AND NOT EXISTS (SELECT 1 FROM meetings m WHERE m.lead_id = l.id AND m.canceled_at IS NULL);
--> statement-breakpoint
-- 4A: tarefa aberta que ficou com um SDR que não é mais o dono do lead vai para o dono. As da liderança e
-- as do closer são deles e ficam.
UPDATE lead_tasks t
SET assignee_id = l.sdr_id,
    version = t.version + 1,
    updated_at = now()
FROM leads l, "user" u
WHERE l.id = t.lead_id
  AND u.id = t.assignee_id
  AND t.completed_at IS NULL
  AND t.assignee_id <> l.sdr_id
  AND l.deleted_at IS NULL
  AND u.role::text = 'SDR'
  AND NOT u.can_close;
