-- NPAC-93 (Gabriel, 01/12/2026): "deve funcionar em todos os celulares e PCs conectados na conta"; o Igor
-- tem 2 celulares. A 0082 deixava um iPhone/iPad por pessoa (ativar no segundo tirava o primeiro). Agora
-- todo aparelho em que a pessoa ativou os avisos recebe. O que a 0082 queria evitar (inscrição morta de
-- iPhone que a Apple não devolve como 404/410 e fica na lista para sempre) passa a sair por tempo: iPhone
-- ou iPad em que o CRM não abre há mais de 30 dias. Desde o NPAC-71 o envio é paralelo e com prazo de
-- 10 s, então uma inscrição morta não atrasa os outros aparelhos; a limpeza só evita o acúmulo.
ALTER TABLE "push_subscriptions" ADD COLUMN "visto_em" timestamp with time zone DEFAULT now() NOT NULL;
--> statement-breakpoint
-- Interna: só as funções abaixo chamam (dono npac_owner, sem EXECUTE para o app).
CREATE FUNCTION push_limpar_parados(p_user text) RETURNS void
LANGUAGE sql SET search_path = public, pg_temp AS $$
  DELETE FROM push_subscriptions
  WHERE user_id = p_user AND push_no_iphone(endpoint, user_agent)
    AND visto_em < now() - interval '30 days'
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION push_subscribe(p_endpoint text, p_p256dh bytea, p_auth bytea, p_ua text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE uid text := app_user_id();
BEGIN
  IF uid IS NULL OR app_role() IS NULL THEN RAISE EXCEPTION 'sem usuário'; END IF;
  -- O mesmo aparelho sai de quem estava logado antes nele (um aparelho, uma conta).
  DELETE FROM push_subscriptions WHERE endpoint = p_endpoint;
  PERFORM push_limpar_parados(uid);
  INSERT INTO push_subscriptions (user_id, endpoint, p256dh, auth, user_agent)
  VALUES (uid, p_endpoint, p_p256dh, p_auth, p_ua);
END $$;
--> statement-breakpoint
-- O CRM abriu neste aparelho (`POST /api/push/subscriptions/check`): marca o visto e responde se a
-- inscrição é da pessoa. Grava no máximo uma vez por hora por aparelho. A inscrição de outra pessoa
-- responde false e não muda.
CREATE FUNCTION push_visto(p_endpoint text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE uid text := app_user_id();
BEGIN
  IF uid IS NULL THEN RETURN false; END IF;
  UPDATE push_subscriptions SET visto_em = now()
  WHERE endpoint = p_endpoint AND user_id = uid AND visto_em < now() - interval '1 hour';
  PERFORM push_limpar_parados(uid);
  RETURN EXISTS (SELECT 1 FROM push_subscriptions WHERE endpoint = p_endpoint AND user_id = uid);
END $$;
--> statement-breakpoint
ALTER FUNCTION push_limpar_parados(text) OWNER TO npac_owner;
--> statement-breakpoint
ALTER FUNCTION push_visto(text) OWNER TO npac_owner;
--> statement-breakpoint
REVOKE ALL ON FUNCTION push_limpar_parados(text), push_visto(text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION push_visto(text) TO npac_app;
