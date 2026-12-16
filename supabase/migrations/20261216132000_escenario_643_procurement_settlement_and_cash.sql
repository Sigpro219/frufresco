-- =========================================================================
-- Escenario 643: Módulo de Liquidación y Causación de Compras & Gastos
-- (Espejo de Facturación), WorldOffice 45-Col (FC/DSI/EQ), Submódulo
-- /ops/gastos, Documentos Equivalentes Media Carta y Balance de Caja Menor
-- =========================================================================

-- 1. Tablas de Encabezado de Liquidación y Documentos Equivalentes
CREATE TABLE IF NOT EXISTS public.procurement_settlement_batches (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    scope TEXT NOT NULL CHECK (scope IN ('products', 'services')),
    date_from DATE NOT NULL,
    date_to DATE NOT NULL,
    dsi_start BIGINT NOT NULL,
    dsi_end BIGINT NOT NULL,
    eq_start BIGINT NOT NULL,
    eq_end BIGINT NOT NULL,
    documents_count INTEGER NOT NULL DEFAULT 0,
    items_count INTEGER NOT NULL DEFAULT 0,
    total_cash NUMERIC(14,2) NOT NULL DEFAULT 0,
    total_credit NUMERIC(14,2) NOT NULL DEFAULT 0,
    created_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.procurement_settlement_documents (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    batch_id UUID NOT NULL REFERENCES public.procurement_settlement_batches(id) ON DELETE RESTRICT,
    doc_scope TEXT NOT NULL CHECK (doc_scope IN ('products', 'services')),
    doc_type TEXT NOT NULL DEFAULT 'FC',
    prefix TEXT NOT NULL DEFAULT 'DSI',
    dsi_number BIGINT NOT NULL,
    ext_prefix TEXT NOT NULL DEFAULT 'EQ',
    eq_number BIGINT NOT NULL,
    provider_id UUID REFERENCES public.providers(id) ON DELETE RESTRICT,
    delivery_date DATE NOT NULL,
    payment_method TEXT NOT NULL CHECK (payment_method IN ('cash', 'credit')),
    total_amount NUMERIC(14,2) NOT NULL DEFAULT 0,
    equivalent_doc_url TEXT,
    vendor_signature_url TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT procurement_settlement_documents_dsi_unique UNIQUE (dsi_number),
    CONSTRAINT procurement_settlement_documents_eq_unique UNIQUE (eq_number)
);

CREATE INDEX IF NOT EXISTS idx_proc_settlement_docs_batch
    ON public.procurement_settlement_documents(batch_id);
CREATE INDEX IF NOT EXISTS idx_proc_settlement_docs_delivery_prov
    ON public.procurement_settlement_documents(delivery_date, provider_id, payment_method);

-- 2. Columnas Aditivas (Expand-Only)
ALTER TABLE public.cash_budgets
    ADD COLUMN IF NOT EXISTS voucher_number TEXT,
    ADD COLUMN IF NOT EXISTS acceptance_signature_url TEXT,
    ADD COLUMN IF NOT EXISTS closing_signature_url TEXT,
    ADD COLUMN IF NOT EXISTS verified_return_amount NUMERIC(14,2),
    ADD COLUMN IF NOT EXISTS variance_amount NUMERIC(14,2),
    ADD COLUMN IF NOT EXISTS variance_reason TEXT,
    ADD COLUMN IF NOT EXISTS arqueo_voucher_number TEXT;

ALTER TABLE public.providers
    ADD COLUMN IF NOT EXISTS credit_days INTEGER NOT NULL DEFAULT 0;

-- Backfill seguro de credit_days desde payment_condition si credit_days = 0
UPDATE public.providers
SET credit_days = COALESCE(
    NULLIF(substring(COALESCE(payment_condition, '') FROM '(\d+)'), '')::INTEGER,
    0
)
WHERE credit_days = 0
  AND COALESCE(payment_condition, '') ~ '\d+';

ALTER TABLE public.purchases
    ADD COLUMN IF NOT EXISTS settlement_batch_id UUID REFERENCES public.procurement_settlement_batches(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS settlement_document_id UUID REFERENCES public.procurement_settlement_documents(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS dsi_number BIGINT,
    ADD COLUMN IF NOT EXISTS eq_number BIGINT,
    ADD COLUMN IF NOT EXISTS equivalent_doc_url TEXT,
    ADD COLUMN IF NOT EXISTS vendor_signature_url TEXT,
    ADD COLUMN IF NOT EXISTS settlement_status TEXT NOT NULL DEFAULT 'pending',
    ADD COLUMN IF NOT EXISTS ap_payment_status TEXT DEFAULT 'external_wo',
    ADD COLUMN IF NOT EXISTS ap_paid_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS ap_payment_reference TEXT;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'purchases_settlement_status_check'
    ) THEN
        ALTER TABLE public.purchases
            ADD CONSTRAINT purchases_settlement_status_check
            CHECK (settlement_status IN ('pending', 'settled_wo', 'voided', 'not_applicable'));
    END IF;
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'purchases_ap_payment_status_check'
    ) THEN
        ALTER TABLE public.purchases
            ADD CONSTRAINT purchases_ap_payment_status_check
            CHECK (ap_payment_status IN ('external_wo', 'unpaid', 'paid'));
    END IF;
END $$;

-- 3. Drop dinámico de CHECK sobre cash_movements.type para admitir ('expense', 'income')
DO $$
DECLARE
    v_conname TEXT;
BEGIN
    FOR v_conname IN
        SELECT c.conname
        FROM pg_constraint c
        JOIN pg_class t ON c.conrelid = t.oid
        JOIN pg_namespace n ON t.relnamespace = n.oid
        WHERE n.nspname = 'public'
          AND t.relname = 'cash_movements'
          AND c.contype = 'c'
          AND pg_get_constraintdef(c.oid) ILIKE '%type%'
    LOOP
        EXECUTE format('ALTER TABLE public.cash_movements DROP CONSTRAINT IF EXISTS %I', v_conname);
    END LOOP;
END $$;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'cash_movements_type_check'
    ) THEN
        ALTER TABLE public.cash_movements
            ADD CONSTRAINT cash_movements_type_check
            CHECK (type IN ('expense', 'income'));
    END IF;
