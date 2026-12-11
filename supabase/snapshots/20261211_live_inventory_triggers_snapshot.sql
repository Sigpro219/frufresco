-- ============================================================================
-- SNAPSHOT FASE 0 (SOLO LECTURA / ROLLBACK EXACTO) — 2026-12-11
-- Capturado de BD viva (FruFrescoSandbox / main) previo a Escenario 612.
-- Propósito: Preservar la definición exacta de triggers y funciones de inventario
--            que no figuraban en supabase/migrations/.
--
-- Triggers activos verificados en information_schema.triggers:
--   1. inventory_movements.trg_update_inventory_stock
--      - AFTER INSERT -> EXECUTE FUNCTION trigger_update_inventory_stock()
--      - AFTER UPDATE -> EXECUTE FUNCTION trigger_update_inventory_stock()
--      - AFTER DELETE -> EXECUTE FUNCTION trigger_update_inventory_stock()
--   2. order_items.trigger_deduct_picking
--      - AFTER UPDATE -> EXECUTE FUNCTION handle_picking_inventory_deduction()
--   3. order_items.trigger_delete_picking_on_item_delete
--      - AFTER DELETE -> EXECUTE FUNCTION handle_order_item_deletion()
-- ============================================================================

CREATE OR REPLACE FUNCTION public.handle_picking_inventory_deduction()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
DECLARE
    default_warehouse_id UUID;
    diff DECIMAL;
BEGIN
    -- Obtener ID de la bodega principal
    SELECT id INTO default_warehouse_id FROM warehouses LIMIT 1;
    
    -- Calcular la diferencia de lo que se acaba de alistar (soporta ediciones y correcciones)
    diff := COALESCE(NEW.picked_quantity, 0) - COALESCE(OLD.picked_quantity, 0);
    -- Solo actuar si hubo cambio en la cantidad alistada
    IF diff <> 0 THEN
        
        -- EXCEPCIÓN: Rechazos (Calidad Roja) no restan stock comercial
        IF NEW.quality_status = 'red' THEN
            RETURN NEW;
        END IF;
        -- Insertar movimiento de SALIDA para el SKU real vendido (sea hijo o padre directo)
        -- Cumple con la regla de negocio: Compras, Alistas y Descuentas por SKU Hijo directamente
        INSERT INTO inventory_movements (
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
            NEW.product_id, -- Siempre descontamos directamente del SKU de la orden (sin redirección)
            default_warehouse_id,
            -diff, -- Signo negativo para RESTAR del stock
            'exit',
            'order_item',
            NEW.id,
            'Salida automática picking (Gestión directa por SKU)',
            NOW(),
            'available', -- Descontamos del stock disponible
            NULL
        );
    END IF;
    RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.trigger_update_inventory_stock()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
DECLARE
    v_qty_from DECIMAL;
    v_qty_to DECIMAL;
