-- Escenario 653: Trazabilidad de autoría en cotizaciones (Expand-Only idempotente)
ALTER TABLE public.quotes ADD COLUMN IF NOT EXISTS created_by uuid;
ALTER TABLE public.quotes ADD COLUMN IF NOT EXISTS created_by_name text;
ALTER TABLE public.quotes ADD COLUMN IF NOT EXISTS updated_by uuid;
ALTER TABLE public.quotes ADD COLUMN IF NOT EXISTS updated_by_name text;
