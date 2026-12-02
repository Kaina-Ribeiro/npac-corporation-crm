-- NPAC-96 (Igor, 01/12/2026, "1C, 2A, 3A, 4A"): venda no boleto não dá a renda extra do SDR; ele fica
-- só com o valor da reunião realizada. O SDR escolhe a forma de pagamento ao marcar a venda e, quando
-- o closer registra, vale a forma do registro (1C). Parcial (entrada + restante) ganha normal (2A); o
-- boleto pago depois continua sem renda (3A). `catalog_bonus_cents` guarda o valor do catálogo do dia
-- (NPAC-48, 1A) e `bonus_cents` passa a ser a renda que vale: 0 no boleto. Quem lê a renda (relatórios,
-- Dashboard) continua somando `bonus_cents`.
ALTER TABLE "sdr_sale_marks" ADD COLUMN "catalog_bonus_cents" integer;--> statement-breakpoint
UPDATE "sdr_sale_marks" SET "catalog_bonus_cents" = "bonus_cents";--> statement-breakpoint
ALTER TABLE "sdr_sale_marks" ALTER COLUMN "catalog_bonus_cents" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "sdr_sale_marks" ADD COLUMN "method" text;--> statement-breakpoint
ALTER TABLE "sdr_sale_marks" ADD CONSTRAINT "sdr_sale_mark_catalog_bonus" CHECK ("sdr_sale_marks"."catalog_bonus_cents" >= 0);--> statement-breakpoint
ALTER TABLE "sdr_sale_marks" ADD CONSTRAINT "sdr_sale_mark_method" CHECK ("sdr_sale_marks"."method" in ('CARD','PIX','BANK_SLIP','PARTIAL'));--> statement-breakpoint
-- A renda que vale sai da forma de pagamento. Na marcação de uma venda já registrada (Agendou Pagamento,
-- SDR e Closer, cadastro com a venda), a forma é a do registro. Sem `catalog_bonus_cents` no INSERT
-- (seeds e testes antigos), o valor gravado em `bonus_cents` é o do catálogo. SECURITY DEFINER: lê a
-- venda sem depender da RLS de quem marca.
CREATE FUNCTION sdr_sale_marks_bonus() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = public, pg_temp
AS $$
DECLARE deal_method text;
BEGIN
  IF TG_OP = 'INSERT' THEN
    NEW.catalog_bonus_cents := coalesce(NEW.catalog_bonus_cents, NEW.bonus_cents);
    SELECT d.method INTO deal_method FROM deals d
      WHERE d.lead_id = NEW.lead_id AND d.reversed_at IS NULL;
    IF deal_method IS NOT NULL THEN
      NEW.method := deal_method;
    END IF;
  END IF;
  NEW.bonus_cents := CASE WHEN NEW.method = 'BANK_SLIP' THEN 0 ELSE NEW.catalog_bonus_cents END;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER sdr_sale_marks_bonus BEFORE INSERT OR UPDATE OF method, catalog_bonus_cents
  ON sdr_sale_marks FOR EACH ROW EXECUTE FUNCTION sdr_sale_marks_bonus();
--> statement-breakpoint
-- Venda registrada depois da marcação: a forma do closer vale (1C). npac_app não atualiza a tabela.
CREATE FUNCTION sdr_sale_marks_deal_method() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = public, pg_temp
AS $$
BEGIN
  UPDATE sdr_sale_marks SET method = NEW.method
    WHERE lead_id = NEW.lead_id AND canceled_at IS NULL AND method IS DISTINCT FROM NEW.method;
  RETURN NULL;
END $$;
--> statement-breakpoint
CREATE TRIGGER deals_sdr_sale_marks_method AFTER INSERT ON deals
  FOR EACH ROW WHEN (NEW.reversed_at IS NULL)
  EXECUTE FUNCTION sdr_sale_marks_deal_method();
--> statement-breakpoint
REVOKE ALL ON FUNCTION sdr_sale_marks_bonus() FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON FUNCTION sdr_sale_marks_deal_method() FROM PUBLIC;
--> statement-breakpoint
-- 4A: as vendas já registradas recebem a forma do registro; as do boleto perdem a renda extra (o valor do
-- catálogo fica em `catalog_bonus_cents`). Marcação ainda sem venda registrada fica sem forma e segue
-- valendo até o closer registrar.
UPDATE sdr_sale_marks m SET method = d.method
  FROM deals d
  WHERE d.lead_id = m.lead_id AND d.reversed_at IS NULL AND m.canceled_at IS NULL;