BEGIN
    -- PASO A: REVERTIR EL EFECTO DEL REGISTRO ANTERIOR SI ES UPDATE O DELETE
    IF TG_OP = 'UPDATE' OR TG_OP = 'DELETE' THEN
        IF OLD.status_from IS NOT NULL AND OLD.status_from <> '' AND OLD.status_to IS NOT NULL AND OLD.status_to <> '' THEN
            IF OLD.status_from = OLD.status_to THEN
                v_qty_from := 0;
                v_qty_to := OLD.quantity;
            ELSE
                IF OLD.quantity < 0 THEN
                    v_qty_from := OLD.quantity;
                    v_qty_to := -OLD.quantity;
                ELSE
                    v_qty_from := -OLD.quantity;
                    v_qty_to := OLD.quantity;
                END IF;
            END IF;
        ELSIF OLD.status_from IS NOT NULL AND OLD.status_from <> '' THEN
            v_qty_from := OLD.quantity;
            v_qty_to := 0;
        ELSIF OLD.status_to IS NOT NULL AND OLD.status_to <> '' THEN
            v_qty_from := 0;
            v_qty_to := OLD.quantity;
        ELSE
            v_qty_from := 0;
            v_qty_to := 0;
        END IF;

        -- Revertir restando v_qty_from de status_from
        IF v_qty_from <> 0 THEN
            UPDATE inventory_stocks 
            SET quantity = inventory_stocks.quantity - v_qty_from,
                updated_at = now()
            WHERE product_id = OLD.product_id 
              AND warehouse_id = OLD.warehouse_id 
              AND status = OLD.status_from;
        END IF;

        -- Revertir restando v_qty_to de status_to
        IF v_qty_to <> 0 THEN
            UPDATE inventory_stocks 
            SET quantity = inventory_stocks.quantity - v_qty_to,
                updated_at = now()
            WHERE product_id = OLD.product_id 
              AND warehouse_id = OLD.warehouse_id 
              AND status = OLD.status_to;
        END IF;
    END IF;

    -- PASO B: APLICAR EL EFECTO DEL NUEVO REGISTRO SI ES INSERT O UPDATE
    IF TG_OP = 'INSERT' OR TG_OP = 'UPDATE' THEN
        IF NEW.status_from IS NOT NULL AND NEW.status_from <> '' AND NEW.status_to IS NOT NULL AND NEW.status_to <> '' THEN
            IF NEW.status_from = NEW.status_to THEN
                v_qty_from := 0;
                v_qty_to := NEW.quantity;
            ELSE
                IF NEW.quantity < 0 THEN
                    v_qty_from := NEW.quantity;
                    v_qty_to := -NEW.quantity;
                ELSE
                    v_qty_from := -NEW.quantity;
                    v_qty_to := NEW.quantity;
                END IF;
            END IF;
        ELSIF NEW.status_from IS NOT NULL AND NEW.status_from <> '' THEN
            v_qty_from := NEW.quantity;
            v_qty_to := 0;
        ELSIF NEW.status_to IS NOT NULL AND NEW.status_to <> '' THEN
            v_qty_from := 0;
            v_qty_to := NEW.quantity;
        ELSE
            v_qty_from := 0;
            v_qty_to := 0;
        END IF;

        -- Aplicar sumando v_qty_from a status_from
        IF v_qty_from <> 0 THEN
            INSERT INTO inventory_stocks (product_id, warehouse_id, status, quantity)
            VALUES (NEW.product_id, NEW.warehouse_id, NEW.status_from, v_qty_from)
            ON CONFLICT (product_id, warehouse_id, status)
            DO UPDATE SET 
                quantity = inventory_stocks.quantity + v_qty_from,
                updated_at = now();
        END IF;

        -- Aplicar sumando v_qty_to a status_to
        IF v_qty_to <> 0 THEN
            INSERT INTO inventory_stocks (product_id, warehouse_id, status, quantity)
            VALUES (NEW.product_id, NEW.warehouse_id, NEW.status_to, v_qty_to)
            ON CONFLICT (product_id, warehouse_id, status)
            DO UPDATE SET 
                quantity = inventory_stocks.quantity + v_qty_to,
                updated_at = now();
        END IF;
    END IF;

    -- PASO C: AUTO-LIMPIEZA DE FILAS EN CERO DE ESTADOS TEMPORALES
    DELETE FROM inventory_stocks 
    WHERE quantity = 0 AND status <> 'available';

    IF TG_OP = 'DELETE' THEN
        RETURN OLD;
    ELSE
        RETURN NEW;
    END IF;
END;
$function$;

CREATE OR REPLACE FUNCTION public.handle_inventory_movement(
    p_product_id uuid,
    p_warehouse_id uuid,
    p_quantity numeric,
    p_type text,
    p_status_from text DEFAULT 'available'::text,
    p_status_to text DEFAULT 'available'::text,
    p_notes text DEFAULT ''::text,
    p_reference_type text DEFAULT 'manual'::text,
    p_reference_id uuid DEFAULT NULL::uuid,
    p_created_at timestamp with time zone DEFAULT now()
)
 RETURNS uuid
 LANGUAGE plpgsql
AS $function$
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
$function$;

CREATE OR REPLACE FUNCTION public.calculate_inventory_diff()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
BEGIN
    IF NEW.actual_qty IS NOT NULL THEN
        NEW.difference_qty = NEW.actual_qty - NEW.expected_qty;
        IF NEW.expected_qty != 0 THEN
            NEW.difference_percent = (ABS(NEW.difference_qty) / NEW.expected_qty) * 100;
        ELSE
            NEW.difference_percent = 100;
        END IF;
        NEW.captured_at = now();
    END IF;
    RETURN NEW;
END;
$function$;

-- Verificado idéntico en Producción y Sandbox (2026-12-11):
CREATE OR REPLACE FUNCTION public.handle_order_item_deletion()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
BEGIN
    -- Borrar automáticamente los movimientos de picking huérfanos
    DELETE FROM inventory_movements 
    WHERE reference_type = 'order_item' AND reference_id = OLD.id;
    RETURN OLD;
END;
$function$;
