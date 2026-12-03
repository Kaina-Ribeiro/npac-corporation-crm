-- NPAC-108 (Igor, 03/12/2026, 14:52, "1A"): quando é o closer que marca a reunião como "Remarcado", ele mesmo põe
-- a nova data. Até aqui o closer não criava reunião nenhuma (política meetings_insert da 0097). Agora cria uma: a
-- que substitui a que ele acabou de marcar como Remarcada.
--
-- "Esta reunião já foi remarcada?": existe outra do lead, não cancelada, em horário depois dela, de qualquer closer.
-- O closer só enxerga as reuniões dele, então a resposta (só sim/não) sai daqui; a API chama apenas para a reunião que
-- a pessoa já enxerga.
CREATE FUNCTION reuniao_ja_remarcada(p_meeting uuid) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = public, pg_temp
AS $$
  SELECT (SELECT app_user_id()) IS NOT NULL
    AND EXISTS (SELECT 1 FROM meetings m JOIN meetings n ON n.lead_id = m.lead_id
      WHERE m.id = p_meeting AND n.canceled_at IS NULL AND n.scheduled_at > m.scheduled_at)
$$;
--> statement-breakpoint
-- O closer pode marcar a substituta neste lead: a última reunião (fora as canceladas) é dele e está Remarcada. Com a
-- substituta criada, a última passa a ser ela, então só cabe uma.
CREATE FUNCTION closer_pode_remarcar(p_lead uuid) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = public, pg_temp
AS $$
  SELECT (SELECT app_atua_closer())
    AND EXISTS (SELECT 1 FROM meetings m
      WHERE m.lead_id = p_lead AND m.closer_id = (SELECT app_user_id())
        AND m.outcome::text = 'RESCHEDULED' AND m.canceled_at IS NULL
        AND NOT EXISTS (SELECT 1 FROM meetings n
          WHERE n.lead_id = p_lead AND n.canceled_at IS NULL AND n.scheduled_at > m.scheduled_at))
$$;
--> statement-breakpoint
ALTER FUNCTION reuniao_ja_remarcada(uuid) OWNER TO npac_owner;
--> statement-breakpoint
ALTER FUNCTION closer_pode_remarcar(uuid) OWNER TO npac_owner;
--> statement-breakpoint
REVOKE ALL ON FUNCTION reuniao_ja_remarcada(uuid) FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON FUNCTION closer_pode_remarcar(uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION reuniao_ja_remarcada(uuid) TO npac_app;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION closer_pode_remarcar(uuid) TO npac_app;
--> statement-breakpoint
-- Agendar: a liderança e o SDR do lead, como na 0097; e o closer, só a substituta: no nome dele, no futuro e sem
-- resultado.
ALTER POLICY meetings_insert ON meetings WITH CHECK (
  ((SELECT app_role()) = 'HEAD'::role
    OR ((SELECT app_atua_sdr())
      AND lead_id IN (SELECT l.id FROM leads l WHERE l.sdr_id = (SELECT app_user_id())))
    OR (closer_id = (SELECT app_user_id()) AND scheduled_at > now() AND outcome IS NULL
      AND canceled_at IS NULL AND closer_pode_remarcar(lead_id)))
  AND created_by = (SELECT app_user_id())
  AND lead_id IN (SELECT leads.id FROM leads)
  AND EXISTS (SELECT 1 FROM "user" u WHERE u.id = meetings.closer_id AND u.active AND u.can_close)
);
