-- Elimina la firma legada de 9 argumentos de public.handle_inventory_movement
-- para resolver la ambigüedad HTTP 300 en PostgREST frente a la firma de 10 argumentos
-- (con p_created_at TIMESTAMPTZ DEFAULT now()).
DROP FUNCTION IF EXISTS public.handle_inventory_movement(
    UUID,
    UUID,
    NUMERIC,
    TEXT,
    TEXT,
    TEXT,
    TEXT,
    TEXT,
    UUID
);

NOTIFY pgrst, 'reload schema';
