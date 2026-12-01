-- NPAC-92 (Gabriel, 01/12/2026, "Sim, faz a ficha"): o lembrete de reunião (push e "Abrir no CRM" do
-- Telegram) abre a ficha do lead, onde estão o WhatsApp e o "Confirmação enviada". O disparo passa a
-- devolver o lead da reunião (`lead_id`, no fim). Mesma regra da 0065 no resto.
DROP FUNCTION meeting_reminder_claim(timestamptz);
--> statement-breakpoint
CREATE FUNCTION meeting_reminder_claim(p_now timestamptz)
RETURNS TABLE (meeting_id uuid, step text, scheduled_at timestamptz, sdr_id text, closer_id text,
  lead_name text, lead_id uuid)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF NOT pg_try_advisory_xact_lock(hashtext('npac:meeting_reminders')) THEN RETURN; END IF;
  RETURN QUERY
  WITH due AS (
    SELECT p.* FROM meeting_reminders_pending(p_now) p WHERE p.due_at <= p_now
  ), ins AS (
    INSERT INTO meeting_reminders_sent (meeting_id, step, scheduled_at)
    SELECT d.meeting_id, d.step, d.scheduled_at FROM due d
    ON CONFLICT DO NOTHING
    RETURNING meeting_reminders_sent.meeting_id, meeting_reminders_sent.step,
      meeting_reminders_sent.scheduled_at
  ), latest AS (
    SELECT DISTINCT ON (i.meeting_id) i.meeting_id, i.step, i.scheduled_at
    FROM ins i JOIN due d ON d.meeting_id = i.meeting_id AND d.step = i.step
    ORDER BY i.meeting_id, d.minutes
  )
  SELECT x.meeting_id, x.step, x.scheduled_at, s.id, c.id, l.name, l.id
  FROM latest x JOIN meetings m ON m.id = x.meeting_id JOIN leads l ON l.id = m.lead_id
  LEFT JOIN "user" s ON s.id = l.sdr_id AND s.active
  LEFT JOIN "user" c ON c.id = m.closer_id AND c.active
  WHERE s.id IS NOT NULL OR c.id IS NOT NULL;
END $$;
--> statement-breakpoint
ALTER FUNCTION meeting_reminder_claim(timestamptz) OWNER TO npac_owner;
REVOKE ALL ON FUNCTION meeting_reminder_claim(timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION meeting_reminder_claim(timestamptz) TO npac_app;
