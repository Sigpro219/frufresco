-- ============================================================================
-- MIGRACIÓN CANÓNICA ESCENARIO 612: MOTOR DETERMINÍSTICO DE FAMILIA PADRE-HIJO
-- Y PARIDAD KARDEX EN PICKING (Compuerta 5 — 14 dígitos, Idempotente)
--
-- Snapshot previo de rollback exacto archivado en:
--   supabase/snapshots/20261211_live_inventory_triggers_snapshot.sql
--
-- Propósito:
--   1. Consagrar normalize_family_uom(TEXT) con paridad 1:1 con TypeScript.
--   2. Reemplazar handle_picking_inventory_deduction() para que:
--      - Sea el dueño único de descontar/revertir inventory_stocks.status='available'.
--      - Resuelva la raíz familiar hasta 5 saltos con guarda anti-ciclos e inmunidad
--        total a los SKUs auto-referenciados (parent_id = id) y padres inexistentes.
--      - Aplique conversión determinística de UOM (weight_kg > web_conversion_factor >
--        paquete 250/500g > 1.0), protegiendo hijos Kg->Kg con wf sucio.
--      - Maneje todas las transiciones quality_status x Δpicked (green<->red, re-guardado).
-- ============================================================================

BEGIN;

CREATE OR REPLACE FUNCTION public.normalize_family_uom(p_uom TEXT)
RETURNS TEXT
LANGUAGE sql
IMMUTABLE
AS $$
    SELECT CASE LOWER(TRIM(COALESCE(p_uom, '')))
        WHEN 'kg' THEN 'KG'
        WHEN 'kilo' THEN 'KG'
        WHEN 'kilos' THEN 'KG'
        WHEN 'kilogramo' THEN 'KG'
        WHEN 'kilogramos' THEN 'KG'
        WHEN 'lb' THEN 'LB'
        WHEN 'libra' THEN 'LB'
        WHEN 'libras' THEN 'LB'
        WHEN 'g' THEN 'G'
        WHEN 'gr' THEN 'G'
        WHEN 'gramo' THEN 'G'
        WHEN 'gramos' THEN 'G'
        ELSE 'UN'
    END;
$$;

CREATE OR REPLACE FUNCTION public.handle_picking_inventory_deduction()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    default_warehouse_id UUID;
    v_old_effective NUMERIC;
    v_new_effective NUMERIC;
    diff NUMERIC;

    v_curr_id UUID;
    v_parent_id UUID;
    v_visited UUID[] := ARRAY[NEW.product_id];
    v_depth INTEGER := 0;
    v_root_id UUID;

    v_child_accounting_id BIGINT;
    v_child_uom TEXT;
    v_child_weight_kg NUMERIC;
    v_child_wf NUMERIC;
    v_root_uom TEXT;

    v_child_bucket TEXT;
    v_root_bucket TEXT;
    v_factor NUMERIC := 1.0;
    v_blocked BOOLEAN := FALSE;
    v_target_id UUID;
    v_final_qty NUMERIC;
    v_note TEXT;
