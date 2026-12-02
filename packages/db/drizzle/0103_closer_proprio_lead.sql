-- NPAC-98 (Igor, 02/12/2026, "1B", "1C, 2B"): quando o SDR dono do lead é o closer da venda, ele não ganha a
-- renda extra (muda o "A" do NPAC-90 de 01/12). Sem data de corte: vale para as marcações que já existem, como
-- o boleto na 0102. `closer_id` = o closer da venda registrada ou, ainda a registrar, o do lead (sem ele, o da
-- reunião); só os gatilhos gravam. A marcação continua ativa (a venda conta para o SDR), só vale R$ 0.
ALTER TABLE "sdr_sale_marks" ADD COLUMN "closer_id" text;--> statement-breakpoint
ALTER TABLE "sdr_sale_marks" ADD CONSTRAINT "sdr_sale_marks_closer_id_user_id_fk" FOREIGN KEY ("closer_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE OR REPLACE FUNCTION sdr_sale_marks_bonus() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = public, pg_temp
AS $$
DECLARE
  deal_method text;
  deal_closer text;
BEGIN
  IF TG_OP = 'INSERT' THEN
    NEW.catalog_bonus_cents := coalesce(NEW.catalog_bonus_cents, NEW.bonus_cents);
    SELECT d.method, d.closer_id INTO deal_method, deal_closer FROM deals d
      WHERE d.lead_id = NEW.lead_id AND d.reversed_at IS NULL;
    IF deal_method IS NOT NULL THEN
      NEW.method := deal_method;
    END IF;
    NEW.closer_id := coalesce(deal_closer,
      (SELECT l.closer_id FROM leads l WHERE l.id = NEW.lead_id),
      (SELECT m.closer_id FROM meetings m WHERE m.id = NEW.meeting_id));
  END IF;
  NEW.bonus_cents := CASE
    WHEN NEW.method = 'BANK_SLIP' OR NEW.closer_id = NEW.sdr_id THEN 0
    ELSE NEW.catalog_bonus_cents END;
  RETURN NEW;
END $$;
--> statement-breakpoint
DROP TRIGGER sdr_sale_marks_bonus ON sdr_sale_marks;
--> statement-breakpoint
CREATE TRIGGER sdr_sale_marks_bonus BEFORE INSERT OR UPDATE OF method, catalog_bonus_cents, closer_id
  ON sdr_sale_marks FOR EACH ROW EXECUTE FUNCTION sdr_sale_marks_bonus();
--> statement-breakpoint
-- Venda registrada depois da marcação (gatilho `deals_sdr_sale_marks_method`, 0102): valem a forma e o closer dela.
CREATE OR REPLACE FUNCTION sdr_sale_marks_deal_method() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = public, pg_temp
AS $$
BEGIN
  UPDATE sdr_sale_marks SET method = NEW.method, closer_id = NEW.closer_id
    WHERE lead_id = NEW.lead_id AND canceled_at IS NULL
      AND (method, closer_id) IS DISTINCT FROM (NEW.method, NEW.closer_id);
  RETURN NULL;
END $$;
--> statement-breakpoint
-- As marcações ativas recebem o closer da venda; as do próprio lead perdem a renda extra (o valor do catálogo
-- fica em `catalog_bonus_cents`).
UPDATE sdr_sale_marks k SET closer_id = coalesce(
    (SELECT d.closer_id FROM deals d WHERE d.lead_id = k.lead_id AND d.reversed_at IS NULL),
    (SELECT l.closer_id FROM leads l WHERE l.id = k.lead_id),
    (SELECT m.closer_id FROM meetings m WHERE m.id = k.meeting_id))
  WHERE k.canceled_at IS NULL;
