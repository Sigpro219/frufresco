-- Escenario 684: Índice compuesto parcial para acelerar el Centro Documental B2B (/api/b2b/invoices)
CREATE INDEX IF NOT EXISTS idx_orders_profile_created_active
ON public.orders (profile_id, created_at DESC)
WHERE status <> 'cancelled';
