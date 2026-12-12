-- ============================================================================
-- MIGRACIÓN EXPAND-ONLY ESCENARIO 614 (BLOQUE A):
-- Basura/Descapote (Col R: waste_cleaning), Taxonomía RCA L1/L2 & Imputabilidad.
-- 14 dígitos, idempotente, aditiva.
-- ============================================================================

BEGIN;

ALTER TABLE public.red_box_items
  ADD COLUMN IF NOT EXISTS rca_category_l1 TEXT NULL,
  ADD COLUMN IF NOT EXISTS rca_category_l2 TEXT NULL,
  ADD COLUMN IF NOT EXISTS imputed_responsible TEXT NULL;

ALTER TABLE public.red_box_items
  DROP CONSTRAINT IF EXISTS red_box_items_imputed_responsible_check;

ALTER TABLE public.red_box_items
  ADD CONSTRAINT red_box_items_imputed_responsible_check
  CHECK (
    imputed_responsible IS NULL OR
    imputed_responsible IN ('proveedor', 'bodega', 'picking', 'transporte', 'comercial', 'cliente')
  );

ALTER TABLE public.red_box_items
  DROP CONSTRAINT IF EXISTS red_box_items_status_check;

ALTER TABLE public.red_box_items
  ADD CONSTRAINT red_box_items_status_check
  CHECK (
    status IN (
      'open_quarantine',
      'replacement_requested',
      'returned_to_provider',
      'scrapped_merma',
      'cleaned_waste',
      'cleared_ok',
      'donated'
    )
  );

ALTER TABLE public.red_box_transitions
  DROP CONSTRAINT IF EXISTS red_box_transitions_action_check;

ALTER TABLE public.red_box_transitions
  ADD CONSTRAINT red_box_transitions_action_check
  CHECK (
    action IN (
      'created',
      'escalated_upstream',
      'replacement_triggered',
      'returned_provider',
      'scrapped_merma',
      'scrapped_cleaning',
      'cleared_ok',
      'donated'
    )
  );

COMMIT;
