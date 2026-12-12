-- ============================================================================
-- MIGRACIÓN EXPAND-ONLY ESCENARIO 619:
--   1. Agregar estado/acción 'voided' a red_box_items y red_box_transitions
--      para soportar reversión limpia rojo -> verde cuando el CR sigue abierto.
--   2. Reconciliar saldos históricos negativos en inventory_stocks.status = 'in_process'
--      originados por el Botón Rojo previo, usando reference_type neutral
--      ('red_box_legacy_in_process_reconciliation') sin alterar Balance Diario.
-- ============================================================================

BEGIN;

ALTER TABLE public.red_box_items
  DROP CONSTRAINT IF EXISTS red_box_items_status_check;

ALTER TABLE public.red_box_items
  ADD CONSTRAINT red_box_items_status_check
  CHECK (status IN (
    'open_quarantine',
    'replacement_requested',
    'returned_to_provider',
    'scrapped_merma',
    'cleaned_waste',
    'cleared_ok',
    'donated',
    'voided'
  ));

ALTER TABLE public.red_box_transitions
  DROP CONSTRAINT IF EXISTS red_box_transitions_action_check;

ALTER TABLE public.red_box_transitions
  ADD CONSTRAINT red_box_transitions_action_check
  CHECK (action IN (
    'created',
    'escalated_upstream',
    'replacement_triggered',
    'returned_provider',
    'scrapped_merma',
    'scrapped_cleaning',
    'cleared_ok',
    'donated',
    'voided'
  ));

DO $$
DECLARE
    rec RECORD;
    v_abs_qty NUMERIC;
BEGIN
    FOR rec IN
        SELECT
            s.id AS stock_id,
            s.product_id,
            s.warehouse_id,
            s.quantity
        FROM public.inventory_stocks s
        WHERE s.status = 'in_process'
          AND s.quantity < 0
          AND NOT EXISTS (
              SELECT 1
              FROM public.inventory_movements m
              WHERE m.reference_type = 'red_box_legacy_in_process_reconciliation'
                AND m.reference_id = s.id
          )
        ORDER BY s.id ASC
    LOOP
        v_abs_qty := ABS(rec.quantity);
        INSERT INTO public.inventory_movements (
            product_id,
            warehouse_id,
            quantity,
            type,
            reference_type,
            reference_id,
            notes,
            created_at,
            status_from,
            status_to
        ) VALUES (
            rec.product_id,
            rec.warehouse_id,
            v_abs_qty,
            'entry',
            'red_box_legacy_in_process_reconciliation',
            rec.stock_id,
            'Reconciliación Escenario 619: saneamiento saldo negativo histórico in_process',
            NOW(),
            NULL,
            'in_process'
        );
    END LOOP;
END $$;

COMMIT;
