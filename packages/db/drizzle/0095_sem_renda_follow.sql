-- NPAC-86 (Gabriel, 30/11/2026): sem a renda, o lead também vai para Em follow-up e Sem Perfil, para
-- marcar um novo follow quando não responde. Reunião e venda continuam só depois de descobrir a renda
-- (gatilho meetings_renda_descoberta da 0041, sem mudança). A API decide o cadastro.
CREATE OR REPLACE FUNCTION leads_descobrindo_so_sondagem() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF NEW.income_band::text = 'DESCOBRINDO'
     AND (SELECT key FROM pipeline_stages WHERE id = NEW.stage_id) IS DISTINCT FROM 'SONDAGEM'
     AND (SELECT key FROM pipeline_stages WHERE id = NEW.stage_id) IS DISTINCT FROM 'EM_FOLLOW'
     AND (SELECT key FROM pipeline_stages WHERE id = NEW.stage_id) IS DISTINCT FROM 'PERDIDO' THEN
    RAISE EXCEPTION 'Lead em Descobrindo renda fica em Criando Relacionamento, Em follow-up ou Sem Perfil'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'leads_descobrindo_sondagem';
  END IF;
  RETURN NEW;
END $$;
