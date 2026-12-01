-- Num banco novo as migrations rodam numa transação só e as anteriores mexem em "user": os gatilhos
-- adiados da 0072 deixariam eventos pendentes e o ALTER TABLE seria recusado (55006, como na 0094).
SET CONSTRAINTS user_tem_area, user_ao_menos_um_mestre IMMEDIATE;--> statement-breakpoint
ALTER TABLE "user" DROP CONSTRAINT "user_cargo_caixas";--> statement-breakpoint
ALTER TABLE "user" ADD CONSTRAINT "user_cargo_caixas" CHECK (case "user"."role"::text
        when 'SDR' then "user"."can_prospect"
        when 'CLOSER' then "user"."can_close"
        when 'ACOMPANHAMENTO' then not "user"."can_prospect" and not "user"."can_close"
        else true end);--> statement-breakpoint
SET CONSTRAINTS user_tem_area, user_ao_menos_um_mestre DEFERRED;
--> statement-breakpoint
-- NPAC-90 (Igor, 30/11/2026, "1A, 2A"): uma pessoa pode ser SDR e Closer ao mesmo tempo sem virar Head.
-- O cargo continua um só; o SDR marca "Atua como Closer" e o Closer "Atua como SDR" (o CHECK acima já
-- aceita). Daqui para baixo, o que olhava o nome do cargo passa a olhar a caixa e a relação com a linha:
-- no lead em que é o dono (sdr_id) e "atua como SDR", age como SDR; nas reuniões em que é o closer e
-- "atua como Closer", como closer. Para quem é só SDR (t/f) ou só Closer (f/t) o resultado é o de antes.

-- Caixas de quem está logado. Leitura de "user" (sem RLS) por SECURITY DEFINER, como app_role().
CREATE FUNCTION app_atua_sdr() RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = public, pg_temp
AS $$
  SELECT coalesce((SELECT u.can_prospect AND u.active FROM "user" u WHERE u.id = app_user_id()), false)
$$;
--> statement-breakpoint
CREATE FUNCTION app_atua_closer() RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = public, pg_temp
AS $$
  SELECT coalesce((SELECT u.can_close AND u.active FROM "user" u WHERE u.id = app_user_id()), false)
$$;
--> statement-breakpoint
ALTER FUNCTION app_atua_sdr() OWNER TO npac_owner;
--> statement-breakpoint
ALTER FUNCTION app_atua_closer() OWNER TO npac_owner;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app_atua_sdr() FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app_atua_closer() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app_atua_sdr() TO npac_app;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app_atua_closer() TO npac_app;
--> statement-breakpoint

-- Resumo do cargo (0072): trocar de cargo volta às caixas do cargo novo (SDR t/f, Closer f/t); no mesmo
-- cargo a caixa extra fica (a API grava a escolha depois). Liderança como está; Acompanhamento f/f.
CREATE OR REPLACE FUNCTION area_sincronizar(uid text) RETURNS void
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = public, pg_temp
AS $$
DECLARE
  r role := area_resumo(uid);
  antes text := current_setting('npac.area_sync', true);
BEGIN
  IF r IS NULL THEN RETURN; END IF;
  PERFORM set_config('npac.area_sync', 'on', true);
  UPDATE "user" u SET role = r,
    can_prospect = CASE r::text WHEN 'SDR' THEN true
      WHEN 'CLOSER' THEN u.role IS NOT DISTINCT FROM r AND u.can_prospect
      WHEN 'ACOMPANHAMENTO' THEN false ELSE u.can_prospect END,
    can_close = CASE r::text WHEN 'CLOSER' THEN true
      WHEN 'SDR' THEN u.role IS NOT DISTINCT FROM r AND u.can_close
      WHEN 'ACOMPANHAMENTO' THEN false ELSE u.can_close END
  WHERE u.id = uid AND (u.role IS DISTINCT FROM r
    OR (r::text = 'SDR' AND NOT u.can_prospect)
    OR (r::text = 'CLOSER' AND NOT u.can_close)
    OR (r::text = 'ACOMPANHAMENTO' AND (u.can_prospect OR u.can_close)));
  PERFORM set_config('npac.area_sync', coalesce(antes, ''), true);
END $$;
--> statement-breakpoint

