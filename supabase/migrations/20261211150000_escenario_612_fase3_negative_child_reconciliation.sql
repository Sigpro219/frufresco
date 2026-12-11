-- ============================================================================
-- MIGRACIÓN CANÓNICA ESCENARIO 612 (FASE 3): RECONCILIACIÓN DE SALDOS
-- NEGATIVOS HISTÓRICOS EN HIJOS VERDADEROS (Compuerta 5 — 14 dígitos, Idempotente)
--
-- Propósito:
--   1. Localizar todo registro en inventory_stocks con status = 'available' y
--      quantity < 0 perteneciente a un SKU hijo verdadero (parent_id IS NOT NULL
--      AND parent_id <> id).
--   2. Trasladar ese saldo negativo histórico desde el hijo hacia su raíz
--      familiar física (máx. 5 saltos, anti-ciclo, conversión UOM canónica)
--      mediante pares de movimientos en inventory_movements con:
--        reference_type = 'family_hierarchy_reconciliation'
--        reference_id   = s.id (fila de inventory_stocks)
--   3. Conservar la masa neta total de la familia sin mutar inventory_stocks
--      directamente (delegado al trigger trigger_update_inventory_stock).
-- ============================================================================

BEGIN;

DO $$
DECLARE
    rec RECORD;
    v_curr_id UUID;
    v_parent_id UUID;
    v_visited UUID[];
    v_depth INTEGER;
    v_root_id UUID;
    v_root_accounting_id BIGINT;
    v_root_uom TEXT;
    v_child_bucket TEXT;
    v_root_bucket TEXT;
    v_factor NUMERIC;
    v_blocked BOOLEAN;
    v_child_abs_qty NUMERIC;
    v_root_deduct_qty NUMERIC;
BEGIN
    FOR rec IN
        SELECT
            s.id AS stock_id,
            s.product_id AS child_id,
            s.warehouse_id,
            s.quantity AS child_qty,
            c.accounting_id AS child_accounting_id,
            c.unit_of_measure AS child_uom,
            c.weight_kg AS child_weight_kg,
            c.web_conversion_factor AS child_wf
        FROM public.inventory_stocks s
        JOIN public.products c ON c.id = s.product_id
        WHERE s.status = 'available'
          AND s.quantity < 0
          AND c.parent_id IS NOT NULL
          AND c.parent_id <> c.id
          AND NOT EXISTS (
              SELECT 1
              FROM public.inventory_movements m
              WHERE m.reference_type = 'family_hierarchy_reconciliation'
                AND m.reference_id = s.id
          )
        ORDER BY c.accounting_id ASC NULLS LAST, s.id ASC
    LOOP
        v_curr_id := rec.child_id;
        v_visited := ARRAY[rec.child_id];
        v_depth := 0;

        WHILE v_depth < 5 LOOP
            SELECT p.parent_id INTO v_parent_id
            FROM public.products p
            WHERE p.id = v_curr_id;

            EXIT WHEN v_parent_id IS NULL;
            EXIT WHEN v_parent_id = v_curr_id;
            EXIT WHEN v_parent_id = ANY(v_visited);

            IF NOT EXISTS (SELECT 1 FROM public.products p WHERE p.id = v_parent_id) THEN
                EXIT;
            END IF;

            v_visited := array_append(v_visited, v_parent_id);
            v_curr_id := v_parent_id;
            v_depth := v_depth + 1;
        END LOOP;

        v_root_id := v_curr_id;
        IF v_root_id = rec.child_id THEN
            CONTINUE;
        END IF;

        SELECT p.accounting_id, p.unit_of_measure
        INTO v_root_accounting_id, v_root_uom
        FROM public.products p
        WHERE p.id = v_root_id;

        v_child_bucket := public.normalize_family_uom(rec.child_uom);
        v_root_bucket := public.normalize_family_uom(v_root_uom);
        v_blocked := FALSE;
        v_factor := 1.0;

        IF v_child_bucket = v_root_bucket THEN
            v_factor := 1.0;
        ELSIF v_child_bucket = 'LB' AND v_root_bucket = 'KG' THEN
            v_factor := 0.5;
        ELSIF v_child_bucket = 'KG' AND v_root_bucket = 'LB' THEN
            v_factor := 2.0;
        ELSIF v_child_bucket = 'G' AND v_root_bucket = 'KG' THEN
            v_factor := 0.001;
        ELSIF v_child_bucket = 'KG' AND v_root_bucket = 'G' THEN
            v_factor := 1000.0;
        ELSIF v_child_bucket = 'G' AND v_root_bucket = 'LB' THEN
            v_factor := 0.002;
        ELSIF v_child_bucket = 'LB' AND v_root_bucket = 'G' THEN
            v_factor := 500.0;
        ELSIF v_child_bucket = 'UN' AND v_root_bucket = 'KG' THEN
            v_factor := COALESCE(
                NULLIF(rec.child_weight_kg, 0),
                NULLIF(rec.child_wf, 0),
                CASE LOWER(TRIM(COALESCE(rec.child_uom, '')))
                    WHEN 'paquete 250 gramos' THEN 0.25
                    WHEN 'paquete 500 gramos' THEN 0.5
                    ELSE 1.0
                END
            );
        ELSE
            v_blocked := TRUE;
        END IF;

        IF v_blocked THEN
            RAISE NOTICE 'Reconciliación omitida por cross-UOM no-KG: hijo #% (%) -> padre #% (%)',
                rec.child_accounting_id, rec.child_uom, v_root_accounting_id, v_root_uom;
            CONTINUE;
        END IF;

        v_child_abs_qty := ABS(rec.child_qty);
        v_root_deduct_qty := ROUND((v_child_abs_qty * v_factor)::numeric, 2);

        -- 1. Acreditar al hijo para llevar su saldo available negativo a 0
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
            rec.child_id,
            rec.warehouse_id,
            v_child_abs_qty,
            'adjustment',
            'family_hierarchy_reconciliation',
            rec.stock_id,
            'Reconciliación Fase 3 Escenario 612: traslado de saldo negativo histórico al padre #' || COALESCE(v_root_accounting_id::text, v_root_id::text),
            NOW(),
            NULL,
            'available'
        );

        -- 2. Descontar el equivalente convertido de la raíz familiar
        IF v_root_deduct_qty > 0 THEN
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
                v_root_id,
                rec.warehouse_id,
                -v_root_deduct_qty,
                'adjustment',
                'family_hierarchy_reconciliation',
                rec.stock_id,
                'Reconciliación Fase 3 Escenario 612: absorción saldo negativo histórico de hijo #' || COALESCE(rec.child_accounting_id::text, rec.child_id::text),
                NOW(),
                'available',
                NULL
            );
        END IF;
    END LOOP;
END $$;

COMMIT;
