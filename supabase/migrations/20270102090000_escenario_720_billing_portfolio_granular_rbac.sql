-- ============================================================================
-- Escenario 720 — Independencia Total de Facturación y Cartera &
-- Gobernanza Granular Consultar (.view) / Editar (.edit) por Subproceso
-- Migración 14 dígitos, Expand-Only, 100% idempotente.
-- Preserva íntegramente Escenario 709 (system_roles en app_settings).
-- ============================================================================

-- 1. Helper RBAC Billing & Portfolio (evalúa .view/.edit, system_roles, denies y alias legacy)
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
    u_role TEXT;
    u_active BOOLEAN;
    u_perms TEXT[];
    u_roles_raw TEXT;
    u_roles_json JSONB;
    r_elem JSONB;
    r_perms TEXT[] := '{}';
    combined_perms TEXT[];
    clean_req TEXT := pg_catalog.btrim(COALESCE(perm_key, ''));
    legacy_keys TEXT[] := '{}';
    view_sibling TEXT := NULL;
    p TEXT;
    clean_p TEXT;
    base_p TEXT;
    exp_match TEXT[];
    exp_ts TIMESTAMPTZ;
BEGIN
    IF user_id IS NULL OR clean_req = '' THEN
        RETURN FALSE;
    END IF;

    SELECT
        pg_catalog.btrim(COALESCE(role, '')),
        COALESCE(is_active, TRUE),
        COALESCE(custom_permissions, '{}'::text[])
    INTO u_role, u_active, u_perms
    FROM public.profiles
    WHERE id = user_id;

    IF NOT FOUND OR u_active IS NOT TRUE THEN
        RETURN FALSE;
    END IF;

    IF public.is_super_admin(user_id) THEN
        RETURN TRUE;
    END IF;

    IF clean_req LIKE 'admin.commercial.billing.invoicing%' THEN
        legacy_keys := ARRAY['billing_invoicing_access', 'billing'];
    ELSIF clean_req LIKE 'admin.commercial.billing.portfolio%' THEN
        legacy_keys := ARRAY['billing_portfolio_access', 'billing'];
    ELSIF clean_req LIKE 'admin.commercial.billing.config%' THEN
        legacy_keys := ARRAY['billing_config_access', 'billing'];
    END IF;

    IF clean_req LIKE '%.edit' AND pg_catalog.length(clean_req) > 5 THEN
        view_sibling := pg_catalog.left(clean_req, pg_catalog.length(clean_req) - 5) || '.view';
    END IF;

    -- 1. Evaluar denegaciones explícitas ('-') vigentes en custom_permissions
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
                -- Fail-closed para DENY con fecha malformada: sigue denegando
                NULL;
            END;
        END IF;
        clean_p := pg_catalog.btrim(
            pg_catalog.regexp_replace(pg_catalog.substr(p, 2), '(?:#until:|#exp:|@until:|#expires:).*$', '', 'i')
        );
        IF clean_p = clean_req
           OR clean_req LIKE clean_p || '.%'
           OR (view_sibling IS NOT NULL AND clean_p = view_sibling)
           OR clean_p = ANY(legacy_keys)
           OR clean_p IN ('admin.commercial.billing', 'admin.commercial', 'admin', '*') THEN
            RETURN FALSE;
        END IF;
    END LOOP;

    -- 2. Cargar permisos de plantilla desde app_settings.system_roles
    IF u_role <> '' THEN
        SELECT value INTO u_roles_raw
        FROM public.app_settings
        WHERE key = 'system_roles'
        LIMIT 1;

        IF u_roles_raw IS NOT NULL AND pg_catalog.btrim(u_roles_raw) <> '' THEN
            BEGIN
                u_roles_json := u_roles_raw::jsonb;
                IF pg_catalog.jsonb_typeof(u_roles_json) = 'array' THEN
                    FOR r_elem IN SELECT * FROM pg_catalog.jsonb_array_elements(u_roles_json) LOOP
                        IF pg_catalog.upper(pg_catalog.btrim(COALESCE(r_elem->>'value', ''))) = pg_catalog.upper(u_role) THEN
                            IF pg_catalog.jsonb_typeof(r_elem->'permissions') = 'array' THEN
                                SELECT COALESCE(pg_catalog.array_agg(elem::text), '{}')
                                INTO r_perms
                                FROM pg_catalog.jsonb_array_elements_text(r_elem->'permissions') AS elem;
                            END IF;
                            EXIT;
                        END IF;
                    END LOOP;
                END IF;
            EXCEPTION WHEN OTHERS THEN
                r_perms := '{}';
            END;
        END IF;
    END IF;

    -- 3. Evaluar ALLOWs (custom_permissions + system_roles) con aislamiento estricto de 'admin.commercial'
    --    y fail-closed en fechas #until: malformadas (paridad 1-a-1 con checkBillingPermission en TS).
    combined_perms := u_perms || r_perms;
    FOREACH p IN ARRAY combined_perms LOOP
        IF p IS NULL OR pg_catalog.btrim(p) = '' OR pg_catalog.left(pg_catalog.btrim(p), 1) = '-' THEN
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
                -- Fail-closed para ALLOW con fecha malformada: se descarta
                CONTINUE;
            END;
        END IF;
        clean_p := pg_catalog.regexp_replace(p, '(?:#until:|#exp:|@until:|#expires:).*$', '', 'i');
        clean_p := pg_catalog.btrim(pg_catalog.regexp_replace(clean_p, '^\+', ''));
        IF clean_p = '' THEN
            CONTINUE;
        END IF;

        -- El token literal 'admin.commercial' pertenece a Comercial y NO otorga acceso a Facturación/Cartera
        IF clean_req LIKE 'admin.commercial.billing.%' AND clean_p = 'admin.commercial' THEN
            CONTINUE;
        END IF;

        IF clean_p = '*' OR clean_p = clean_req THEN
            RETURN TRUE;
        END IF;

        IF pg_catalog.right(clean_p, 1) = '*' AND pg_catalog.length(clean_p) > 1 THEN
            base_p := pg_catalog.left(clean_p, pg_catalog.length(clean_p) - 1);
            IF clean_req LIKE base_p || '%' THEN
                RETURN TRUE;
            END IF;
        END IF;

        IF clean_p LIKE '%.approve' AND pg_catalog.length(clean_p) > 8 THEN
            base_p := pg_catalog.left(clean_p, pg_catalog.length(clean_p) - 8);
            IF clean_req IN (base_p, base_p || '.edit', base_p || '.view') THEN
                RETURN TRUE;
            END IF;
        END IF;

        IF clean_p LIKE '%.edit' AND pg_catalog.length(clean_p) > 5 THEN
            base_p := pg_catalog.left(clean_p, pg_catalog.length(clean_p) - 5);
            IF clean_req = base_p || '.view' THEN
                RETURN TRUE;
            END IF;
        END IF;

        IF clean_req LIKE clean_p || '.%' OR clean_p LIKE clean_req || '.%' THEN
            RETURN TRUE;
        END IF;

        IF pg_catalog.array_length(legacy_keys, 1) IS NOT NULL AND clean_p = ANY(legacy_keys) THEN
            RETURN TRUE;
        END IF;
    END LOOP;

    RETURN FALSE;
