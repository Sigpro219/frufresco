-- ============================================================================
-- MIGRACIÓN CANÓNICA ESCENARIO 717: GOBERNANZA CENTRALIZADA DE SEDES & PLANTAS
-- (Expand-Only, 14 dígitos, Idempotente)
--
-- Propósito:
--   1. Ampliar public.warehouses (code, site_type, address, city,
--      is_hr_enabled, is_inventory_enabled, updated_at) con índices únicos y
--      trigger BEFORE UPDATE.
--   2. Ampliar public.collaborators con site_id FK a public.warehouses(id).
--   3. Endurecer RLS de public.warehouses: SELECT solo is_staff(); mutaciones
--      solo is_super_admin() (y service_role).
--   4. Actualizar public.handle_picking_inventory_deduction() para filtrar
--      is_active = true AND is_inventory_enabled = true.
--   5. Normalizar bodega existente como BODEGA_PRINCIPAL y sembrar SEDE_ADMIN
--      únicamente si existe al menos una bodega activa de inventario.
-- ============================================================================

BEGIN;

-- 1. Ampliación de public.warehouses
ALTER TABLE public.warehouses
    ADD COLUMN IF NOT EXISTS code TEXT,
    ADD COLUMN IF NOT EXISTS site_type TEXT NOT NULL DEFAULT 'bodega',
    ADD COLUMN IF NOT EXISTS address TEXT,
    ADD COLUMN IF NOT EXISTS city TEXT DEFAULT 'Bogotá D.C.',
    ADD COLUMN IF NOT EXISTS is_hr_enabled BOOLEAN NOT NULL DEFAULT TRUE,
    ADD COLUMN IF NOT EXISTS is_inventory_enabled BOOLEAN NOT NULL DEFAULT TRUE,
    ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT now();

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conname = 'warehouses_site_type_check'
          AND conrelid = 'public.warehouses'::regclass
    ) THEN
        ALTER TABLE public.warehouses
            ADD CONSTRAINT warehouses_site_type_check
            CHECK (site_type IN ('bodega', 'administrativa', 'planta', 'punto_venta', 'mixta'));
    END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS idx_warehouses_code_unique
    ON public.warehouses (UPPER(TRIM(code)))
    WHERE code IS NOT NULL AND TRIM(code) <> '';

CREATE UNIQUE INDEX IF NOT EXISTS idx_warehouses_name_unique
    ON public.warehouses (UPPER(TRIM(name)))
    WHERE TRIM(name) <> '';

CREATE OR REPLACE FUNCTION public.set_warehouses_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
    NEW.updated_at := NOW();
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_warehouses_updated_at ON public.warehouses;

CREATE TRIGGER trg_warehouses_updated_at
BEFORE UPDATE ON public.warehouses
FOR EACH ROW
EXECUTE FUNCTION public.set_warehouses_updated_at();

-- 2. Ampliación de public.collaborators
ALTER TABLE public.collaborators
    ADD COLUMN IF NOT EXISTS site_id UUID REFERENCES public.warehouses(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_collaborators_site_id
    ON public.collaborators (site_id)
    WHERE site_id IS NOT NULL;

-- 3. Endurecimiento RLS en public.warehouses
ALTER TABLE public.warehouses ENABLE ROW LEVEL SECURITY;

DO $$
DECLARE
    pol RECORD;
BEGIN
    FOR pol IN
        SELECT policyname
        FROM pg_policies
        WHERE schemaname = 'public'
          AND tablename = 'warehouses'
    LOOP
        EXECUTE format('DROP POLICY IF EXISTS %I ON public.warehouses', pol.policyname);
    END LOOP;
END $$;

CREATE POLICY "warehouses_select_staff"
    ON public.warehouses
    FOR SELECT
    TO authenticated
    USING (public.is_staff(auth.uid()));

CREATE POLICY "warehouses_insert_super_admin"
    ON public.warehouses
    FOR INSERT
    TO authenticated
    WITH CHECK (public.is_super_admin(auth.uid()));

CREATE POLICY "warehouses_update_super_admin"
    ON public.warehouses
    FOR UPDATE
    TO authenticated
    USING (public.is_super_admin(auth.uid()))
    WITH CHECK (public.is_super_admin(auth.uid()));

CREATE POLICY "warehouses_delete_super_admin"
    ON public.warehouses
    FOR DELETE
    TO authenticated
    USING (public.is_super_admin(auth.uid()));

-- 4. Actualización del trigger de picking (Escenario 612 + filtro is_inventory_enabled)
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

    -- Selección determinística de bodega habilitada para inventario
    SELECT id INTO default_warehouse_id
    FROM public.warehouses
    WHERE is_active = true
      AND is_inventory_enabled = true
    ORDER BY (UPPER(TRIM(COALESCE(code, ''))) = 'BODEGA_PRINCIPAL') DESC, id ASC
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

-- 5. Normalización de bodega(s) de inventario existentes (tolerante a nombres reales)
UPDATE public.warehouses
SET site_type = COALESCE(NULLIF(TRIM(site_type), ''), 'bodega'),
    is_hr_enabled = true,
    is_inventory_enabled = true
WHERE is_active = true
  AND is_inventory_enabled = true;

DO $$
DECLARE
    v_principal_id UUID;
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM public.warehouses
        WHERE UPPER(TRIM(COALESCE(code, ''))) = 'BODEGA_PRINCIPAL'
    ) THEN
        SELECT id INTO v_principal_id
        FROM public.warehouses
        WHERE is_active = true
          AND is_inventory_enabled = true
        ORDER BY id ASC
        LIMIT 1;

        IF v_principal_id IS NOT NULL THEN
            UPDATE public.warehouses
            SET code = 'BODEGA_PRINCIPAL',
                site_type = COALESCE(NULLIF(TRIM(site_type), ''), 'bodega'),
                is_hr_enabled = true,
                is_inventory_enabled = true
            WHERE id = v_principal_id;
        END IF;
    END IF;
END $$;

-- 6. Semilla idempotente de Sede Administrativa (solo si existe bodega de inventario activa)
DO $$
BEGIN
    IF EXISTS (
        SELECT 1
        FROM public.warehouses
        WHERE is_active = true
          AND is_inventory_enabled = true
    ) THEN
        IF NOT EXISTS (
            SELECT 1
            FROM public.warehouses
            WHERE UPPER(TRIM(COALESCE(code, ''))) = 'SEDE_ADMIN'
               OR UPPER(TRIM(name)) = 'SEDE ADMINISTRATIVA'
        ) THEN
            INSERT INTO public.warehouses (
                name,
                code,
                location,
                site_type,
                city,
                is_active,
                is_hr_enabled,
                is_inventory_enabled
            ) VALUES (
                'Sede Administrativa',
                'SEDE_ADMIN',
                'Sede Administrativa',
                'administrativa',
                'Bogotá D.C.',
                true,
                true,
                false
            );
        END IF;
    END IF;
END $$;

COMMIT;
