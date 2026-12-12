-- ============================================================================
-- MIGRACIÓN EXPAND-ONLY ESCENARIO 620:
--   1. Índice único parcial en red_box_items(billing_return_id) para puente
--      idempotente desde /ops/devoluciones.
--   2. Columnas aditivas de liquidación parcial en provider_novelties para
--      reembolsos returned_provider de Caja Roja sin voided_at total.
-- ============================================================================

BEGIN;

CREATE UNIQUE INDEX IF NOT EXISTS uq_red_box_open_billing_return
  ON public.red_box_items (billing_return_id)
  WHERE status = 'open_quarantine' AND billing_return_id IS NOT NULL;

ALTER TABLE public.provider_novelties
  ADD COLUMN IF NOT EXISTS red_box_id UUID NULL REFERENCES public.red_box_items(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS unit_cost NUMERIC(12,2) NULL,
  ADD COLUMN IF NOT EXISTS refund_amount NUMERIC(12,2) NULL,
  ADD COLUMN IF NOT EXISTS settlement_status TEXT NOT NULL DEFAULT 'pending',
  ADD COLUMN IF NOT EXISTS settled_at TIMESTAMPTZ NULL,
  ADD COLUMN IF NOT EXISTS settled_by UUID NULL;

ALTER TABLE public.provider_novelties
  DROP CONSTRAINT IF EXISTS provider_novelties_settlement_status_check;

ALTER TABLE public.provider_novelties
  ADD CONSTRAINT provider_novelties_settlement_status_check
  CHECK (settlement_status IN ('pending', 'settled_cash', 'settled_credit', 'dismissed'));

COMMIT;
