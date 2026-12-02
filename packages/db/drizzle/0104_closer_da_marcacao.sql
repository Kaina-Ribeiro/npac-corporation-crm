-- NPAC-98, auditoria da v0.33 (B1): a 0103 só gravava o closer da marcação ao marcar e ao registrar a venda. Com a
-- venda ainda a registrar, o closer do lead pode mudar (a liderança, na ficha), e a renda extra ficava na conta do
-- closer antigo. Agora a marcação ativa acompanha o lead (sem closer nele, vale o da reunião) e o gatilho
-- `sdr_sale_marks_bonus` refaz o valor. Com a venda registrada, vale o closer dela: trocar o do lead não muda nada.
CREATE FUNCTION sdr_sale_marks_lead_closer() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = public, pg_temp
AS $$
BEGIN
  UPDATE sdr_sale_marks k
    SET closer_id = coalesce(NEW.closer_id, (SELECT m.closer_id FROM meetings m WHERE m.id = k.meeting_id))
    WHERE k.lead_id = NEW.id AND k.canceled_at IS NULL
      AND NOT EXISTS (SELECT 1 FROM deals d WHERE d.lead_id = NEW.id AND d.reversed_at IS NULL);
  RETURN NULL;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION sdr_sale_marks_lead_closer() FROM PUBLIC;
--> statement-breakpoint
-- O nome vem depois de `leads_sdr_sale_marks` (0066): quem sai da Venda na mesma escrita já teve a marcação cancelada.
CREATE TRIGGER leads_sdr_sale_marks_closer AFTER UPDATE OF closer_id ON leads FOR EACH ROW
  WHEN (OLD.closer_id IS DISTINCT FROM NEW.closer_id) EXECUTE FUNCTION sdr_sale_marks_lead_closer();
--> statement-breakpoint
-- As marcações ativas, sem venda registrada, que ficaram com o closer antigo.
UPDATE sdr_sale_marks k SET closer_id = c.closer_id
  FROM (SELECT x.id, coalesce(l.closer_id, m.closer_id) AS closer_id
    FROM sdr_sale_marks x JOIN leads l ON l.id = x.lead_id LEFT JOIN meetings m ON m.id = x.meeting_id) c
  WHERE c.id = k.id AND k.canceled_at IS NULL AND k.closer_id IS DISTINCT FROM c.closer_id
    AND NOT EXISTS (SELECT 1 FROM deals d WHERE d.lead_id = k.lead_id AND d.reversed_at IS NULL);
