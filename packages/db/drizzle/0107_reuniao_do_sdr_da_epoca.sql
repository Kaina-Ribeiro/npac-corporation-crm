-- NPAC-99 (Igor, 02/12/2026, "2B"): quando o lead muda de dono, as reuniões que já aconteceram continuam com o SDR da
-- época. A reunião passa a guardar o SDR dela, como a venda já faz (`deals.sdr_id`, `sdr_sale_marks.sdr_id`).
ALTER TABLE "meetings" ADD COLUMN "sdr_id" text;--> statement-breakpoint
-- As de antes ficam com o dono de hoje: a troca num lead só não guardava o dono anterior.
UPDATE meetings m SET sdr_id = l.sdr_id FROM leads l WHERE l.id = m.lead_id;--> statement-breakpoint
-- O UPDATE deixa pendente o gatilho adiado do canal ao vivo (0062) e o Postgres não altera a tabela assim (veja a 0094).
SET CONSTRAINTS app_revision_meetings IMMEDIATE;--> statement-breakpoint
ALTER TABLE "meetings" ALTER COLUMN "sdr_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "meetings" ADD CONSTRAINT "meetings_sdr_id_user_id_fk" FOREIGN KEY ("sdr_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
SET CONSTRAINTS app_revision_meetings DEFERRED;--> statement-breakpoint

-- Só o banco grava o SDR da reunião; o valor que vier no comando é ignorado. Criou: o dono do lead naquele momento.
-- Mudou: a futura em aberto é sempre do dono atual (também a antiga sem resultado remarcada para o futuro); a que já
-- passou, tem resultado ou foi cancelada não muda mais de SDR.
CREATE FUNCTION meetings_sdr() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = public, pg_temp
AS $$
BEGIN
  IF TG_OP = 'INSERT'
    OR (NEW.scheduled_at > now() AND NEW.outcome IS NULL AND NEW.canceled_at IS NULL) THEN
    NEW.sdr_id := (SELECT l.sdr_id FROM leads l WHERE l.id = NEW.lead_id);
  ELSE
    NEW.sdr_id := OLD.sdr_id;
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION meetings_sdr() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER meetings_sdr BEFORE INSERT OR UPDATE ON meetings
  FOR EACH ROW EXECUTE FUNCTION meetings_sdr();
--> statement-breakpoint
-- Troca de dono do lead (transferência em massa no Admin ou num lead só): as futuras em aberto vão junto.
CREATE FUNCTION leads_meetings_sdr() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = public, pg_temp
AS $$
BEGIN
  UPDATE meetings SET sdr_id = NEW.sdr_id
    WHERE lead_id = NEW.id AND scheduled_at > now() AND outcome IS NULL AND canceled_at IS NULL;
  RETURN NULL;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION leads_meetings_sdr() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER leads_meetings_sdr AFTER UPDATE OF sdr_id ON leads FOR EACH ROW
  WHEN (OLD.sdr_id IS DISTINCT FROM NEW.sdr_id) EXECUTE FUNCTION leads_meetings_sdr();
--> statement-breakpoint

-- Quem perdeu o lead e continua na equipe segue vendo os próprios números (S1), sem ver o lead: as políticas de `leads`,
-- `meetings` e `deals` não mudam. As duas funções devolvem só o que a conta usa das reuniões e vendas **de quem está
-- logado** que a RLS dele já não mostra; do lead, só o id (para juntar, nunca vai na resposta) e o perfil, que é o valor
-- da reunião. `repetida` = já houve outra realizada do lead antes (só a primeira conta, NPAC-83).
CREATE FUNCTION sdr_reunioes_sem_lead() RETURNS TABLE (
    id uuid, lead_id uuid, sdr_id text, closer_id text, origin meeting_origin, created_at timestamptz,
    scheduled_at timestamptz, outcome meeting_outcome, outcome_at timestamptz, canceled_at timestamptz,
    tier tier, repetida boolean)
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = public, pg_temp
AS $$
  SELECT m.id, m.lead_id, m.sdr_id, m.closer_id, m.origin, m.created_at, m.scheduled_at, m.outcome, m.outcome_at,
    m.canceled_at, l.tier,
    m.outcome IS NOT DISTINCT FROM 'DONE' AND EXISTS (SELECT 1 FROM meetings a
      WHERE a.lead_id = m.lead_id AND a.outcome = 'DONE' AND a.canceled_at IS NULL
        AND (a.scheduled_at, a.id) < (m.scheduled_at, m.id))
  FROM meetings m JOIN leads l ON l.id = m.lead_id
  WHERE m.sdr_id = (SELECT app_user_id()) AND l.sdr_id <> m.sdr_id AND l.deleted_at IS NULL
    AND (SELECT app_atua_sdr()) AND (SELECT app_role()) IS DISTINCT FROM 'HEAD'
    AND NOT ((SELECT app_atua_closer()) AND m.closer_id = m.sdr_id AND m.canceled_at IS NULL)
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION sdr_reunioes_sem_lead() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION sdr_reunioes_sem_lead() TO npac_app;--> statement-breakpoint
-- Sem valor: o SDR não recebe R$ de venda (04/11/2026).
CREATE FUNCTION sdr_vendas_sem_lead() RETURNS TABLE (
    id uuid, lead_id uuid, sdr_id text, closer_id text, product_id uuid, closed_at timestamptz)
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = public, pg_temp
AS $$
  SELECT d.id, d.lead_id, d.sdr_id, d.closer_id, d.product_id, d.closed_at
  FROM deals d JOIN leads l ON l.id = d.lead_id
  WHERE d.sdr_id = (SELECT app_user_id()) AND l.sdr_id <> d.sdr_id AND l.deleted_at IS NULL
    AND d.reversed_at IS NULL
    AND (SELECT app_atua_sdr()) AND (SELECT app_role()) IS DISTINCT FROM 'HEAD'
    AND NOT (l.id = ANY ((SELECT closer_lead_ids())::uuid[]))
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION sdr_vendas_sem_lead() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION sdr_vendas_sem_lead() TO npac_app;
