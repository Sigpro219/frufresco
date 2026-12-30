-- ============================================================================
-- Escenario 704 — Ola 1: Blindaje de Seguridad P0 en Cartera & Facturación (D13)
-- Cierra RED-CAR-01 (client_credit_dossiers), RED-CAR-02 (RPCs SECURITY DEFINER),
-- RED-CAR-03 (billing_returns auto-aprobación cliente) y prepara helpers RLS.
-- Migración 14 dígitos, Expand-Only, 100% idempotente.
-- ============================================================================

-- 1. Helper de transición RBAC Billing (evalúa admin/permisos canónicos + alias legados)
CREATE OR REPLACE FUNCTION public.has_billing_permission(
    user_id UUID,
    perm_key TEXT
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    u_active BOOLEAN;
    u_perms TEXT[];
    clean_req TEXT := pg_catalog.btrim(COALESCE(perm_key, ''));
    legacy_keys TEXT[] := '{}';
    p TEXT;
    clean_p TEXT;
    exp_match TEXT[];
    exp_ts TIMESTAMPTZ;
    has_legacy_allow BOOLEAN := FALSE;
BEGIN
    IF user_id IS NULL OR clean_req = '' THEN
        RETURN FALSE;
    END IF;

    SELECT
        COALESCE(is_active, TRUE),
        COALESCE(custom_permissions, '{}'::text[])
    INTO u_active, u_perms
    FROM public.profiles
    WHERE id = user_id;

    IF NOT FOUND OR u_active IS NOT TRUE THEN
        RETURN FALSE;
    END IF;

    IF public.is_super_admin(user_id) THEN
        RETURN TRUE;
    END IF;

    IF clean_req = 'admin.commercial.billing.invoicing' THEN
        legacy_keys := ARRAY['billing_invoicing_access', 'billing'];
    ELSIF clean_req = 'admin.commercial.billing.portfolio' THEN
        legacy_keys := ARRAY['billing_portfolio_access', 'billing'];
    ELSIF clean_req = 'admin.commercial.billing.config' THEN
        legacy_keys := ARRAY['billing_config_access', 'billing'];
    END IF;

    -- Evaluar denegaciones explícitas ('-') vigentes sobre clave canónica, padres o alias legados
    FOREACH p IN ARRAY u_perms LOOP
        IF p IS NULL OR pg_catalog.left(pg_catalog.btrim(p), 1) <> '-' THEN
            CONTINUE;
        END IF;
        p := pg_catalog.btrim(p);
        exp_match := pg_catalog.regexp_match(p, '(?:#until:|#exp:|@until:|#expires:)([0-9T:\-\.Z\+]+)', 'i');
        IF exp_match IS NOT NULL AND exp_match[1] IS NOT NULL THEN
            BEGIN
                exp_ts := exp_match[1]::timestamptz;
                IF pg_catalog.now() > exp_ts THEN
                    CONTINUE;
                END IF;
            EXCEPTION WHEN OTHERS THEN
                NULL;
            END;
        END IF;
        clean_p := pg_catalog.btrim(
            pg_catalog.regexp_replace(pg_catalog.substr(p, 2), '(?:#until:|#exp:|@until:|#expires:).*$', '', 'i')
        );
        IF clean_p = clean_req
           OR clean_p = ANY(legacy_keys)
           OR clean_p IN ('admin.commercial.billing', 'admin.commercial', 'admin', '*') THEN
            RETURN FALSE;
        END IF;
    END LOOP;

    IF public.has_hierarchical_permission(user_id, clean_req) THEN
        RETURN TRUE;
    END IF;

    -- Puente transitorio anti-lockout para perfiles con claves legadas
    IF pg_catalog.array_length(legacy_keys, 1) IS NOT NULL THEN
        FOREACH p IN ARRAY u_perms LOOP
            IF p IS NULL OR pg_catalog.left(pg_catalog.btrim(p), 1) = '-' THEN
                CONTINUE;
            END IF;
            p := pg_catalog.btrim(p);
            exp_match := pg_catalog.regexp_match(p, '(?:#until:|#exp:|@until:|#expires:)([0-9T:\-\.Z\+]+)', 'i');
            IF exp_match IS NOT NULL AND exp_match[1] IS NOT NULL THEN
                BEGIN
                    exp_ts := exp_match[1]::timestamptz;
                    IF pg_catalog.now() > exp_ts THEN
                        CONTINUE;
                    END IF;
                EXCEPTION WHEN OTHERS THEN
                    NULL;
                END;
            END IF;
            clean_p := pg_catalog.btrim(
                pg_catalog.regexp_replace(p, '(?:#until:|#exp:|@until:|#expires:).*$', '', 'i')
            );
            IF clean_p = ANY(legacy_keys) THEN
                has_legacy_allow := TRUE;
                EXIT;
            END IF;
        END LOOP;
    END IF;

    RETURN has_legacy_allow;
END;
$$;

REVOKE ALL ON FUNCTION public.has_billing_permission(UUID, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.has_billing_permission(UUID, TEXT) TO authenticated, service_role;

-- 2. Helper multi-sede Matriz + Sucursales Hermanas (sin recursión RLS)
CREATE OR REPLACE FUNCTION public.is_billing_profile_in_my_group(target_profile_id UUID)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_uid UUID := auth.uid();
    v_my_parent UUID;
BEGIN
    IF target_profile_id IS NULL OR v_uid IS NULL THEN
        RETURN FALSE;
    END IF;

    IF target_profile_id = v_uid THEN
        RETURN TRUE;
    END IF;

    v_my_parent := public.get_my_parent_id(v_uid);

    RETURN EXISTS (
        SELECT 1
        FROM public.profiles pr
        WHERE pr.id = target_profile_id
          AND pr.parent_id IS NOT NULL
          AND (
              pr.parent_id = v_uid
              OR (v_my_parent IS NOT NULL AND pr.parent_id = v_my_parent)
          )
    );
END;
$$;

REVOKE ALL ON FUNCTION public.is_billing_profile_in_my_group(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_billing_profile_in_my_group(UUID) TO authenticated, service_role;

-- 3. RED-CAR-01: Blindaje RLS de public.client_credit_dossiers (revoca anon y restringe authenticated)
ALTER TABLE public.client_credit_dossiers ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.client_credit_dossiers FROM anon;

DO $$
DECLARE
    pol RECORD;
BEGIN
    FOR pol IN
        SELECT policyname
        FROM pg_policies
        WHERE schemaname = 'public' AND tablename = 'client_credit_dossiers'
    LOOP
        EXECUTE format('DROP POLICY IF EXISTS %I ON public.client_credit_dossiers', pol.policyname);
    END LOOP;
END $$;

CREATE POLICY "Credit dossiers select portfolio config or owner"
ON public.client_credit_dossiers FOR SELECT
TO authenticated
USING (
    public.has_billing_permission(auth.uid(), 'admin.commercial.billing.portfolio')
    OR public.has_billing_permission(auth.uid(), 'admin.commercial.billing.config')
    OR profile_id = auth.uid()
);

CREATE POLICY "Credit dossiers write portfolio or config"
ON public.client_credit_dossiers FOR ALL
TO authenticated
USING (
    public.has_billing_permission(auth.uid(), 'admin.commercial.billing.portfolio')
    OR public.has_billing_permission(auth.uid(), 'admin.commercial.billing.config')
)
WITH CHECK (
    public.has_billing_permission(auth.uid(), 'admin.commercial.billing.portfolio')
    OR public.has_billing_permission(auth.uid(), 'admin.commercial.billing.config')
);

-- 4. RED-CAR-02: Blindaje SECURITY DEFINER + compuerta RBAC en RPCs de Facturación
CREATE OR REPLACE FUNCTION public.emit_billing_invoices_batch(
    p_cut_id uuid,
    p_is_credit_note boolean,
    p_prefix text,
    p_items jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_setting_key text;
    v_prefix_key text;
    v_prefix text;
    v_floor bigint;
    v_max_raw bigint;
    v_start_num bigint;
    v_next_num bigint;
    v_item record;
    v_raw_num bigint;
    v_inv_num text;
    v_ins record;
    v_created jsonb := '[]'::jsonb;
    v_count integer;
BEGIN
    IF COALESCE(auth.role(), '') <> 'service_role'
       AND NOT public.has_billing_permission(auth.uid(), 'admin.commercial.billing.invoicing') THEN
        RAISE EXCEPTION 'Acceso denegado: requiere permiso admin.commercial.billing.invoicing';
    END IF;

    IF p_cut_id IS NULL THEN
        RAISE EXCEPTION 'p_cut_id es obligatorio';
    END IF;

    IF p_items IS NULL OR pg_catalog.jsonb_typeof(p_items) <> 'array' OR pg_catalog.jsonb_array_length(p_items) = 0 THEN
        RAISE EXCEPTION 'p_items debe ser un arreglo JSON no vacío';
    END IF;

    v_setting_key := CASE WHEN COALESCE(p_is_credit_note, false) THEN 'billing_nc_next_number' ELSE 'billing_invoice_next_number' END;
    v_prefix_key := CASE WHEN COALESCE(p_is_credit_note, false) THEN 'billing_nc_prefix' ELSE 'billing_invoice_prefix' END;

    -- Lock exclusivo por secuencia (FV o NC) durante toda la transacción
    PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('billing_seq_' || v_setting_key));

    SELECT COALESCE(
        NULLIF(pg_catalog.upper(pg_catalog.btrim(p_prefix)), ''),
        (SELECT NULLIF(pg_catalog.upper(pg_catalog.btrim(value)), '') FROM public.app_settings WHERE key = v_prefix_key),
        CASE WHEN COALESCE(p_is_credit_note, false) THEN 'DMC' ELSE 'FV' END
    ) INTO v_prefix;

    SELECT COALESCE(
        (SELECT NULLIF(pg_catalog.btrim(value), '')::bigint FROM public.app_settings WHERE key = v_setting_key),
        1
    ) INTO v_floor;

    SELECT COALESCE(pg_catalog.max(invoice_number_raw), 0)
    INTO v_max_raw
    FROM public.billing_invoices
    WHERE invoice_prefix = v_prefix
      AND invoice_number_raw IS NOT NULL;

    v_start_num := GREATEST(v_max_raw + 1, v_floor);
    v_count := pg_catalog.jsonb_array_length(p_items);

    FOR v_item IN
        SELECT
            elem,
            ord
        FROM pg_catalog.jsonb_array_elements(p_items) WITH ORDINALITY AS t(elem, ord)
    LOOP
        v_raw_num := v_start_num + (v_item.ord - 1);
        v_inv_num := v_prefix || '-' || v_raw_num::text;

        INSERT INTO public.billing_invoices (
            order_id,
            cut_id,
            invoice_number,
            invoice_prefix,
            invoice_number_raw,
            is_credit_note,
            parent_invoice_id,
            total_base,
            total_tax,
            total_final,
            status,
            payment_status,
            due_date
        ) VALUES (
            (v_item.elem->>'order_id')::uuid,
            p_cut_id,
            v_inv_num,
            v_prefix,
            v_raw_num,
            COALESCE(p_is_credit_note, false),
            NULLIF(v_item.elem->>'parent_invoice_id', '')::uuid,
            COALESCE((v_item.elem->>'total_base')::numeric, 0),
            COALESCE((v_item.elem->>'total_tax')::numeric, 0),
            COALESCE((v_item.elem->>'total_final')::numeric, 0),
            'pending',
            COALESCE(NULLIF(v_item.elem->>'payment_status', ''), 'pending'),
            COALESCE(NULLIF(v_item.elem->>'due_date', '')::date, (pg_catalog.now() AT TIME ZONE 'America/Bogota')::date)
        )
        RETURNING id, order_id, invoice_number, invoice_prefix, invoice_number_raw
        INTO v_ins;

        v_created := v_created || pg_catalog.jsonb_build_object(
            'id', v_ins.id,
            'order_id', v_ins.order_id,
            'invoice_number', v_ins.invoice_number,
            'invoice_prefix', v_ins.invoice_prefix,
            'invoice_number_raw', v_ins.invoice_number_raw
        );
    END LOOP;

    v_next_num := v_start_num + v_count;

    INSERT INTO public.app_settings (key, value, updated_at)
    VALUES (v_setting_key, v_next_num::text, pg_catalog.now())
    ON CONFLICT (key) DO UPDATE
    SET value = EXCLUDED.value,
        updated_at = pg_catalog.now();

    RETURN pg_catalog.jsonb_build_object(
        'start_num', v_start_num,
        'next_num', v_next_num,
        'prefix', v_prefix,
        'invoices', v_created
    );
END;
$$;

CREATE OR REPLACE FUNCTION public.rewind_billing_sequence_on_cut_delete(
    p_is_credit_note boolean,
    p_min_raw bigint,
    p_max_raw bigint
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_setting_key text;
    v_current_next bigint;
BEGIN
    IF COALESCE(auth.role(), '') <> 'service_role'
       AND NOT public.has_billing_permission(auth.uid(), 'admin.commercial.billing.invoicing') THEN
        RAISE EXCEPTION 'Acceso denegado: requiere permiso admin.commercial.billing.invoicing';
    END IF;

    v_setting_key := CASE WHEN COALESCE(p_is_credit_note, false) THEN 'billing_nc_next_number' ELSE 'billing_invoice_next_number' END;
    PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('billing_seq_' || v_setting_key));

    SELECT COALESCE(NULLIF(pg_catalog.btrim(value), '')::bigint, 0)
    INTO v_current_next
    FROM public.app_settings
    WHERE key = v_setting_key;

    IF p_min_raw IS NOT NULL AND p_max_raw IS NOT NULL AND (p_max_raw + 1 = v_current_next) THEN
        INSERT INTO public.app_settings (key, value, updated_at)
        VALUES (v_setting_key, p_min_raw::text, pg_catalog.now())
        ON CONFLICT (key) DO UPDATE
        SET value = EXCLUDED.value,
            updated_at = pg_catalog.now();

        RETURN pg_catalog.jsonb_build_object('rewound', true, 'next_num', p_min_raw);
    END IF;

    RETURN pg_catalog.jsonb_build_object('rewound', false, 'next_num', v_current_next);
END;
$$;

REVOKE ALL ON FUNCTION public.emit_billing_invoices_batch(uuid, boolean, text, jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.emit_billing_invoices_batch(uuid, boolean, text, jsonb) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.rewind_billing_sequence_on_cut_delete(boolean, bigint, bigint) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.rewind_billing_sequence_on_cut_delete(boolean, bigint, bigint) TO authenticated, service_role;

-- 5. RED-CAR-03: Impedir auto-aprobación / alteración de monto por clientes en public.billing_returns
ALTER TABLE public.billing_returns
    ADD COLUMN IF NOT EXISTS reviewed_by UUID NULL,
    ADD COLUMN IF NOT EXISTS resolved_at TIMESTAMPTZ NULL;

DROP POLICY IF EXISTS "Allow clients to manage own returns" ON public.billing_returns;
DROP POLICY IF EXISTS "Clients select own billing returns" ON public.billing_returns;
DROP POLICY IF EXISTS "Clients insert pending billing returns" ON public.billing_returns;

CREATE POLICY "Clients select own billing returns"
ON public.billing_returns FOR SELECT
TO authenticated
USING (
    EXISTS (
        SELECT 1
        FROM public.orders o
        WHERE o.id = billing_returns.order_id
          AND o.profile_id IS NOT NULL
          AND public.is_billing_profile_in_my_group(o.profile_id)
    )
);

CREATE POLICY "Clients insert pending billing returns"
ON public.billing_returns FOR INSERT
TO authenticated
WITH CHECK (
    EXISTS (
        SELECT 1
        FROM public.orders o
        WHERE o.id = billing_returns.order_id
          AND o.profile_id IS NOT NULL
          AND public.is_billing_profile_in_my_group(o.profile_id)
    )
    AND status IN ('pending', 'pending_review')
    AND reviewed_by IS NULL
    AND resolved_at IS NULL
    AND credit_note_number IS NULL
    AND (calculated_amount IS NULL OR calculated_amount = 0)
);
