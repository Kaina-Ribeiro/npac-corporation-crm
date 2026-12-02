ALTER TABLE "lead_timeline" DROP CONSTRAINT "timeline_kind_allowed";--> statement-breakpoint
ALTER TABLE "lead_timeline" ADD CONSTRAINT "timeline_kind_allowed" CHECK ("lead_timeline"."kind" in ('lead.created','lead.updated','lead.moved','lead.reassigned','lead.deleted','lead.called','lead.contact_rescheduled','note.created','note.updated','task.created','task.updated','meeting.scheduled','meeting.rescheduled','meeting.canceled','meeting.outcome','meeting.no_show','meeting.confirmed','sale.registered','sale.pending','sale.reversed','payment.pending','payment.received','form.received'));--> statement-breakpoint
-- NPAC-91 (Igor, 01/12/2026, "1A, 2A, 3A" e "1A, 2A, 3B"): no-show é resultado da reunião, não etapa.
-- O aviso "marcou no-show na reunião de" vai às mesmas pessoas do resultado (o SDR, quando o closer marca).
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
--> statement-breakpoint
-- 2A e 3A: quem está na etapa No-show, e quem deu no-show e ficou num Agendado (a última reunião não
-- cancelada do lead teve no-show), vai para Em follow-up. A marca "No-show DD/MM" do card vem das reuniões.
UPDATE leads l
SET stage_id = (SELECT id FROM pipeline_stages WHERE key = 'EM_FOLLOW'),
    version = l.version + 1,
    updated_at = now()
WHERE l.stage_id = (SELECT id FROM pipeline_stages WHERE key = 'NO_SHOW')
   OR (l.stage_id IN (SELECT id FROM pipeline_stages WHERE key IN ('AGENDADO_DIRETO', 'AGENDADO_FOLLOW'))
       AND (SELECT m.outcome::text FROM meetings m
            WHERE m.lead_id = l.id AND m.canceled_at IS NULL
            ORDER BY m.scheduled_at DESC LIMIT 1) = 'NO_SHOW');
--> statement-breakpoint
-- Venda que veio da etapa No-show volta para Em follow-up no estorno (o dono do banco pode mudar a venda).
UPDATE deals
SET previous_stage_id = (SELECT id FROM pipeline_stages WHERE key = 'EM_FOLLOW')
WHERE previous_stage_id = (SELECT id FROM pipeline_stages WHERE key = 'NO_SHOW');
--> statement-breakpoint
DELETE FROM pipeline_stages WHERE key = 'NO_SHOW';