-- Cadastrar lead: a liderança, ou quem atua como SDR, sempre em nome próprio (antes: cargo SDR).
ALTER POLICY leads_insert ON leads WITH CHECK (
  (SELECT app_role()) = 'HEAD'::role
  OR ((SELECT app_atua_sdr()) AND sdr_id = (SELECT app_user_id()))
);
--> statement-breakpoint
-- Agendar: a liderança, ou quem atua como SDR, só nos leads de que é o dono (antes: cargo SDR, que só
-- vê os próprios leads; quem também é closer vê outros e neles não agenda).
ALTER POLICY meetings_insert ON meetings WITH CHECK (
  ((SELECT app_role()) = 'HEAD'::role
    OR ((SELECT app_atua_sdr())
      AND lead_id IN (SELECT l.id FROM leads l WHERE l.sdr_id = (SELECT app_user_id()))))
  AND created_by = (SELECT app_user_id())
  AND lead_id IN (SELECT leads.id FROM leads)
  AND EXISTS (SELECT 1 FROM "user" u WHERE u.id = meetings.closer_id AND u.active AND u.can_close)
);
--> statement-breakpoint
-- Ver e mudar reunião: a do closer (atua como Closer) e as dos leads de que é o dono (atua como SDR).
ALTER POLICY meetings_select ON meetings USING (
  (SELECT app_role()) = 'HEAD'::role
  OR ((SELECT app_atua_closer()) AND closer_id = (SELECT app_user_id()) AND canceled_at IS NULL)
  OR ((SELECT app_atua_sdr())
    AND lead_id IN (SELECT l.id FROM leads l WHERE l.sdr_id = (SELECT app_user_id())))
);
--> statement-breakpoint
ALTER POLICY meetings_update ON meetings USING (
  (SELECT app_role()) = 'HEAD'::role
  OR ((SELECT app_atua_closer()) AND closer_id = (SELECT app_user_id()) AND canceled_at IS NULL)
  OR ((SELECT app_atua_sdr())
    AND lead_id IN (SELECT l.id FROM leads l WHERE l.sdr_id = (SELECT app_user_id())))
) WITH CHECK (
  (SELECT app_role()) = 'HEAD'::role
  OR ((SELECT app_atua_closer()) AND closer_id = (SELECT app_user_id()))
  OR ((SELECT app_atua_sdr())
    AND lead_id IN (SELECT l.id FROM leads l WHERE l.sdr_id = (SELECT app_user_id())))
);
--> statement-breakpoint
-- Venda: fora da liderança, só em nome próprio (antes "cargo diferente de Closer ou ele mesmo"; o SDR
-- nunca registrava venda, e quem é SDR e Closer registra só as dele).
ALTER POLICY deals_insert ON deals WITH CHECK (
  created_by = (SELECT app_user_id())
  AND lead_id IN (SELECT leads.id FROM leads WHERE leads.deleted_at IS NULL)
  AND sdr_id = (SELECT l.sdr_id FROM leads l WHERE l.id = deals.lead_id)
  AND ((SELECT app_role()) = 'HEAD'::role OR closer_id = (SELECT app_user_id()))
  AND EXISTS (SELECT 1 FROM products p JOIN "user" u ON u.id = p.closer_id
    WHERE p.id = deals.product_id AND p.closer_id = deals.closer_id AND p.active AND u.active
      AND u.can_close)
);
--> statement-breakpoint

-- Cancelar reunião (0009): o dono do lead que atua como SDR ou o closer dela que atua como Closer.
CREATE OR REPLACE FUNCTION cancel_meeting(target uuid, expected_version integer) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE uid text := app_user_id(); changed integer;
BEGIN
  IF uid IS NULL THEN RETURN false; END IF;
  UPDATE meetings m SET canceled_at = now(), updated_at = now(), version = version + 1
  WHERE m.id = target AND m.version = expected_version AND m.canceled_at IS NULL
    AND EXISTS (SELECT 1 FROM leads l WHERE l.id = m.lead_id AND l.deleted_at IS NULL
      AND (app_role() = 'HEAD'
        OR (app_atua_sdr() AND l.sdr_id = uid)
        OR (app_atua_closer() AND m.closer_id = uid)));
  GET DIAGNOSTICS changed = ROW_COUNT;
  RETURN changed = 1;
