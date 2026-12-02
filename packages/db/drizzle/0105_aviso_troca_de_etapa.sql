-- NPAC-101 (Igor, 02/12/2026, "1A"): o SDR dono do lead é avisado quando o closer do lead muda a etapa.
-- Só o dono, e só quando quem mudou é closer desse lead (`leads.closer_id` ou reunião não cancelada dele),
-- inclusive a liderança que fecha. Se a mesma ação já avisou o dono (no-show que leva o lead para Em
-- follow-up), a troca não repete. O resto da função é igual à 0099.
CREATE OR REPLACE FUNCTION public.notify_from_timeline()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  IF NEW.kind = 'form.received' THEN
    INSERT INTO notifications (user_id, timeline_id)
    SELECT DISTINCT r.uid, NEW.id FROM (
      SELECT l.sdr_id AS uid FROM leads l WHERE l.id = NEW.lead_id
      UNION SELECT x.id FROM "user" x WHERE x.mestre
      UNION SELECT m.user_id FROM area_membros m WHERE m.area = 'COMERCIAL' AND m.head
    ) r JOIN "user" u ON u.id = r.uid AND u.active;
    RETURN NEW;
  END IF;
  IF NEW.kind = 'lead.moved' THEN
    INSERT INTO notifications (user_id, timeline_id)
    SELECT l.sdr_id, NEW.id
    FROM leads l JOIN "user" u ON u.id = l.sdr_id AND u.active
    WHERE l.id = NEW.lead_id AND l.sdr_id <> NEW.actor_id
      AND (l.closer_id = NEW.actor_id OR EXISTS (
        SELECT 1 FROM meetings m
        WHERE m.lead_id = l.id AND m.closer_id = NEW.actor_id AND m.canceled_at IS NULL))
      -- `at` é o início da transação: igual = a mesma ação.
      AND NOT EXISTS (
        SELECT 1 FROM lead_timeline t JOIN notifications n ON n.timeline_id = t.id
        WHERE t.lead_id = NEW.lead_id AND t.actor_id = NEW.actor_id
          AND t.at = NEW.at AND n.user_id = l.sdr_id);
    RETURN NEW;
  END IF;
  IF NEW.kind NOT IN ('lead.created','lead.reassigned','note.created','meeting.scheduled',
    'meeting.rescheduled','meeting.canceled','meeting.outcome','meeting.no_show','sale.registered',
    'sale.pending','sale.reversed','payment.pending','payment.received') THEN
    RETURN NEW;
  END IF;
  INSERT INTO notifications (user_id, timeline_id)
  SELECT DISTINCT r.uid, NEW.id FROM (
    SELECT l.sdr_id AS uid FROM leads l WHERE l.id = NEW.lead_id
    UNION SELECT l.closer_id FROM leads l WHERE l.id = NEW.lead_id
    UNION SELECT m.closer_id FROM meetings m WHERE m.id = NEW.entity_id
    UNION SELECT d.closer_id FROM deals d WHERE d.id = NEW.entity_id
  ) r JOIN "user" u ON u.id = r.uid AND u.active
  WHERE r.uid IS NOT NULL AND r.uid <> NEW.actor_id;
  RETURN NEW;
END $function$;