END $$;

ALTER TABLE public.cash_movements
    ADD COLUMN IF NOT EXISTS provider_id UUID REFERENCES public.providers(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS vehicle_id UUID REFERENCES public.fleet_vehicles(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS budget_id UUID REFERENCES public.cash_budgets(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS puc_code TEXT,
    ADD COLUMN IF NOT EXISTS payment_method TEXT NOT NULL DEFAULT 'cash',
    ADD COLUMN IF NOT EXISTS voucher_url TEXT,
    ADD COLUMN IF NOT EXISTS settlement_batch_id UUID REFERENCES public.procurement_settlement_batches(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS settlement_document_id UUID REFERENCES public.procurement_settlement_documents(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS dsi_number BIGINT,
    ADD COLUMN IF NOT EXISTS eq_number BIGINT,
    ADD COLUMN IF NOT EXISTS settlement_status TEXT NOT NULL DEFAULT 'pending',
    ADD COLUMN IF NOT EXISTS audit_status TEXT NOT NULL DEFAULT 'pending_audit',
    ADD COLUMN IF NOT EXISTS ap_payment_status TEXT,
    ADD COLUMN IF NOT EXISTS ap_paid_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS ap_payment_reference TEXT;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'cash_movements_payment_method_check'
    ) THEN
        ALTER TABLE public.cash_movements
            ADD CONSTRAINT cash_movements_payment_method_check
            CHECK (payment_method IN ('cash', 'credit'));
    END IF;
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'cash_movements_settlement_status_check'
    ) THEN
        ALTER TABLE public.cash_movements
            ADD CONSTRAINT cash_movements_settlement_status_check
            CHECK (settlement_status IN ('pending', 'settled_wo', 'voided', 'not_applicable'));
    END IF;
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'cash_movements_audit_status_check'
    ) THEN
        ALTER TABLE public.cash_movements
            ADD CONSTRAINT cash_movements_audit_status_check
            CHECK (audit_status IN ('pending_audit', 'approved', 'rejected'));
    END IF;
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'cash_movements_ap_payment_status_check'
    ) THEN
        ALTER TABLE public.cash_movements
            ADD CONSTRAINT cash_movements_ap_payment_status_check
            CHECK (ap_payment_status IN ('external_wo', 'unpaid', 'paid'));
    END IF;
END $$;

-- 4. Semillas de configuración en app_settings (idempotente)
INSERT INTO public.app_settings (key, value)
VALUES
    ('procurement_wo_next_dsi', '56200'),
    ('procurement_wo_next_eq', '225000'),
    ('procurement_next_caj_seq', '1'),
    ('procurement_next_arq_seq', '1'),
    ('procurement_wo_internal_third_party', '456282'),
    ('procurement_expense_puc_catalog', '{"transporte":{"label":"Transporte / Fletes","puc":"523550","requiresVehicle":true},"combustible":{"label":"Combustible / ACPM","puc":"523550","requiresVehicle":true},"peajes":{"label":"Peajes y Parqueaderos","puc":"523550","requiresVehicle":true},"mantenimiento":{"label":"Mantenimiento Vehículos","puc":"524540","requiresVehicle":true},"coteros":{"label":"Coteros / Cargue y Descargue","puc":"523595","requiresVehicle":false},"empaques":{"label":"Empaques y Canastillas","puc":"529525","requiresVehicle":false},"alimentacion":{"label":"Alimentación Plaza","puc":"529560","requiresVehicle":false},"viaticos":{"label":"Viáticos y Auxilios","puc":"525515","requiresVehicle":false},"servicios":{"label":"Servicios Operativos","puc":"523595","requiresVehicle":false},"otros":{"label":"Otros Gastos Operativos","puc":"529595","requiresVehicle":false}}')
ON CONFLICT (key) DO NOTHING;

-- 5. RPC Atómica 1: Emisión de Lote de Liquidación & Causación WorldOffice (FC/DSI/EQ)
CREATE OR REPLACE FUNCTION public.emit_procurement_settlement_batch(
    p_scope TEXT,
    p_date_from DATE,
    p_date_to DATE,
    p_item_ids UUID[],
    p_start_dsi BIGINT DEFAULT NULL,
    p_start_eq BIGINT DEFAULT NULL,
    p_user_id UUID DEFAULT auth.uid(),
    p_line_totals JSONB DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_role TEXT;
    v_next_dsi BIGINT;
    v_next_eq BIGINT;
    v_dsi_start BIGINT;
    v_eq_start BIGINT;
    v_dsi_curr BIGINT;
    v_eq_curr BIGINT;
    v_batch_id UUID;
    v_docs_count INTEGER := 0;
    v_items_count INTEGER := 0;
    v_total_cash NUMERIC(14,2) := 0;
    v_total_credit NUMERIC(14,2) := 0;
    v_doc_id UUID;
    v_grp RECORD;
    v_updated_rows INTEGER := 0;
BEGIN
    IF p_scope NOT IN ('products', 'services') THEN
        RAISE EXCEPTION 'Alcance inválido (%). Debe ser products o services.', p_scope;
    END IF;

    IF p_item_ids IS NULL OR array_length(p_item_ids, 1) IS NULL THEN
        RAISE EXCEPTION 'Debe seleccionar al menos un ítem pendiente para causar.';
    END IF;

    IF auth.uid() IS NOT NULL THEN
        v_role := public.get_my_profile_role(auth.uid());
        IF COALESCE(v_role, '') <> ALL (ARRAY[
            'admin', 'sys_admin', 'web_admin', 'TESORERO', 'LIDER DE CARTERA'
        ]) THEN
            RAISE EXCEPTION 'Permiso denegado: rol % no autorizado para emitir lotes contables.', COALESCE(v_role, 'unknown');
        END IF;
    END IF;

    -- Bloqueo transaccional exclusivo para evitar colisión de consecutivos DSI/EQ
    PERFORM pg_advisory_xact_lock(64301);

    SELECT COALESCE(NULLIF(value, '')::BIGINT, 56200)
    INTO v_next_dsi
    FROM public.app_settings
    WHERE key = 'procurement_wo_next_dsi';

    SELECT COALESCE(NULLIF(value, '')::BIGINT, 225000)
    INTO v_next_eq
    FROM public.app_settings
    WHERE key = 'procurement_wo_next_eq';

    v_dsi_curr := COALESCE(p_start_dsi, v_next_dsi, 56200);
    v_eq_curr := COALESCE(p_start_eq, v_next_eq, 225000);
    v_dsi_start := v_dsi_curr;
    v_eq_start := v_eq_curr;

    INSERT INTO public.procurement_settlement_batches (
        scope, date_from, date_to, dsi_start, dsi_end, eq_start, eq_end,
        documents_count, items_count, total_cash, total_credit, created_by
    ) VALUES (
        p_scope, p_date_from, p_date_to, v_dsi_start, v_dsi_start, v_eq_start, v_eq_start,
        0, 0, 0, 0, COALESCE(auth.uid(), p_user_id)
    ) RETURNING id INTO v_batch_id;

    IF p_scope = 'products' THEN
        FOR v_grp IN
            SELECT
                COALESCE(pt.delivery_date, (p.created_at AT TIME ZONE 'America/Bogota')::DATE) AS grp_date,
                p.provider_id AS grp_provider_id,
                LOWER(COALESCE(p.payment_method, 'cash')) AS grp_payment_method,
                SUM(COALESCE((p_line_totals ->> p.id::TEXT)::NUMERIC, p.total_cost, 0)) AS grp_total,
                MAX(COALESCE(p.vendor_signature_url, p.vendor_signature_data)) AS grp_sig,
                ARRAY_AGG(p.id) AS grp_ids
            FROM public.purchases p
            LEFT JOIN public.procurement_tasks pt ON pt.id = p.task_id
            WHERE p.id = ANY(p_item_ids)
              AND p.voided_at IS NULL
              AND COALESCE(p.settlement_status, 'pending') = 'pending'
            GROUP BY 1, 2, 3
            ORDER BY 1 ASC, 2 ASC, 3 ASC
        LOOP
            INSERT INTO public.procurement_settlement_documents (
                batch_id, doc_scope, doc_type, prefix, dsi_number,
                ext_prefix, eq_number, provider_id, delivery_date,
                payment_method, total_amount, vendor_signature_url
            ) VALUES (
                v_batch_id, 'products', 'FC', 'DSI', v_dsi_curr,
                'EQ', v_eq_curr, v_grp.grp_provider_id, v_grp.grp_date,
                CASE WHEN v_grp.grp_payment_method = 'credit' THEN 'credit' ELSE 'cash' END,
                COALESCE(v_grp.grp_total, 0), v_grp.grp_sig
            ) RETURNING id INTO v_doc_id;

            UPDATE public.purchases
            SET settlement_batch_id = v_batch_id,
                settlement_document_id = v_doc_id,
                dsi_number = v_dsi_curr,
                eq_number = v_eq_curr,
                settlement_status = 'settled_wo'
            WHERE id = ANY(v_grp.grp_ids)
              AND voided_at IS NULL
              AND COALESCE(settlement_status, 'pending') = 'pending';

            GET DIAGNOSTICS v_updated_rows = ROW_COUNT;
            v_items_count := v_items_count + v_updated_rows;
            v_docs_count := v_docs_count + 1;

            IF v_grp.grp_payment_method = 'credit' THEN
                v_total_credit := v_total_credit + COALESCE(v_grp.grp_total, 0);
            ELSE
                v_total_cash := v_total_cash + COALESCE(v_grp.grp_total, 0);
            END IF;

            v_dsi_curr := v_dsi_curr + 1;
            v_eq_curr := v_eq_curr + 1;
        END LOOP;
    ELSE
        FOR v_grp IN
            SELECT
                (cm.created_at AT TIME ZONE 'America/Bogota')::DATE AS grp_date,
                cm.provider_id AS grp_provider_id,
                LOWER(COALESCE(cm.payment_method, 'cash')) AS grp_payment_method,
                SUM(COALESCE(cm.amount, 0)) AS grp_total,
                ARRAY_AGG(cm.id) AS grp_ids
            FROM public.cash_movements cm
            WHERE cm.id = ANY(p_item_ids)
              AND cm.type = 'expense'
              AND COALESCE(cm.audit_status, 'pending_audit') <> 'rejected'
              AND COALESCE(cm.settlement_status, 'pending') = 'pending'
            GROUP BY 1, 2, 3
            ORDER BY 1 ASC, 2 ASC, 3 ASC
        LOOP
            INSERT INTO public.procurement_settlement_documents (
                batch_id, doc_scope, doc_type, prefix, dsi_number,
                ext_prefix, eq_number, provider_id, delivery_date,
                payment_method, total_amount
            ) VALUES (
                v_batch_id, 'services', 'FC', 'DSI', v_dsi_curr,
                'EQ', v_eq_curr, v_grp.grp_provider_id, v_grp.grp_date,
                CASE WHEN v_grp.grp_payment_method = 'credit' THEN 'credit' ELSE 'cash' END,
                COALESCE(v_grp.grp_total, 0)
            ) RETURNING id INTO v_doc_id;

            UPDATE public.cash_movements
            SET settlement_batch_id = v_batch_id,
                settlement_document_id = v_doc_id,
                dsi_number = v_dsi_curr,
                eq_number = v_eq_curr,
                settlement_status = 'settled_wo'
            WHERE id = ANY(v_grp.grp_ids)
              AND type = 'expense'
              AND COALESCE(settlement_status, 'pending') = 'pending';

            GET DIAGNOSTICS v_updated_rows = ROW_COUNT;
            v_items_count := v_items_count + v_updated_rows;
            v_docs_count := v_docs_count + 1;

            IF v_grp.grp_payment_method = 'credit' THEN
                v_total_credit := v_total_credit + COALESCE(v_grp.grp_total, 0);
            ELSE
                v_total_cash := v_total_cash + COALESCE(v_grp.grp_total, 0);
            END IF;

            v_dsi_curr := v_dsi_curr + 1;
            v_eq_curr := v_eq_curr + 1;
        END LOOP;
    END IF;

    IF v_docs_count = 0 THEN
        RAISE EXCEPTION 'Ninguno de los ítems seleccionados está en estado pending elegible para causar.';
    END IF;

    UPDATE public.procurement_settlement_batches
    SET dsi_end = v_dsi_curr - 1,
        eq_end = v_eq_curr - 1,
        documents_count = v_docs_count,
        items_count = v_items_count,
        total_cash = v_total_cash,
        total_credit = v_total_credit
    WHERE id = v_batch_id;

    INSERT INTO public.app_settings (key, value)
    VALUES ('procurement_wo_next_dsi', v_dsi_curr::TEXT)
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value;

    INSERT INTO public.app_settings (key, value)
    VALUES ('procurement_wo_next_eq', v_eq_curr::TEXT)
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value;

    RETURN jsonb_build_object(
        'batch_id', v_batch_id,
        'dsi_start', v_dsi_start,
        'dsi_end', v_dsi_curr - 1,
        'eq_start', v_eq_start,
        'eq_end', v_eq_curr - 1,
        'documents_count', v_docs_count,
        'items_count', v_items_count,
        'total_cash', v_total_cash,
        'total_credit', v_total_credit
    );
END;
$$;

REVOKE ALL ON FUNCTION public.emit_procurement_settlement_batch(TEXT, DATE, DATE, UUID[], BIGINT, BIGINT, UUID, JSONB) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.emit_procurement_settlement_batch(TEXT, DATE, DATE, UUID[], BIGINT, BIGINT, UUID, JSONB) TO authenticated;

-- 6. RPC Atómica 2: Aceptación de Caja Menor por Comprador (Acta CAJ-XXXXX)
CREATE OR REPLACE FUNCTION public.assign_cash_budget_voucher(
    p_budget_id UUID,
    p_acceptance_signature_url TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_role TEXT;
    v_budget RECORD;
    v_seq BIGINT;
    v_voucher TEXT;
BEGIN
    SELECT * INTO v_budget
    FROM public.cash_budgets
    WHERE id = p_budget_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Presupuesto de caja no encontrado.';
    END IF;

    IF auth.uid() IS NOT NULL THEN
        v_role := public.get_my_profile_role(auth.uid());
        IF v_budget.buyer_id IS DISTINCT FROM auth.uid()
           AND COALESCE(v_role, '') <> ALL (ARRAY['admin', 'sys_admin', 'web_admin', 'operations', 'COORDINADOR DE OPERACIONES', 'TESORERO', 'LIDER DE CARTERA']) THEN
            RAISE EXCEPTION 'Permiso denegado para aceptar esta entrega de efectivo.';
        END IF;
    END IF;

    IF v_budget.status NOT IN ('pending_acceptance', 'accepted', 'authorized') THEN
        RAISE EXCEPTION 'El presupuesto en estado % no admite aceptación CAJ.', v_budget.status;
    END IF;

    IF NULLIF(TRIM(COALESCE(p_acceptance_signature_url, '')), '') IS NULL THEN
        RAISE EXCEPTION 'Se requiere la firma digital de aceptación del comprador.';
    END IF;

    PERFORM pg_advisory_xact_lock(64302);

    v_voucher := v_budget.voucher_number;
    IF NULLIF(TRIM(COALESCE(v_voucher, '')), '') IS NULL THEN
        SELECT COALESCE(NULLIF(value, '')::BIGINT, 1)
        INTO v_seq
        FROM public.app_settings
        WHERE key = 'procurement_next_caj_seq';

        v_seq := COALESCE(v_seq, 1);
        v_voucher := 'CAJ-' || lpad(v_seq::TEXT, 5, '0');

        INSERT INTO public.app_settings (key, value)
        VALUES ('procurement_next_caj_seq', (v_seq + 1)::TEXT)
        ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value;
    END IF;

    UPDATE public.cash_budgets
    SET voucher_number = v_voucher,
        acceptance_signature_url = p_acceptance_signature_url,
        status = 'accepted',
        accepted_at = COALESCE(accepted_at, now()),
        accepted_by = COALESCE(accepted_by, auth.uid())
    WHERE id = p_budget_id;

    RETURN jsonb_build_object(
        'budget_id', p_budget_id,
        'voucher_number', v_voucher,
        'status', 'accepted'
    );
END;
$$;

REVOKE ALL ON FUNCTION public.assign_cash_budget_voucher(UUID, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.assign_cash_budget_voucher(UUID, TEXT) TO authenticated;

-- 7. RPC Atómica 3: Cierre Físico & Arqueo de Caja Menor (Acta ARQ-XXXXX)
CREATE OR REPLACE FUNCTION public.close_cash_budgets_arqueo(
    p_buyer_id UUID,
    p_target_date DATE,
    p_verified_return_amount NUMERIC,
    p_variance_amount NUMERIC,
    p_variance_reason TEXT,
    p_closing_signature_url TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_role TEXT;
    v_seq BIGINT;
    v_arq TEXT;
    v_ids UUID[];
    v_primary_id UUID;
BEGIN
    IF auth.uid() IS NOT NULL THEN
        v_role := public.get_my_profile_role(auth.uid());
        IF COALESCE(v_role, '') <> ALL (ARRAY[
            'admin', 'sys_admin', 'web_admin', 'operations',
            'COORDINADOR DE OPERACIONES', 'TESORERO', 'LIDER DE CARTERA'
        ]) THEN
            RAISE EXCEPTION 'Operación denegada: el rol % no puede verificar y cerrar arqueos de caja.', COALESCE(v_role, 'unknown');
        END IF;
    END IF;

    IF ABS(COALESCE(p_variance_amount, 0)) > 0.009
       AND NULLIF(TRIM(COALESCE(p_variance_reason, '')), '') IS NULL THEN
        RAISE EXCEPTION 'Debe ingresar una justificación obligatoria cuando existe diferencia de arqueo.';
    END IF;

    PERFORM pg_advisory_xact_lock(64303);

    SELECT ARRAY_AGG(id ORDER BY created_at ASC)
    INTO v_ids
    FROM public.cash_budgets
    WHERE buyer_id = p_buyer_id
      AND target_date = p_target_date
      AND status <> 'closed_verified';

    IF v_ids IS NULL OR array_length(v_ids, 1) IS NULL THEN
        RAISE EXCEPTION 'No hay cajas abiertas pendientes de arqueo para este comprador en la fecha indicada.';
    END IF;

    v_primary_id := v_ids[1];

    SELECT COALESCE(NULLIF(value, '')::BIGINT, 1)
    INTO v_seq
    FROM public.app_settings
    WHERE key = 'procurement_next_arq_seq';

    v_seq := COALESCE(v_seq, 1);
    v_arq := 'ARQ-' || lpad(v_seq::TEXT, 5, '0');

    INSERT INTO public.app_settings (key, value)
    VALUES ('procurement_next_arq_seq', (v_seq + 1)::TEXT)
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value;

    -- El monto físico verificado y la variación se registran una sola vez en el registro principal
    -- (evitando multiplicación N× en sumatorias), mientras todas las entregas comparten ARQ-XXXXX.
    UPDATE public.cash_budgets
    SET status = 'closed_verified',
        arqueo_voucher_number = v_arq,
        closing_signature_url = COALESCE(NULLIF(TRIM(COALESCE(p_closing_signature_url, '')), ''), closing_signature_url),
        verified_return_amount = CASE WHEN id = v_primary_id THEN COALESCE(p_verified_return_amount, 0) ELSE 0 END,
        variance_amount = CASE WHEN id = v_primary_id THEN COALESCE(p_variance_amount, 0) ELSE 0 END,
        variance_reason = CASE WHEN id = v_primary_id THEN NULLIF(TRIM(COALESCE(p_variance_reason, '')), '') ELSE NULL END,
        closed_verified_at = now(),
        closed_verified_by = auth.uid()
    WHERE id = ANY(v_ids);

    RETURN jsonb_build_object(
        'arqueo_voucher_number', v_arq,
        'closed_count', array_length(v_ids, 1),
        'budget_ids', v_ids
    );
END;
$$;

REVOKE ALL ON FUNCTION public.close_cash_budgets_arqueo(UUID, DATE, NUMERIC, NUMERIC, TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.close_cash_budgets_arqueo(UUID, DATE, NUMERIC, NUMERIC, TEXT, TEXT) TO authenticated;

-- 8. Blindaje estricto de guard_cash_budget_buyer_update()
CREATE OR REPLACE FUNCTION public.guard_cash_budget_buyer_update()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    caller_role TEXT;
BEGIN
    IF auth.uid() IS NULL THEN
        RETURN NEW;
    END IF;

    caller_role := public.get_my_profile_role(auth.uid());

    IF caller_role = ANY (ARRAY[
        'admin',
        'sys_admin',
        'web_admin',
        'operations',
        'COORDINADOR DE OPERACIONES',
        'TESORERO',
        'LIDER DE CARTERA'
    ]) THEN
        RETURN NEW;
    END IF;

    -- Prohibido para COMPRADOR / LIDER DE INVENTARIO tocar montos, arrastre o campos de verificación/arqueo
    IF NEW.amount IS DISTINCT FROM OLD.amount
       OR NEW.rollover_in_amount IS DISTINCT FROM OLD.rollover_in_amount
       OR NEW.rollover_streak_days IS DISTINCT FROM OLD.rollover_streak_days
       OR NEW.buyer_id IS DISTINCT FROM OLD.buyer_id
       OR NEW.target_date IS DISTINCT FROM OLD.target_date
       OR NEW.verified_return_amount IS DISTINCT FROM OLD.verified_return_amount
       OR NEW.variance_amount IS DISTINCT FROM OLD.variance_amount
       OR NEW.variance_reason IS DISTINCT FROM OLD.variance_reason
       OR NEW.arqueo_voucher_number IS DISTINCT FROM OLD.arqueo_voucher_number
       OR NEW.closing_signature_url IS DISTINCT FROM OLD.closing_signature_url
       OR NEW.closed_verified_at IS DISTINCT FROM OLD.closed_verified_at
       OR NEW.closed_verified_by IS DISTINCT FROM OLD.closed_verified_by
       OR NEW.status = 'closed_verified' THEN
        RAISE EXCEPTION 'Operación denegada: el rol % no tiene autoridad para modificar verificación, arqueo ni cerrar caja.', COALESCE(caller_role, 'unknown');
    END IF;

    IF OLD.status = 'pending_acceptance' AND NEW.status IN ('accepted', 'disputed') THEN
        RETURN NEW;
    END IF;

    IF OLD.status IN ('accepted', 'authorized') AND NEW.status = 'pending_close' THEN
        IF NEW.acceptance_signature_url IS DISTINCT FROM OLD.acceptance_signature_url
           OR NEW.accepted_at IS DISTINCT FROM OLD.accepted_at
           OR NEW.accepted_by IS DISTINCT FROM OLD.accepted_by THEN
            RAISE EXCEPTION 'Operación denegada: no puede alterar la firma de aceptación durante el envío a cierre.';
        END IF;
        RETURN NEW;
    END IF;

    RAISE EXCEPTION 'Transición de estado de caja no permitida (% -> %) para el rol %.', OLD.status, NEW.status, COALESCE(caller_role, 'unknown');
END;
$$;

-- 9. Políticas RLS para /ops/gastos, fleet_vehicles y tablas de liquidación
ALTER TABLE public.procurement_settlement_batches ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.procurement_settlement_documents ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Allow staff read procurement_settlement_batches" ON public.procurement_settlement_batches;
CREATE POLICY "Allow staff read procurement_settlement_batches"
ON public.procurement_settlement_batches FOR SELECT
TO authenticated
USING (
    public.get_my_profile_role(auth.uid()) = ANY (ARRAY[
        'admin', 'sys_admin', 'web_admin', 'operations',
        'COORDINADOR DE OPERACIONES', 'TESORERO', 'LIDER DE CARTERA', 'COMPRADOR'
    ])
);

DROP POLICY IF EXISTS "Allow treasury write procurement_settlement_batches" ON public.procurement_settlement_batches;
CREATE POLICY "Allow treasury write procurement_settlement_batches"
ON public.procurement_settlement_batches FOR INSERT
TO authenticated
WITH CHECK (
    public.get_my_profile_role(auth.uid()) = ANY (ARRAY[
        'admin', 'sys_admin', 'web_admin', 'TESORERO', 'LIDER DE CARTERA'
    ])
);

DROP POLICY IF EXISTS "Allow staff read procurement_settlement_documents" ON public.procurement_settlement_documents;
CREATE POLICY "Allow staff read procurement_settlement_documents"
ON public.procurement_settlement_documents FOR SELECT
TO authenticated
USING (
    public.get_my_profile_role(auth.uid()) = ANY (ARRAY[
        'admin', 'sys_admin', 'web_admin', 'operations',
        'COORDINADOR DE OPERACIONES', 'TESORERO', 'LIDER DE CARTERA', 'COMPRADOR'
    ])
);

DROP POLICY IF EXISTS "Allow treasury write procurement_settlement_documents" ON public.procurement_settlement_documents;
CREATE POLICY "Allow treasury write procurement_settlement_documents"
ON public.procurement_settlement_documents FOR INSERT
TO authenticated
WITH CHECK (
    public.get_my_profile_role(auth.uid()) = ANY (ARRAY[
        'admin', 'sys_admin', 'web_admin', 'TESORERO', 'LIDER DE CARTERA'
    ])
);

-- RLS separada en cash_movements: COMPRADOR solo SELECT/INSERT; UPDATE/DELETE solo Tesorería/Admin y nunca si ya fue causado
DROP POLICY IF EXISTS "Allow staff to manage cash_movements" ON public.cash_movements;
DROP POLICY IF EXISTS "Allow ops buyers select and insert cash_movements" ON public.cash_movements;
DROP POLICY IF EXISTS "Allow treasury update and delete unsettled cash_movements" ON public.cash_movements;

CREATE POLICY "Allow ops buyers select and insert cash_movements"
ON public.cash_movements FOR SELECT
TO authenticated
USING (
    public.get_my_profile_role(auth.uid()) = ANY (ARRAY[
        'admin'::text,
        'sys_admin'::text,
        'web_admin'::text,
        'operations'::text,
        'COORDINADOR DE OPERACIONES'::text,
        'TESORERO'::text,
        'COMPRADOR'::text,
        'LIDER DE CARTERA'::text
    ])
);

DROP POLICY IF EXISTS "Allow ops buyers insert cash_movements" ON public.cash_movements;
CREATE POLICY "Allow ops buyers insert cash_movements"
ON public.cash_movements FOR INSERT
TO authenticated
WITH CHECK (
    public.get_my_profile_role(auth.uid()) = ANY (ARRAY[
        'admin'::text,
        'sys_admin'::text,
        'web_admin'::text,
        'operations'::text,
        'COORDINADOR DE OPERACIONES'::text,
        'TESORERO'::text,
        'COMPRADOR'::text,
        'LIDER DE CARTERA'::text
    ])
);

CREATE POLICY "Allow treasury update and delete unsettled cash_movements"
ON public.cash_movements FOR UPDATE
TO authenticated
USING (
    COALESCE(settlement_status, 'pending') <> 'settled_wo'
    AND public.get_my_profile_role(auth.uid()) = ANY (ARRAY[
        'admin'::text,
        'sys_admin'::text,
        'web_admin'::text,
        'operations'::text,
        'COORDINADOR DE OPERACIONES'::text,
        'TESORERO'::text,
        'LIDER DE CARTERA'::text
    ])
)
WITH CHECK (
    COALESCE(settlement_status, 'pending') <> 'settled_wo'
    AND public.get_my_profile_role(auth.uid()) = ANY (ARRAY[
        'admin'::text,
        'sys_admin'::text,
        'web_admin'::text,
        'operations'::text,
        'COORDINADOR DE OPERACIONES'::text,
        'TESORERO'::text,
        'LIDER DE CARTERA'::text
    ])
);

DROP POLICY IF EXISTS "Allow treasury delete unsettled cash_movements" ON public.cash_movements;
CREATE POLICY "Allow treasury delete unsettled cash_movements"
ON public.cash_movements FOR DELETE
TO authenticated
USING (
    COALESCE(settlement_status, 'pending') <> 'settled_wo'
    AND public.get_my_profile_role(auth.uid()) = ANY (ARRAY[
        'admin'::text,
        'sys_admin'::text,
        'web_admin'::text,
        'operations'::text,
        'COORDINADOR DE OPERACIONES'::text,
        'TESORERO'::text,
        'LIDER DE CARTERA'::text
    ])
);

-- Permitir lectura de fleet_vehicles a COMPRADOR y TESORERO para selector de /ops/gastos
DROP POLICY IF EXISTS "Allow ops buyers read fleet_vehicles" ON public.fleet_vehicles;
CREATE POLICY "Allow ops buyers read fleet_vehicles"
ON public.fleet_vehicles FOR SELECT
TO authenticated
USING (
    public.get_my_profile_role(auth.uid()) = ANY (ARRAY[
        'admin'::text,
        'sys_admin'::text,
        'web_admin'::text,
        'operations'::text,
        'COORDINADOR DE OPERACIONES'::text,
        'TESORERO'::text,
        'COMPRADOR'::text,
        'LIDER DE CARTERA'::text
    ])
);