END $$;
--> statement-breakpoint

-- O closer só mexe na etapa (0043). Vale para quem não é liderança num lead de que não é o dono como
-- SDR: o só Closer em todos; quem é SDR e Closer, nos leads dos outros SDRs.
CREATE OR REPLACE FUNCTION leads_guard_closer_fields() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE allowed text[] := ARRAY['stage_id','version','updated_at'];
BEGIN
  IF current_user = 'npac_app' AND app_role() IS DISTINCT FROM 'HEAD'
    AND NOT (app_atua_sdr() AND OLD.sdr_id = app_user_id()) THEN
    IF NEW.stage_id IS DISTINCT FROM OLD.stage_id THEN
      allowed := allowed || ARRAY['payment_product_id','payment_amount_cents','payment_entry_cents',
        'payment_entry_paid','lost_reason','lost_reason_other','next_contact_at','sold_product_id'];
    ELSE
      IF NEW.sold_product_id IS NULL THEN
        allowed := allowed || ARRAY['sold_product_id'];
      END IF;
      IF OLD.payment_amount_cents IS NULL AND OLD.closer_id = app_user_id() AND EXISTS (
        SELECT 1 FROM pipeline_stages s WHERE s.id = OLD.stage_id AND s.key = 'AGENDOU_PAGAMENTO'
      ) THEN
        allowed := allowed || ARRAY['payment_amount_cents','payment_entry_cents',
          'payment_entry_paid','next_contact_at'];
      END IF;
    END IF;
    IF (to_jsonb(NEW) - allowed) IS DISTINCT FROM (to_jsonb(OLD) - allowed) THEN
      RAISE EXCEPTION 'closer só pode mover a etapa do lead' USING ERRCODE = 'insufficient_privilege';
    END IF;
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint

-- O SDR põe o closer do pagamento e da venda (0081): agora "o dono do lead que atua como SDR".
CREATE OR REPLACE FUNCTION leads_guard_owner_columns() RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = public, pg_temp
AS $$
DECLARE
  closer_ok boolean := NEW.closer_id IS NOT DISTINCT FROM OLD.closer_id;
  sdr_do_lead boolean;
BEGIN
  IF current_user = 'npac_app' AND app_role() IS DISTINCT FROM 'HEAD' THEN
    sdr_do_lead := app_atua_sdr() AND OLD.sdr_id = app_user_id();
    IF NOT closer_ok AND sdr_do_lead AND NEW.payment_amount_cents IS NULL THEN
      closer_ok := EXISTS (SELECT 1 FROM pipeline_stages s
          WHERE s.id = NEW.stage_id AND s.key = 'AGENDOU_PAGAMENTO')
        AND EXISTS (SELECT 1 FROM "user" u WHERE u.id = NEW.closer_id AND u.active AND u.can_close);
    END IF;
    IF NOT closer_ok AND sdr_do_lead AND NEW.sold_product_id IS NOT NULL THEN
      closer_ok := EXISTS (SELECT 1 FROM pipeline_stages s WHERE s.id = NEW.stage_id AND s.key = 'VENDA')
        AND (
          EXISTS (SELECT 1 FROM meetings m WHERE m.lead_id = NEW.id AND m.closer_id = NEW.closer_id
            AND m.outcome = 'DONE' AND m.canceled_at IS NULL)
          OR (
            NOT EXISTS (SELECT 1 FROM meetings m WHERE m.lead_id = NEW.id
              AND m.outcome = 'DONE' AND m.canceled_at IS NULL)
            AND EXISTS (SELECT 1 FROM products p JOIN "user" u ON u.id = p.closer_id
              WHERE p.id = NEW.sold_product_id AND p.closer_id = NEW.closer_id
                AND p.active AND u.active AND u.can_close)
          )
        );
    END IF;
    IF NOT closer_ok
      OR NEW.sdr_id IS DISTINCT FROM OLD.sdr_id
      OR NEW.created_by IS DISTINCT FROM OLD.created_by
      OR NEW.deleted_at IS DISTINCT FROM OLD.deleted_at
    THEN
      RAISE EXCEPTION 'só HEAD altera SDR, closer, autoria ou exclusão do lead'
        USING ERRCODE = 'insufficient_privilege';
    END IF;
  END IF;
  RETURN NEW;
END
$$;
