-- ============================================================================
-- MIGRACIÓN EXPAND-ONLY ESCENARIO 614: MOTOR CAJA ROJA INTRAMUROS (OPCION A)
-- 14 dígitos, idempotente, aditiva (sin borrado de columnas ni datos).
-- ============================================================================

BEGIN;

ALTER TABLE public.red_box_items
  ADD COLUMN IF NOT EXISTS root_product_id UUID NULL REFERENCES public.products(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS root_quantity NUMERIC(12,3) NULL,
  ADD COLUMN IF NOT EXISTS root_unit TEXT NULL,
  ADD COLUMN IF NOT EXISTS billing_return_id UUID NULL,
  ADD COLUMN IF NOT EXISTS pqr_id UUID NULL,
  ADD COLUMN IF NOT EXISTS source_movement_id UUID NULL;

ALTER TABLE public.red_box_items
  DROP CONSTRAINT IF EXISTS red_box_items_origin_stage_check;

ALTER TABLE public.red_box_items
  ADD CONSTRAINT red_box_items_origin_stage_check
  CHECK (origin_stage IN ('transporte', 'rectificar', 'alistar', 'recepcion', 'inventario', 'recogida', 'devoluciones'));

ALTER TABLE public.red_box_items
  DROP CONSTRAINT IF EXISTS red_box_items_status_check;

ALTER TABLE public.red_box_items
  ADD CONSTRAINT red_box_items_status_check
  CHECK (status IN ('open_quarantine', 'replacement_requested', 'returned_to_provider', 'scrapped_merma', 'cleared_ok', 'donated'));

ALTER TABLE public.red_box_transitions
  DROP CONSTRAINT IF EXISTS red_box_transitions_action_check;

ALTER TABLE public.red_box_transitions
  ADD CONSTRAINT red_box_transitions_action_check
  CHECK (action IN ('created', 'escalated_upstream', 'replacement_triggered', 'returned_provider', 'scrapped_merma', 'cleared_ok', 'donated'));

CREATE UNIQUE INDEX IF NOT EXISTS uq_red_box_open_order_item
  ON public.red_box_items (order_item_id)
  WHERE status = 'open_quarantine' AND order_item_id IS NOT NULL;

COMMIT;
