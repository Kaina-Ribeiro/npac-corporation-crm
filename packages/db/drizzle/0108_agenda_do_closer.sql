CREATE TABLE "closer_agenda_sent" (
	"dia" date PRIMARY KEY NOT NULL,
	"sent_at" timestamp with time zone DEFAULT now() NOT NULL
);

--> statement-breakpoint
-- Agenda do dia do closer (NPAC-103, Igor 02/12/2026: "tem como avisar o closer de todas as reuniões
-- do dia, as 09h da manhã?"). O despertador da API roda sem usuário: só a função abaixo mexe na tabela.
ALTER TABLE closer_agenda_sent ENABLE ROW LEVEL SECURITY;
ALTER TABLE closer_agenda_sent FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
-- Das 9h ao meio-dia de Brasília, uma vez por dia: marca o dia e devolve as reuniões que ainda faltam
-- hoje, de cada closer ativo. Antes das 9h e do meio-dia em diante não devolve nada (API parada a
-- manhã inteira não manda a agenda à tarde). Com mais de uma instância, o ON CONFLICT deixa uma só.
CREATE FUNCTION closer_agenda_claim(p_now timestamptz)
RETURNS TABLE (closer_id text, scheduled_at timestamptz, lead_name text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  brasilia timestamp := p_now AT TIME ZONE 'America/Sao_Paulo';
BEGIN
  IF brasilia::time < time '09:00' OR brasilia::time >= time '12:00' THEN RETURN; END IF;
  INSERT INTO closer_agenda_sent (dia) VALUES (brasilia::date) ON CONFLICT DO NOTHING;
  IF NOT FOUND THEN RETURN; END IF;
  RETURN QUERY
  SELECT u.id, m.scheduled_at, l.name
  FROM meetings m
  JOIN leads l ON l.id = m.lead_id AND l.deleted_at IS NULL AND l.anonymized_at IS NULL
  JOIN "user" u ON u.id = m.closer_id AND u.active
  WHERE m.canceled_at IS NULL AND m.outcome IS NULL
    AND m.scheduled_at >= date_trunc('minute', p_now)
    AND m.scheduled_at < (brasilia::date + 1)::timestamp AT TIME ZONE 'America/Sao_Paulo'
  ORDER BY u.id, m.scheduled_at, l.name;
END $$;
--> statement-breakpoint
ALTER FUNCTION closer_agenda_claim(timestamptz) OWNER TO npac_owner;
REVOKE ALL ON FUNCTION closer_agenda_claim(timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION closer_agenda_claim(timestamptz) TO npac_app;
