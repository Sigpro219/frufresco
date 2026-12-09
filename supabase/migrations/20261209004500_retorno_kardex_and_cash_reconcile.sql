-- Escenario 586 (Corte 3): Extensión de handle_inventory_movement con p_created_at y arqueo de recaudo en route_stops
-- Migración aditiva (Expand-Only) e idempotente; preserva retrocompatibilidad sin eliminar triggers existentes.

CREATE OR REPLACE FUNCTION public.handle_inventory_movement(
    p_product_id UUID,
    p_warehouse_id UUID,
    p_quantity DECIMAL,
    p_type TEXT, -- entry, exit, adjustment, transfer
    p_status_from TEXT DEFAULT 'available',
    p_status_to TEXT DEFAULT 'available',
    p_notes TEXT DEFAULT '',
    p_reference_type TEXT DEFAULT 'manual',
    p_reference_id UUID DEFAULT NULL,
    p_created_at TIMESTAMPTZ DEFAULT now()
)
RETURNS UUID AS $$
DECLARE
    v_movement_id UUID;
BEGIN
    -- 1. Registrar el movimiento respetando p_created_at cuando se especifica (regla D+1)
    INSERT INTO inventory_movements (
        product_id, warehouse_id, quantity, type,
        status_from, status_to, notes, reference_type, reference_id, created_at
    )
    VALUES (
        p_product_id, p_warehouse_id, p_quantity, p_type,
        p_status_from, p_status_to, p_notes, p_reference_type, p_reference_id, COALESCE(p_created_at, now())
    )
    RETURNING id INTO v_movement_id;

    -- 2. Actualizar status_from (restar)
    IF p_status_from IS NOT NULL AND p_status_from <> '' THEN
        INSERT INTO inventory_stocks (product_id, warehouse_id, status, quantity)
        VALUES (p_product_id, p_warehouse_id, p_status_from, -p_quantity)
        ON CONFLICT (product_id, warehouse_id, status)
        DO UPDATE SET
            quantity = inventory_stocks.quantity - p_quantity,
            updated_at = now();
    END IF;

    -- 3. Actualizar status_to (sumar)
    IF p_status_to IS NOT NULL AND p_status_to <> '' THEN
        INSERT INTO inventory_stocks (product_id, warehouse_id, status, quantity)
        VALUES (p_product_id, p_warehouse_id, p_status_to, p_quantity)
        ON CONFLICT (product_id, warehouse_id, status)
        DO UPDATE SET
            quantity = inventory_stocks.quantity + p_quantity,
            updated_at = now();
    END IF;

    RETURN v_movement_id;
END;
$$ LANGUAGE plpgsql;

ALTER TABLE public.route_stops
  ADD COLUMN IF NOT EXISTS cash_reconciled_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS cash_reconciled_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS cash_reconciled_notes TEXT;
