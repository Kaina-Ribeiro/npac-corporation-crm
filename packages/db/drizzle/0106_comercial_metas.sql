-- NPAC-97, Parte 4 (Gabriel, 01/12/2026, "6A", "2A"): a meta de ganhos da equipe por mês, digitada no Painel
-- comercial. Lê e grava só a liderança: `app_role()` devolve 'HEAD' também para a Diretoria (0021).
CREATE TABLE "comercial_metas" (
	"mes" text PRIMARY KEY NOT NULL,
	"ganhos" integer NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"updated_by" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "comercial_metas_mes" CHECK ("comercial_metas"."mes" ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
	CONSTRAINT "comercial_metas_ganhos" CHECK ("comercial_metas"."ganhos" between 1 and 9999)
);
--> statement-breakpoint
ALTER TABLE "comercial_metas" ADD CONSTRAINT "comercial_metas_updated_by_user_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE comercial_metas ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE comercial_metas FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY comercial_metas_select ON comercial_metas FOR SELECT USING ((SELECT app_role()) = 'HEAD');--> statement-breakpoint
CREATE POLICY comercial_metas_insert ON comercial_metas FOR INSERT WITH CHECK ((SELECT app_role()) = 'HEAD');--> statement-breakpoint
CREATE POLICY comercial_metas_update ON comercial_metas FOR UPDATE USING ((SELECT app_role()) = 'HEAD')
  WITH CHECK ((SELECT app_role()) = 'HEAD');--> statement-breakpoint
-- Sem DELETE: a meta muda, não some.
GRANT SELECT, INSERT, UPDATE ON comercial_metas TO npac_app;
