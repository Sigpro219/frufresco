-- Escenario 539: Garantizar unicidad (product_id, from_unit, to_unit) y RLS de escritura para compradores en product_conversions
-- 1. Deduplicar registros históricos conservando el más reciente por (product_id, from_unit, to_unit)
DELETE FROM public.product_conversions a
USING public.product_conversions b
WHERE a.product_id = b.product_id
  AND a.from_unit = b.from_unit
  AND a.to_unit = b.to_unit
  AND (
    COALESCE(a.created_at, '1970-01-01'::timestamptz) < COALESCE(b.created_at, '1970-01-01'::timestamptz)
    OR (
      COALESCE(a.created_at, '1970-01-01'::timestamptz) = COALESCE(b.created_at, '1970-01-01'::timestamptz)
      AND a.id < b.id
    )
  );

-- 2. Crear constraint único idempotente para habilitar ON CONFLICT (product_id, from_unit, to_unit)
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'product_conversions_product_from_to_key'
      AND conrelid = 'public.product_conversions'::regclass
  ) THEN
    ALTER TABLE public.product_conversions
      ADD CONSTRAINT product_conversions_product_from_to_key
      UNIQUE (product_id, from_unit, to_unit);
  END IF;
END $$;

-- 3. Habilitar RLS y políticas de lectura/escritura para usuarios autenticados (compradores/ops/admin)
ALTER TABLE public.product_conversions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Allow read product_conversions for authenticated" ON public.product_conversions;
CREATE POLICY "Allow read product_conversions for authenticated"
  ON public.product_conversions
  FOR SELECT
  TO authenticated
  USING (true);

DROP POLICY IF EXISTS "Allow insert product_conversions for authenticated" ON public.product_conversions;
CREATE POLICY "Allow insert product_conversions for authenticated"
  ON public.product_conversions
  FOR INSERT
  TO authenticated
  WITH CHECK (true);

DROP POLICY IF EXISTS "Allow update product_conversions for authenticated" ON public.product_conversions;
CREATE POLICY "Allow update product_conversions for authenticated"
  ON public.product_conversions
  FOR UPDATE
  TO authenticated
  USING (true)
  WITH CHECK (true);
