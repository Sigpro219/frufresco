-- ============================================================================
-- Escenario 699 — Modalidad Dual en Lista Colaboradores & Segundas
-- pricing_strategy: 'fixed' (sin inventario) vs 'at_cost' (costo + IVA, descarga Columna N)
-- Migración 14 dígitos, Expand-Only, 100% idempotente.
-- ============================================================================

ALTER TABLE public.pricing_model_prices
    ADD COLUMN IF NOT EXISTS pricing_strategy TEXT NOT NULL DEFAULT 'fixed';

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'pricing_model_prices_pricing_strategy_check'
    ) THEN
        ALTER TABLE public.pricing_model_prices
            ADD CONSTRAINT pricing_model_prices_pricing_strategy_check
            CHECK (pricing_strategy IN ('fixed', 'at_cost'));
    END IF;
END $$;

-- Backfill puntual: #663 Cubeta huevos tipo AA x 30 unds. en Lista Colaboradores & Segundas
UPDATE public.pricing_model_prices
SET pricing_strategy = 'at_cost',
    updated_at = now()
WHERE model_id = '20326c66-1015-4697-a649-7225c331e36b'
  AND product_id = 'b9ee84ba-fdaa-4e53-9a09-0ed6ac48ce33';
