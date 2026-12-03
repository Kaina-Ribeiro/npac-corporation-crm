-- NPAC-102, Parte 2 (Igor, 02/12/2026: "anexar print, vídeo, etc, parecido com telegram"; telas aprovadas pelo
-- Gabriel): foto e PDF no Chat. Um arquivo por mensagem, nas colunas dela (a leitura segue a RLS da 0015 e o
-- `npac_app` continua só com SELECT e INSERT). O binário fica no volume (`MEDIA_DIR`); vídeo vai por link do Drive,
-- que mora no texto.
ALTER TABLE "chat_messages" DROP CONSTRAINT "chat_body_length";--> statement-breakpoint
ALTER TABLE "chat_messages" ADD COLUMN "request_key" uuid;--> statement-breakpoint
ALTER TABLE "chat_messages" ADD COLUMN "anexo_tipo" text;--> statement-breakpoint
ALTER TABLE "chat_messages" ADD COLUMN "anexo_mime" text;--> statement-breakpoint
ALTER TABLE "chat_messages" ADD COLUMN "anexo_bytes" integer;--> statement-breakpoint
ALTER TABLE "chat_messages" ADD COLUMN "anexo_nome" text;--> statement-breakpoint
ALTER TABLE "chat_messages" ADD COLUMN "anexo_largura" integer;--> statement-breakpoint
ALTER TABLE "chat_messages" ADD COLUMN "anexo_altura" integer;--> statement-breakpoint
ALTER TABLE "chat_messages" ADD COLUMN "anexo_chave" uuid;--> statement-breakpoint
ALTER TABLE "chat_messages" ADD COLUMN "anexo_chave_mini" uuid;--> statement-breakpoint
CREATE UNIQUE INDEX "chat_messages_request_key" ON "chat_messages" USING btree ("author_id","request_key") WHERE "chat_messages"."request_key" is not null;--> statement-breakpoint
CREATE INDEX "chat_messages_anexo_idx" ON "chat_messages" USING btree ("author_id","created_at") WHERE "chat_messages"."anexo_tipo" is not null;--> statement-breakpoint
ALTER TABLE "chat_messages" ADD CONSTRAINT "chat_anexo_ok" CHECK (case when "chat_messages"."anexo_tipo" is null
        then num_nonnulls("chat_messages"."anexo_mime", "chat_messages"."anexo_bytes", "chat_messages"."anexo_nome", "chat_messages"."anexo_largura", "chat_messages"."anexo_altura", "chat_messages"."anexo_chave", "chat_messages"."anexo_chave_mini") = 0
        else ("chat_messages"."deleted_at" is null and "chat_messages"."anexo_chave" is not null
          and "chat_messages"."anexo_bytes" between 1 and 20971520 and char_length("chat_messages"."anexo_nome") between 1 and 200
          and case "chat_messages"."anexo_tipo"
            when 'FOTO' then "chat_messages"."anexo_mime" in ('image/jpeg','image/png','image/webp')
              and "chat_messages"."anexo_largura" between 1 and 20000 and "chat_messages"."anexo_altura" between 1 and 20000
            when 'PDF' then "chat_messages"."anexo_mime" = 'application/pdf'
              and num_nonnulls("chat_messages"."anexo_largura", "chat_messages"."anexo_altura", "chat_messages"."anexo_chave_mini") = 0
            else false end) is true end);--> statement-breakpoint
ALTER TABLE "chat_messages" ADD CONSTRAINT "chat_body_length" CHECK (case when "chat_messages"."deleted_at" is null then char_length("chat_messages"."body") <= 2000 and ("chat_messages"."body" <> '' or "chat_messages"."anexo_tipo" is not null) else "chat_messages"."body" = '' and "chat_messages"."lead_id" is null end);
--> statement-breakpoint
-- O arquivo que deixa de ser de uma mensagem (apagada, LGPD ou linha excluída) vai para a fila que o worker de mídia
-- do Acompanhamento já esvazia a cada minuto.
CREATE FUNCTION chat_anexo_fora() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = public, pg_temp
AS $$
BEGIN
  INSERT INTO mentoria_midia_exclusao (chave_objeto)
  SELECT k::text FROM unnest(ARRAY[OLD.anexo_chave, OLD.anexo_chave_mini]) AS k
  WHERE k IS NOT NULL
    AND (TG_OP = 'DELETE' OR (k IS DISTINCT FROM NEW.anexo_chave AND k IS DISTINCT FROM NEW.anexo_chave_mini));
  RETURN NULL;
