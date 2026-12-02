-- NPAC-102, Parte 1 (Igor, 02/12/2026; Gabriel "1A, 2A, 3B"): editar e apagar a própria mensagem do Chat por
-- 48 horas; Head e Diretoria apagam qualquer mensagem do Geral, sem prazo. O texto antigo não fica guardado.
-- O `npac_app` segue só com SELECT e INSERT: a mudança passa por `chat_editar` e `chat_apagar`.
-- `rev` = número da mudança na conversa: a tela só rebusca quando ele mudou.
ALTER TABLE "chat_messages" DROP CONSTRAINT "chat_body_length";--> statement-breakpoint
ALTER TABLE "chat_channels" ADD COLUMN "rev" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "chat_messages" ADD COLUMN "edited_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "chat_messages" ADD COLUMN "deleted_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "chat_messages" ADD COLUMN "rev" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
CREATE INDEX "chat_messages_rev_idx" ON "chat_messages" USING btree ("channel_id","rev") WHERE "chat_messages"."rev" > 0;--> statement-breakpoint
ALTER TABLE "chat_messages" ADD CONSTRAINT "chat_body_length" CHECK (case when "chat_messages"."deleted_at" is null then char_length("chat_messages"."body") between 1 and 2000 else "chat_messages"."body" = '' and "chat_messages"."lead_id" is null end);
--> statement-breakpoint
-- Mensagem nova nasce sem edição, sem exclusão e sem número de mudança (o resto da política é o da 0015).
DROP POLICY chat_messages_insert ON chat_messages;--> statement-breakpoint
CREATE POLICY chat_messages_insert ON chat_messages FOR INSERT WITH CHECK (
  author_id = (SELECT app_user_id()) AND chat_can_read(channel_id)
  AND (lead_id IS NULL OR lead_id IN (SELECT id FROM leads WHERE deleted_at IS NULL))
  AND edited_at IS NULL AND deleted_at IS NULL AND rev = 0
);
--> statement-breakpoint
-- Prazo para editar e apagar, contado do envio: o mesmo de CHAT_PRAZO_MS (`@npac/shared/chat`).
CREATE FUNCTION chat_prazo() RETURNS interval
  LANGUAGE sql IMMUTABLE
  SET search_path = public, pg_temp
AS $$ SELECT interval '48 hours' $$;
--> statement-breakpoint
-- A conversa é travada antes de ler a mensagem: duas mudanças na mesma conversa vão uma depois da outra, e os
-- números saem em sequência. P0002 = não existe, apagada, de outra pessoa ou de conversa que quem chama não lê
-- (a API responde 404); P0001 CHAT_PRAZO = passou do prazo. Quem chama confere se enxerga o lead (a função só
-- confere se ele existe). Texto e menção iguais: nada muda.
CREATE FUNCTION chat_editar(msg bigint, corpo text, lead uuid) RETURNS bigint
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = public, pg_temp
AS $$
DECLARE eu text := app_user_id(); canal uuid; n bigint; m chat_messages;
BEGIN
  SELECT x.channel_id INTO canal FROM chat_messages x WHERE x.id = msg;
  IF canal IS NULL OR eu IS NULL OR NOT chat_can_read(canal) THEN
    RAISE EXCEPTION 'Mensagem não encontrada' USING ERRCODE = 'P0002';
  END IF;
  SELECT c.rev INTO n FROM chat_channels c WHERE c.id = canal FOR NO KEY UPDATE;
  SELECT * INTO m FROM chat_messages x WHERE x.id = msg;
  IF m.deleted_at IS NOT NULL OR m.author_id <> eu THEN
    RAISE EXCEPTION 'Mensagem não encontrada' USING ERRCODE = 'P0002';
  END IF;
  IF m.body = corpo AND m.lead_id IS NOT DISTINCT FROM lead THEN RETURN n; END IF;
  IF m.created_at < now() - chat_prazo() THEN
    RAISE EXCEPTION 'CHAT_PRAZO' USING ERRCODE = 'P0001';
  END IF;
  IF lead IS NOT NULL AND lead IS DISTINCT FROM m.lead_id
    AND NOT EXISTS (SELECT 1 FROM leads l WHERE l.id = lead AND l.deleted_at IS NULL) THEN
    RAISE EXCEPTION 'Lead indisponível' USING ERRCODE = '22023';
  END IF;
  UPDATE chat_channels SET rev = chat_channels.rev + 1 WHERE id = canal RETURNING chat_channels.rev INTO n;
  UPDATE chat_messages SET body = corpo, lead_id = lead, edited_at = now(), rev = n WHERE id = msg;
  RETURN n;
END $$;
--> statement-breakpoint
CREATE FUNCTION chat_apagar(msg bigint) RETURNS bigint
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
  UPDATE chat_messages SET body = '', lead_id = NULL, deleted_at = now(), rev = n WHERE id = msg;
  RETURN n;
END $$;
--> statement-breakpoint
ALTER FUNCTION chat_prazo() OWNER TO npac_owner;--> statement-breakpoint
ALTER FUNCTION chat_editar(bigint, text, uuid) OWNER TO npac_owner;--> statement-breakpoint
ALTER FUNCTION chat_apagar(bigint) OWNER TO npac_owner;--> statement-breakpoint
REVOKE ALL ON FUNCTION chat_prazo(), chat_editar(bigint, text, uuid), chat_apagar(bigint) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION chat_prazo(), chat_editar(bigint, text, uuid), chat_apagar(bigint) TO npac_app;
