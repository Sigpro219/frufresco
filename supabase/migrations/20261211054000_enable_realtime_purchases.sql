-- Habilita Realtime para public.purchases de forma idempotente (Escenario 597)
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_publication_tables
        WHERE pubname = 'supabase_realtime'
          AND schemaname = 'public'
          AND tablename = 'purchases'
    ) THEN
        ALTER PUBLICATION supabase_realtime ADD TABLE public.purchases;
    END IF;
END
$$;