END $$;
--> statement-breakpoint
CREATE TRIGGER chat_anexo_fora AFTER DELETE OR UPDATE OF anexo_chave, anexo_chave_mini ON chat_messages
  FOR EACH ROW WHEN (OLD.anexo_chave IS NOT NULL) EXECUTE FUNCTION chat_anexo_fora();
--> statement-breakpoint
-- Igual à 0109, mais o arquivo: a apagada fica sem texto, sem menção e sem anexo.
CREATE OR REPLACE FUNCTION chat_apagar(msg bigint) RETURNS bigint
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = public, pg_temp
AS $$
DECLARE eu text := app_user_id(); canal uuid; n bigint; m chat_messages; lideranca boolean;
BEGIN
  SELECT x.channel_id INTO canal FROM chat_messages x WHERE x.id = msg;
  IF canal IS NULL OR eu IS NULL OR NOT chat_can_read(canal) THEN
    RAISE EXCEPTION 'Mensagem não encontrada' USING ERRCODE = 'P0002';
  END IF;
  -- 3B: no Geral, Head e Diretoria (`app_role()` devolve HEAD para as duas). Na privada, nunca.
  SELECT c.kind = 'GENERAL' AND coalesce(app_role() = 'HEAD', false) INTO lideranca
    FROM chat_channels c WHERE c.id = canal FOR NO KEY UPDATE;
  SELECT * INTO m FROM chat_messages x WHERE x.id = msg;
  IF m.deleted_at IS NOT NULL OR NOT (lideranca OR m.author_id = eu) THEN
    RAISE EXCEPTION 'Mensagem não encontrada' USING ERRCODE = 'P0002';
  END IF;
  IF NOT lideranca AND m.created_at < now() - chat_prazo() THEN
    RAISE EXCEPTION 'CHAT_PRAZO' USING ERRCODE = 'P0001';
  END IF;
  UPDATE chat_channels SET rev = chat_channels.rev + 1 WHERE id = canal RETURNING chat_channels.rev INTO n;
  UPDATE chat_messages SET body = '', lead_id = NULL, deleted_at = now(), rev = n,
    anexo_tipo = NULL, anexo_mime = NULL, anexo_bytes = NULL, anexo_nome = NULL, anexo_largura = NULL,
    anexo_altura = NULL, anexo_chave = NULL, anexo_chave_mini = NULL
  WHERE id = msg;
  RETURN n;
END $$;
--> statement-breakpoint
-- LGPD: igual à 0047, mais o arquivo das mensagens que mencionam o titular.
CREATE OR REPLACE FUNCTION lgpd_anonymize(target uuid, actor text, reason text) RETURNS boolean
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = public, pg_temp
AS $$
DECLARE active_sale boolean;
BEGIN
  SELECT EXISTS (SELECT 1 FROM deals d WHERE d.lead_id = target AND d.reversed_at IS NULL) INTO active_sale;
  UPDATE leads SET name = 'Titular anonimizado', phone_enc = NULL, phone_bidx = NULL, instagram = NULL,
    email_enc = NULL, email_bidx = NULL,
    summary = NULL, source_other = NULL, lost_reason_other = NULL, next_contact_at = NULL,
    anonymized_at = now(), updated_at = now(), version = version + 1,
    deleted_at = CASE WHEN active_sale THEN deleted_at ELSE coalesce(deleted_at, now()) END
  WHERE id = target AND anonymized_at IS NULL;
  IF NOT FOUND THEN RETURN false; END IF;
  UPDATE lead_notes SET body = '[removido a pedido do titular]' WHERE lead_id = target;
  UPDATE lead_tasks SET title = '[removido a pedido do titular]' WHERE lead_id = target;
  UPDATE chat_messages SET body = '[mensagem removida a pedido do titular]',
    anexo_tipo = NULL, anexo_mime = NULL, anexo_bytes = NULL, anexo_nome = NULL, anexo_largura = NULL,
    anexo_altura = NULL, anexo_chave = NULL, anexo_chave_mini = NULL
  WHERE lead_id = target;
  UPDATE form_responses SET answers_enc = NULL WHERE lead_id = target;
  INSERT INTO audit_log (actor_id, action, entity_type, entity_id, data)
  VALUES (actor, 'lgpd.anonymize', 'lead', target::text, jsonb_build_object('reason', reason));
  RETURN true;
END $$;
--> statement-breakpoint
ALTER FUNCTION chat_anexo_fora() OWNER TO npac_owner;--> statement-breakpoint
REVOKE ALL ON FUNCTION chat_anexo_fora() FROM PUBLIC;
