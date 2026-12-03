-- NPAC-102, Parte 3 (Igor, 02/12/2026: "parecido com telegram"; Gabriel "5A"): responder uma mensagem e reagir com
-- uma das seis reações. A resposta guarda só o ID da original (a citação é lida na hora). As reações moram na própria
-- mensagem, uma por pessoa: a leitura segue a RLS da 0015 e o `npac_app` continua só com SELECT e INSERT.
ALTER TABLE "chat_messages" ADD COLUMN "reply_to_id" bigint;--> statement-breakpoint
ALTER TABLE "chat_messages" ADD COLUMN "reacoes" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "chat_messages" ADD CONSTRAINT "chat_messages_reply_to_id_chat_messages_id_fk" FOREIGN KEY ("reply_to_id") REFERENCES "public"."chat_messages"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "chat_messages_reply_idx" ON "chat_messages" USING btree ("reply_to_id") WHERE "chat_messages"."reply_to_id" is not null;--> statement-breakpoint
ALTER TABLE "chat_messages" ADD CONSTRAINT "chat_reacoes_ok" CHECK (jsonb_typeof("chat_messages"."reacoes") = 'object' and ("chat_messages"."deleted_at" is null or "chat_messages"."reacoes" = '{}')
        and not jsonb_path_exists("chat_messages"."reacoes", '$.* ? (@.type() != "string" || !(@ == "👍" || @ == "❤️" || @ == "😂" || @ == "🔥" || @ == "👏" || @ == "🎉"))'));
--> statement-breakpoint
-- Igual à 0109, mais: mensagem nova nasce sem reação.
DROP POLICY chat_messages_insert ON chat_messages;--> statement-breakpoint
CREATE POLICY chat_messages_insert ON chat_messages FOR INSERT WITH CHECK (
  author_id = (SELECT app_user_id()) AND chat_can_read(channel_id)
  AND (lead_id IS NULL OR lead_id IN (SELECT id FROM leads WHERE deleted_at IS NULL))
  AND edited_at IS NULL AND deleted_at IS NULL AND rev = 0 AND reacoes = '{}'
);
--> statement-breakpoint
-- Só se responde uma mensagem da mesma conversa, que ainda existe no envio.
CREATE FUNCTION chat_resposta() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = public, pg_temp
AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM chat_messages o
    WHERE o.id = NEW.reply_to_id AND o.channel_id = NEW.channel_id AND o.deleted_at IS NULL) THEN
    RAISE EXCEPTION 'CHAT_RESPOSTA' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER chat_resposta BEFORE INSERT ON chat_messages
  FOR EACH ROW WHEN (NEW.reply_to_id IS NOT NULL) EXECUTE FUNCTION chat_resposta();
--> statement-breakpoint
-- Uma reação por pessoa: outra troca, nulo tira, a mesma não muda nada. Sem prazo, em qualquer mensagem que quem
-- chama lê. A trava da conversa é a de `chat_editar`: duas pessoas ao mesmo tempo não se apagam, e o número sobe
-- para a tela buscar. P0002 = não existe, apagada ou de conversa que quem chama não lê.
CREATE FUNCTION chat_reagir(msg bigint, emoji text) RETURNS bigint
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
  IF m.deleted_at IS NOT NULL THEN
    RAISE EXCEPTION 'Mensagem não encontrada' USING ERRCODE = 'P0002';
  END IF;
  IF m.reacoes ->> eu IS NOT DISTINCT FROM emoji THEN RETURN n; END IF;
  UPDATE chat_channels SET rev = chat_channels.rev + 1 WHERE id = canal RETURNING chat_channels.rev INTO n;
  UPDATE chat_messages SET rev = n, reacoes = CASE WHEN emoji IS NULL THEN m.reacoes - eu
    ELSE m.reacoes || jsonb_build_object(eu, emoji) END
  WHERE id = msg;
  RETURN n;
END $$;
--> statement-breakpoint
-- Igual à 0110, mais: a apagada perde as reações e a ligação com a original.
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
    anexo_altura = NULL, anexo_chave = NULL, anexo_chave_mini = NULL, reacoes = '{}', reply_to_id = NULL
  WHERE id = msg;
  RETURN n;
END $$;
--> statement-breakpoint
ALTER FUNCTION chat_resposta() OWNER TO npac_owner;--> statement-breakpoint
ALTER FUNCTION chat_reagir(bigint, text) OWNER TO npac_owner;--> statement-breakpoint
REVOKE ALL ON FUNCTION chat_resposta(), chat_reagir(bigint, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION chat_reagir(bigint, text) TO npac_app;