END;
$$;

REVOKE ALL ON FUNCTION public.has_billing_permission(UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.has_billing_permission(UUID, TEXT) TO authenticated, service_role;

-- 2. RPCs SECURITY DEFINER de Facturación (exigen clave hoja .operations.edit)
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
       AND NOT public.has_billing_permission(auth.uid(), 'admin.commercial.billing.invoicing.operations.edit') THEN
        RAISE EXCEPTION 'Acceso denegado: requiere permiso admin.commercial.billing.invoicing.operations.edit';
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
       AND NOT public.has_billing_permission(auth.uid(), 'admin.commercial.billing.invoicing.operations.edit') THEN
        RAISE EXCEPTION 'Acceso denegado: requiere permiso admin.commercial.billing.invoicing.operations.edit';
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

REVOKE ALL ON FUNCTION public.emit_billing_invoices_batch(uuid, boolean, text, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.emit_billing_invoices_batch(uuid, boolean, text, jsonb) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.rewind_billing_sequence_on_cut_delete(boolean, bigint, bigint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rewind_billing_sequence_on_cut_delete(boolean, bigint, bigint) TO authenticated, service_role;

-- 3. RLS explícita por comando (SELECT .view vs INSERT/UPDATE/DELETE .edit) en Cartera
-- 3.1 public.billing_payments & public.billing_payment_allocations
DROP POLICY IF EXISTS "Billing payments select staff or group" ON public.billing_payments;
DROP POLICY IF EXISTS "Billing payments write portfolio" ON public.billing_payments;
DROP POLICY IF EXISTS "Billing payments insert ledger" ON public.billing_payments;
DROP POLICY IF EXISTS "Billing payments update ledger" ON public.billing_payments;
DROP POLICY IF EXISTS "Billing payments delete ledger" ON public.billing_payments;

CREATE POLICY "Billing payments select staff or group"
ON public.billing_payments FOR SELECT
TO authenticated
USING (
    public.has_billing_permission(auth.uid(), 'admin.commercial.billing.portfolio.ledger.view')
    OR public.has_billing_permission(auth.uid(), 'admin.commercial.billing.invoicing.operations.view')
    OR (profile_id IS NOT NULL AND public.is_billing_profile_in_my_group(profile_id))
);

CREATE POLICY "Billing payments insert ledger"
ON public.billing_payments FOR INSERT
TO authenticated
WITH CHECK (public.has_billing_permission(auth.uid(), 'admin.commercial.billing.portfolio.ledger.edit'));

CREATE POLICY "Billing payments update ledger"
ON public.billing_payments FOR UPDATE
TO authenticated
USING (public.has_billing_permission(auth.uid(), 'admin.commercial.billing.portfolio.ledger.edit'))
WITH CHECK (public.has_billing_permission(auth.uid(), 'admin.commercial.billing.portfolio.ledger.edit'));

CREATE POLICY "Billing payments delete ledger"
ON public.billing_payments FOR DELETE
TO authenticated
USING (public.has_billing_permission(auth.uid(), 'admin.commercial.billing.portfolio.ledger.edit'));

DROP POLICY IF EXISTS "Billing allocations select staff or group" ON public.billing_payment_allocations;
DROP POLICY IF EXISTS "Billing allocations write portfolio" ON public.billing_payment_allocations;
DROP POLICY IF EXISTS "Billing allocations insert ledger" ON public.billing_payment_allocations;
DROP POLICY IF EXISTS "Billing allocations update ledger" ON public.billing_payment_allocations;
DROP POLICY IF EXISTS "Billing allocations delete ledger" ON public.billing_payment_allocations;

CREATE POLICY "Billing allocations select staff or group"
ON public.billing_payment_allocations FOR SELECT
TO authenticated
USING (
    public.has_billing_permission(auth.uid(), 'admin.commercial.billing.portfolio.ledger.view')
    OR public.has_billing_permission(auth.uid(), 'admin.commercial.billing.invoicing.operations.view')
    OR EXISTS (
        SELECT 1
        FROM public.billing_payments p
        WHERE p.id = billing_payment_allocations.payment_id
          AND p.profile_id IS NOT NULL
          AND public.is_billing_profile_in_my_group(p.profile_id)
    )
);

CREATE POLICY "Billing allocations insert ledger"
ON public.billing_payment_allocations FOR INSERT
TO authenticated
WITH CHECK (public.has_billing_permission(auth.uid(), 'admin.commercial.billing.portfolio.ledger.edit'));

CREATE POLICY "Billing allocations update ledger"
ON public.billing_payment_allocations FOR UPDATE
TO authenticated
USING (public.has_billing_permission(auth.uid(), 'admin.commercial.billing.portfolio.ledger.edit'))
WITH CHECK (public.has_billing_permission(auth.uid(), 'admin.commercial.billing.portfolio.ledger.edit'));

CREATE POLICY "Billing allocations delete ledger"
ON public.billing_payment_allocations FOR DELETE
TO authenticated
USING (public.has_billing_permission(auth.uid(), 'admin.commercial.billing.portfolio.ledger.edit'));

-- 3.2 public.client_credit_dossiers (alineado 1-a-1 con Matriz UI)
DROP POLICY IF EXISTS "Credit dossiers select portfolio config or owner" ON public.client_credit_dossiers;
DROP POLICY IF EXISTS "Credit dossiers write portfolio or config" ON public.client_credit_dossiers;
DROP POLICY IF EXISTS "Credit dossiers select portfolio or owner" ON public.client_credit_dossiers;
DROP POLICY IF EXISTS "Credit dossiers insert portfolio" ON public.client_credit_dossiers;
DROP POLICY IF EXISTS "Credit dossiers update portfolio" ON public.client_credit_dossiers;
DROP POLICY IF EXISTS "Credit dossiers delete portfolio" ON public.client_credit_dossiers;

CREATE POLICY "Credit dossiers select portfolio or owner"
ON public.client_credit_dossiers FOR SELECT
TO authenticated
USING (
    public.has_billing_permission(auth.uid(), 'admin.commercial.billing.portfolio.dossiers.view')
    OR public.has_billing_permission(auth.uid(), 'admin.commercial.billing.portfolio.ledger.view')
    OR profile_id = auth.uid()
);

CREATE POLICY "Credit dossiers insert portfolio"
ON public.client_credit_dossiers FOR INSERT
TO authenticated
WITH CHECK (public.has_billing_permission(auth.uid(), 'admin.commercial.billing.portfolio.dossiers.edit'));

CREATE POLICY "Credit dossiers update portfolio"
ON public.client_credit_dossiers FOR UPDATE
TO authenticated
USING (public.has_billing_permission(auth.uid(), 'admin.commercial.billing.portfolio.dossiers.edit'))
WITH CHECK (public.has_billing_permission(auth.uid(), 'admin.commercial.billing.portfolio.dossiers.edit'));

CREATE POLICY "Credit dossiers delete portfolio"
ON public.client_credit_dossiers FOR DELETE
TO authenticated
USING (public.has_billing_permission(auth.uid(), 'admin.commercial.billing.portfolio.dossiers.edit'));

-- 4. RLS explícita por comando en Facturación (billing_cuts, billing_invoices, billing_returns)
DROP POLICY IF EXISTS "Billing write billing_cuts" ON public.billing_cuts;
DROP POLICY IF EXISTS "Billing insert billing_cuts" ON public.billing_cuts;
DROP POLICY IF EXISTS "Billing update billing_cuts" ON public.billing_cuts;
DROP POLICY IF EXISTS "Billing delete billing_cuts" ON public.billing_cuts;

CREATE POLICY "Billing insert billing_cuts"
ON public.billing_cuts FOR INSERT
TO authenticated
WITH CHECK (public.has_billing_permission(auth.uid(), 'admin.commercial.billing.invoicing.operations.edit'));

CREATE POLICY "Billing update billing_cuts"
ON public.billing_cuts FOR UPDATE
TO authenticated
USING (public.has_billing_permission(auth.uid(), 'admin.commercial.billing.invoicing.operations.edit'))
WITH CHECK (public.has_billing_permission(auth.uid(), 'admin.commercial.billing.invoicing.operations.edit'));

CREATE POLICY "Billing delete billing_cuts"
ON public.billing_cuts FOR DELETE
TO authenticated
USING (public.has_billing_permission(auth.uid(), 'admin.commercial.billing.invoicing.operations.edit'));

DROP POLICY IF EXISTS "Billing write billing_invoices" ON public.billing_invoices;
DROP POLICY IF EXISTS "Billing insert billing_invoices" ON public.billing_invoices;
DROP POLICY IF EXISTS "Billing update billing_invoices" ON public.billing_invoices;
DROP POLICY IF EXISTS "Billing delete billing_invoices" ON public.billing_invoices;

CREATE POLICY "Billing insert billing_invoices"
ON public.billing_invoices FOR INSERT
TO authenticated
WITH CHECK (
    public.has_billing_permission(auth.uid(), 'admin.commercial.billing.invoicing.operations.edit')
    OR public.has_billing_permission(auth.uid(), 'admin.commercial.billing.invoicing.radian.edit')
    OR public.has_billing_permission(auth.uid(), 'admin.commercial.billing.portfolio.ledger.edit')
);

CREATE POLICY "Billing update billing_invoices"
ON public.billing_invoices FOR UPDATE
TO authenticated
USING (
    public.has_billing_permission(auth.uid(), 'admin.commercial.billing.invoicing.operations.edit')
    OR public.has_billing_permission(auth.uid(), 'admin.commercial.billing.invoicing.radian.edit')
    OR public.has_billing_permission(auth.uid(), 'admin.commercial.billing.portfolio.ledger.edit')
)
WITH CHECK (
    public.has_billing_permission(auth.uid(), 'admin.commercial.billing.invoicing.operations.edit')
    OR public.has_billing_permission(auth.uid(), 'admin.commercial.billing.invoicing.radian.edit')
    OR public.has_billing_permission(auth.uid(), 'admin.commercial.billing.portfolio.ledger.edit')
);

CREATE POLICY "Billing delete billing_invoices"
ON public.billing_invoices FOR DELETE
TO authenticated
USING (
    public.has_billing_permission(auth.uid(), 'admin.commercial.billing.invoicing.operations.edit')
    OR public.has_billing_permission(auth.uid(), 'admin.commercial.billing.invoicing.radian.edit')
    OR public.has_billing_permission(auth.uid(), 'admin.commercial.billing.portfolio.ledger.edit')
);

DROP POLICY IF EXISTS "Billing write billing_returns" ON public.billing_returns;
DROP POLICY IF EXISTS "Billing update billing_returns" ON public.billing_returns;
DROP POLICY IF EXISTS "Billing delete billing_returns" ON public.billing_returns;

CREATE POLICY "Billing update billing_returns"
ON public.billing_returns FOR UPDATE
TO authenticated
USING (
    public.has_billing_permission(auth.uid(), 'admin.commercial.billing.invoicing.operations.edit')
    OR public.has_hierarchical_permission(auth.uid(), 'admin.customer-service')
)
WITH CHECK (
    public.has_billing_permission(auth.uid(), 'admin.commercial.billing.invoicing.operations.edit')
    OR public.has_hierarchical_permission(auth.uid(), 'admin.customer-service')
);

CREATE POLICY "Billing delete billing_returns"
ON public.billing_returns FOR DELETE
TO authenticated
USING (
    public.has_billing_permission(auth.uid(), 'admin.commercial.billing.invoicing.operations.edit')
    OR public.has_hierarchical_permission(auth.uid(), 'admin.customer-service')
);

-- 5. RLS public.app_settings (PRESERVANDO ÍNTEGRAMENTE ESCENARIO 709 system_roles)
DROP POLICY IF EXISTS "App settings staff insert non-HR" ON public.app_settings;
CREATE POLICY "App settings staff insert non-HR"
ON public.app_settings FOR INSERT
TO authenticated
WITH CHECK (
    public.is_staff(auth.uid())
    AND NOT (
        key LIKE 'hr_payroll_%'
        OR key LIKE 'hr_biometrics_%'
        OR key LIKE 'billing_%'
        OR key = 'system_roles'
        OR key = 'cadena_reconciliations_history'
        OR key IN ('employee_free_shipping_min', 'employee_delivery_fee')
    )
);

DROP POLICY IF EXISTS "App settings staff update non-HR" ON public.app_settings;
CREATE POLICY "App settings staff update non-HR"
ON public.app_settings FOR UPDATE
TO authenticated
USING (
    public.is_staff(auth.uid())
    AND NOT (
        key LIKE 'hr_payroll_%'
        OR key LIKE 'hr_biometrics_%'
        OR key LIKE 'billing_%'
        OR key = 'system_roles'
        OR key = 'cadena_reconciliations_history'
        OR key IN ('employee_free_shipping_min', 'employee_delivery_fee')
    )
)
WITH CHECK (
    public.is_staff(auth.uid())
    AND NOT (
        key LIKE 'hr_payroll_%'
        OR key LIKE 'hr_biometrics_%'
        OR key LIKE 'billing_%'
        OR key = 'system_roles'
        OR key = 'cadena_reconciliations_history'
        OR key IN ('employee_free_shipping_min', 'employee_delivery_fee')
    )
);

DROP POLICY IF EXISTS "App settings staff delete non-HR" ON public.app_settings;
CREATE POLICY "App settings staff delete non-HR"
ON public.app_settings FOR DELETE
TO authenticated
USING (
    public.is_staff(auth.uid())
    AND NOT (
        key LIKE 'hr_payroll_%'
        OR key LIKE 'hr_biometrics_%'
        OR key LIKE 'billing_%'
        OR key = 'system_roles'
        OR key = 'cadena_reconciliations_history'
        OR key IN ('employee_free_shipping_min', 'employee_delivery_fee')
    )
);

DROP POLICY IF EXISTS "App settings billing insert" ON public.app_settings;
CREATE POLICY "App settings billing insert"
ON public.app_settings FOR INSERT
TO authenticated
WITH CHECK (
    (
        key = 'billing_credit_guard_mode'
        AND public.has_billing_permission(auth.uid(), 'admin.commercial.billing.portfolio.credit_policy.edit')
    )
    OR (
        key IN ('billing_invoice_next_number', 'billing_nc_next_number')
        AND (
            public.has_billing_permission(auth.uid(), 'admin.commercial.billing.config.edit')
            OR public.has_billing_permission(auth.uid(), 'admin.commercial.billing.invoicing.operations.edit')
        )
    )
    OR (
        key = 'cadena_reconciliations_history'
        AND public.has_billing_permission(auth.uid(), 'admin.commercial.billing.invoicing.radian.edit')
    )
    OR (
        key LIKE 'billing_%'
        AND key NOT IN ('billing_credit_guard_mode', 'billing_invoice_next_number', 'billing_nc_next_number')
        AND public.has_billing_permission(auth.uid(), 'admin.commercial.billing.config.edit')
    )
);

DROP POLICY IF EXISTS "App settings billing update" ON public.app_settings;
CREATE POLICY "App settings billing update"
ON public.app_settings FOR UPDATE
TO authenticated
USING (
    (
        key = 'billing_credit_guard_mode'
        AND public.has_billing_permission(auth.uid(), 'admin.commercial.billing.portfolio.credit_policy.edit')
    )
    OR (
        key IN ('billing_invoice_next_number', 'billing_nc_next_number')
        AND (
            public.has_billing_permission(auth.uid(), 'admin.commercial.billing.config.edit')
            OR public.has_billing_permission(auth.uid(), 'admin.commercial.billing.invoicing.operations.edit')
        )
    )
    OR (
        key = 'cadena_reconciliations_history'
        AND public.has_billing_permission(auth.uid(), 'admin.commercial.billing.invoicing.radian.edit')
    )
    OR (
        key LIKE 'billing_%'
        AND key NOT IN ('billing_credit_guard_mode', 'billing_invoice_next_number', 'billing_nc_next_number')
        AND public.has_billing_permission(auth.uid(), 'admin.commercial.billing.config.edit')
    )
)
WITH CHECK (
    (
        key = 'billing_credit_guard_mode'
        AND public.has_billing_permission(auth.uid(), 'admin.commercial.billing.portfolio.credit_policy.edit')
    )
    OR (
        key IN ('billing_invoice_next_number', 'billing_nc_next_number')
        AND (
            public.has_billing_permission(auth.uid(), 'admin.commercial.billing.config.edit')
            OR public.has_billing_permission(auth.uid(), 'admin.commercial.billing.invoicing.operations.edit')
        )
    )
    OR (
        key = 'cadena_reconciliations_history'
        AND public.has_billing_permission(auth.uid(), 'admin.commercial.billing.invoicing.radian.edit')
    )
    OR (
        key LIKE 'billing_%'
        AND key NOT IN ('billing_credit_guard_mode', 'billing_invoice_next_number', 'billing_nc_next_number')
        AND public.has_billing_permission(auth.uid(), 'admin.commercial.billing.config.edit')
    )
);

DROP POLICY IF EXISTS "App settings billing delete" ON public.app_settings;
CREATE POLICY "App settings billing delete"
ON public.app_settings FOR DELETE
TO authenticated
USING (
    key LIKE 'billing_%'
    AND key <> 'billing_credit_guard_mode'
    AND public.has_billing_permission(auth.uid(), 'admin.commercial.billing.config.edit')
);
