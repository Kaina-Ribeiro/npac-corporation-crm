ALTER TABLE "pipeline_stages" ADD COLUMN "call_target" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "pipeline_stages" ADD COLUMN "unknown_income" boolean DEFAULT false NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "pipeline_stages_call_target" ON "pipeline_stages" USING btree ("call_target") WHERE "pipeline_stages"."call_target";--> statement-breakpoint
ALTER TABLE "pipeline_stages" ADD CONSTRAINT "pipeline_stages_opcoes_lideranca" CHECK (not "pipeline_stages"."system" or (not "pipeline_stages"."call_target" and not "pipeline_stages"."unknown_income"));--> statement-breakpoint
-- NPAC-87 (Igor, 30/11/2026, "12A"): lead em "Descobrindo renda" entra também na etapa da liderança marcada
-- "Aceita lead sem renda" (além de Criando Relacionamento, Em follow-up e Sem Perfil, NPAC-86).
CREATE OR REPLACE FUNCTION leads_descobrindo_so_sondagem() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF NEW.income_band::text = 'DESCOBRINDO' AND NOT EXISTS (
       SELECT 1 FROM pipeline_stages s WHERE s.id = NEW.stage_id
         AND (s.key IN ('SONDAGEM', 'EM_FOLLOW', 'PERDIDO') OR s.unknown_income)) THEN
    RAISE EXCEPTION 'Lead em Descobrindo renda fica em Criando Relacionamento, Em follow-up, Sem Perfil ou etapa que aceita lead sem renda'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'leads_descobrindo_sondagem';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
-- A "Ligações" que a Head criou em produção (Igor, "11C, 12A, 13A"): já sai marcada, se houver exatamente uma
-- etapa da liderança com esse nome. Nos outros ambientes, a liderança marca em Admin → Etapas.
UPDATE pipeline_stages SET call_target = true, unknown_income = true
WHERE NOT system
  AND lower(translate(trim(label), 'çÇõÕãÃ', 'cCoOaA')) = 'ligacoes'
  AND (SELECT count(*) FROM pipeline_stages p
       WHERE NOT p.system AND lower(translate(trim(p.label), 'çÇõÕãÃ', 'cCoOaA')) = 'ligacoes') = 1;