BEGIN
    -- Matriz cerrada de transiciones quality_status x Δpicked:
    -- green/yellow (picked) <-> red (0 efectivo) para revertir o aplicar en available
    v_old_effective := CASE
        WHEN COALESCE(OLD.quality_status, 'green') = 'red' THEN 0
        ELSE COALESCE(OLD.picked_quantity, 0)
    END;
    v_new_effective := CASE
        WHEN COALESCE(NEW.quality_status, 'green') = 'red' THEN 0
        ELSE COALESCE(NEW.picked_quantity, 0)
    END;

    diff := v_new_effective - v_old_effective;
    IF diff = 0 THEN
        RETURN NEW;
    END IF;

    -- Selección determinística de bodega
    SELECT id INTO default_warehouse_id
    FROM public.warehouses
    ORDER BY id ASC
    LIMIT 1;

    IF default_warehouse_id IS NULL THEN
        RETURN NEW;
    END IF;

    -- Resolución de raíz familiar hasta 5 saltos, inmune a parent_id = id, ciclos y padres ausentes
    v_curr_id := NEW.product_id;
    WHILE v_depth < 5 LOOP
        SELECT p.parent_id INTO v_parent_id
        FROM public.products p
        WHERE p.id = v_curr_id;

        EXIT WHEN v_parent_id IS NULL;
        EXIT WHEN v_parent_id = v_curr_id;
        EXIT WHEN v_parent_id = ANY(v_visited);

        -- Verificar existencia física del padre para evitar error de FK
        IF NOT EXISTS (SELECT 1 FROM public.products p WHERE p.id = v_parent_id) THEN
            EXIT;
        END IF;

        v_visited := array_append(v_visited, v_parent_id);
        v_curr_id := v_parent_id;
        v_depth := v_depth + 1;
    END LOOP;
    v_root_id := v_curr_id;

    SELECT p.accounting_id, p.unit_of_measure, p.weight_kg, p.web_conversion_factor
    INTO v_child_accounting_id, v_child_uom, v_child_weight_kg, v_child_wf
    FROM public.products p
    WHERE p.id = NEW.product_id;

    SELECT p.unit_of_measure
    INTO v_root_uom
    FROM public.products p
    WHERE p.id = v_root_id;

    IF v_root_id = NEW.product_id THEN
        v_factor := 1.0;
        v_target_id := NEW.product_id;
    ELSE
        v_child_bucket := public.normalize_family_uom(v_child_uom);
        v_root_bucket := public.normalize_family_uom(v_root_uom);

        IF v_child_bucket = v_root_bucket THEN
            v_factor := 1.0;
            v_target_id := v_root_id;
        ELSIF v_child_bucket = 'LB' AND v_root_bucket = 'KG' THEN
            v_factor := 0.5;
            v_target_id := v_root_id;
        ELSIF v_child_bucket = 'KG' AND v_root_bucket = 'LB' THEN
            v_factor := 2.0;
            v_target_id := v_root_id;
        ELSIF v_child_bucket = 'G' AND v_root_bucket = 'KG' THEN
            v_factor := 0.001;
            v_target_id := v_root_id;
        ELSIF v_child_bucket = 'KG' AND v_root_bucket = 'G' THEN
            v_factor := 1000.0;
            v_target_id := v_root_id;
        ELSIF v_child_bucket = 'G' AND v_root_bucket = 'LB' THEN
            v_factor := 0.002;
            v_target_id := v_root_id;
        ELSIF v_child_bucket = 'LB' AND v_root_bucket = 'G' THEN
            v_factor := 500.0;
            v_target_id := v_root_id;
        ELSIF v_child_bucket = 'UN' AND v_root_bucket = 'KG' THEN
            v_factor := COALESCE(
                NULLIF(v_child_weight_kg, 0),
                NULLIF(v_child_wf, 0),
                CASE LOWER(TRIM(COALESCE(v_child_uom, '')))
                    WHEN 'paquete 250 gramos' THEN 0.25
                    WHEN 'paquete 500 gramos' THEN 0.5
                    ELSE 1.0
                END
            );
            v_target_id := v_root_id;
        ELSE
            -- Raíz no-KG con UOM distinta: bloqueo explícito sin inventar factor
            v_blocked := TRUE;
            v_factor := 1.0;
            v_target_id := NEW.product_id;
        END IF;
    END IF;

    v_final_qty := ROUND((diff * v_factor)::numeric, 2);
    IF v_final_qty = 0 THEN
        RETURN NEW;
    END IF;

    IF v_blocked THEN
        v_note := 'Salida automática picking [SIN_FACTOR_CROSS_UOM]';
    ELSIF v_target_id <> NEW.product_id THEN
        v_note := 'Fraccionamiento (Hijo: #' || COALESCE(v_child_accounting_id::text, NEW.product_id::text) || ')';
    ELSE
        v_note := 'Salida automática picking';
    END IF;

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
        v_target_id,
        default_warehouse_id,
        -v_final_qty,
        'exit',
        'order_item',
        NEW.id,
        v_note,
        NOW(),
        'available',
        NULL
    );

    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trigger_deduct_picking ON public.order_items;

CREATE TRIGGER trigger_deduct_picking
AFTER UPDATE OF picked_quantity, quality_status ON public.order_items
FOR EACH ROW
EXECUTE FUNCTION public.handle_picking_inventory_deduction();

COMMENT ON FUNCTION public.handle_picking_inventory_deduction() IS 'Escenario 612 - Deducción/reversa atómica en raíz familiar con inmunidad self-parent, paridad UOM y matriz quality_status x Δpicked.';

COMMIT;
