-- ============================================================================
-- Escenario 709A — Hardening Post-Auditoría Tirano R2 (Cartera D13)
-- 1. Fail-closed en expiración #until: dentro de has_billing_permission
-- 2. Guardas de integridad en "Staff operational insert billing_returns"
-- 3. Enforcement PostgreSQL bidireccional de conservación en
--    billing_payment_allocations Y billing_payments (AFTER UPDATE)
-- Migración 14 dígitos (20261230141500), Expand-Only, 100% idempotente.
-- ============================================================================

-- 1. Reemplazo fail-closed de has_billing_permission (bucle ALLOW legado)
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

    -- Evaluar denegaciones explícitas ('-') vigentes (en DENY, fecha malformada sigue denegando = fail-closed)
    FOREACH p IN ARRAY u_perms LOOP
        IF p IS NULL OR pg_catalog.left(pg_catalog.btrim(p), 1) <> '-' THEN
            CONTINUE;
        END IF;
        p := pg_catalog.btrim(p);
        exp_match := pg_catalog.regexp_match(p, '(?:#until:|#exp:|@until:|#expires:)([^\s]*)', 'i');
        IF exp_match IS NOT NULL THEN
            IF exp_match[1] IS NOT NULL AND exp_match[1] <> '' THEN
                BEGIN
                    exp_ts := exp_match[1]::timestamptz;
                    IF pg_catalog.now() > exp_ts THEN
                        CONTINUE;
                    END IF;
                EXCEPTION WHEN OTHERS THEN
                    NULL;
                END;
            END IF;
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

    -- Puente transitorio anti-lockout: en ALLOW, fecha malformada falla cerrado (CONTINUE)
    IF pg_catalog.array_length(legacy_keys, 1) IS NOT NULL THEN
        FOREACH p IN ARRAY u_perms LOOP
            IF p IS NULL OR pg_catalog.left(pg_catalog.btrim(p), 1) = '-' THEN
                CONTINUE;
            END IF;
            p := pg_catalog.btrim(p);
            exp_match := pg_catalog.regexp_match(p, '(?:#until:|#exp:|@until:|#expires:)([^\s]*)', 'i');
            IF exp_match IS NOT NULL THEN
                IF exp_match[1] IS NULL OR exp_match[1] = '' THEN
                    CONTINUE;
                END IF;
                BEGIN
                    exp_ts := exp_match[1]::timestamptz;
                    IF pg_catalog.now() > exp_ts THEN
                        CONTINUE;
                    END IF;
                EXCEPTION WHEN OTHERS THEN
                    CONTINUE;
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

-- 2. Guardas de integridad en "Staff operational insert billing_returns"
DROP POLICY IF EXISTS "Staff operational insert billing_returns" ON public.billing_returns;
CREATE POLICY "Staff operational insert billing_returns"
ON public.billing_returns FOR INSERT TO authenticated
WITH CHECK (
    (
        public.has_hierarchical_permission(auth.uid(), 'admin.customer-service')
        OR public.has_hierarchical_permission(auth.uid(), 'admin.ops')
        OR public.is_staff(auth.uid())
    )
    AND status IN ('pending', 'pending_review')
    AND reviewed_by IS NULL
    AND resolved_at IS NULL
    AND credit_note_number IS NULL
    AND (calculated_amount IS NULL OR calculated_amount = 0)
);

-- 3. Cota de ajuste de centavos y unicidad (payment_id, invoice_id) en billing_payment_allocations
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conrelid = 'public.billing_payment_allocations'::regclass
          AND conname = 'chk_billing_alloc_cent_adjustment'
    ) THEN
        ALTER TABLE public.billing_payment_allocations
            ADD CONSTRAINT chk_billing_alloc_cent_adjustment
            CHECK (ABS(cent_adjustment) <= 100);
    END IF;
    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conrelid = 'public.billing_payment_allocations'::regclass
          AND conname = 'uq_billing_alloc_payment_invoice'
    ) THEN
        ALTER TABLE public.billing_payment_allocations
            ADD CONSTRAINT uq_billing_alloc_payment_invoice
            UNIQUE (payment_id, invoice_id);
    END IF;
END $$;

-- 4. Trigger PostgreSQL de conservación contable sobre billing_payment_allocations
CREATE OR REPLACE FUNCTION public.trg_enforce_billing_allocation_conservation()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_pay_status TEXT;
    v_amount_received NUMERIC(14,2);
    v_sum_applied NUMERIC(14,2);
    v_sum_wh NUMERIC(14,2);
    v_is_nc BOOLEAN;
    v_inv_total NUMERIC(14,2);
    v_nc_total NUMERIC(14,2);
    v_inv_applied_total NUMERIC(14,2);
BEGIN
    SELECT COALESCE(is_credit_note, FALSE), COALESCE(total_final, 0)
    INTO v_is_nc, v_inv_total
    FROM public.billing_invoices
    WHERE id = NEW.invoice_id;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Factura destino inexistente: %', NEW.invoice_id;
    END IF;

    IF v_is_nc THEN
        RAISE EXCEPTION 'Prohibido asignar recaudo a Nota Crédito: %', NEW.invoice_id;
    END IF;

    SELECT status, COALESCE(amount_received, 0)
    INTO v_pay_status, v_amount_received
    FROM public.billing_payments
    WHERE id = NEW.payment_id;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Pago padre inexistente: %', NEW.payment_id;
    END IF;

    IF v_pay_status = 'posted' THEN
        SELECT
            COALESCE(SUM(amount_applied), 0),
            COALESCE(SUM(retefuente_amount + reteica_amount + reteiva_amount + cent_adjustment), 0)
        INTO v_sum_applied, v_sum_wh
        FROM public.billing_payment_allocations
        WHERE payment_id = NEW.payment_id;

        IF v_sum_applied > v_amount_received THEN
            RAISE EXCEPTION 'Conservación violada: suma aplicada (%) supera monto recibido (%)', v_sum_applied, v_amount_received;
        END IF;

        IF (v_amount_received + v_sum_wh) <= 0 THEN
            RAISE EXCEPTION 'Conservación violada: el recaudo debe tener efecto financiero positivo';
        END IF;

        PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext(NEW.invoice_id::text));

        SELECT COALESCE(SUM(COALESCE(nc.total_final, 0)), 0)
        INTO v_nc_total
        FROM public.billing_invoices nc
        WHERE COALESCE(nc.is_credit_note, FALSE) = TRUE
          AND nc.parent_invoice_id = NEW.invoice_id;

        SELECT COALESCE(SUM(a.amount_applied + a.retefuente_amount + a.reteica_amount + a.reteiva_amount + a.cent_adjustment), 0)
        INTO v_inv_applied_total
        FROM public.billing_payment_allocations a
        JOIN public.billing_payments p ON p.id = a.payment_id
        WHERE a.invoice_id = NEW.invoice_id
          AND p.status = 'posted';

        IF v_inv_applied_total > (GREATEST(0, v_inv_total - v_nc_total) + 1) THEN
            RAISE EXCEPTION 'Sobre-aplicación en factura %: aplicado (%) supera saldo neto (%)', NEW.invoice_id, v_inv_applied_total, GREATEST(0, v_inv_total - v_nc_total);
        END IF;
    END IF;

    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_billing_allocations_conservation ON public.billing_payment_allocations;
CREATE CONSTRAINT TRIGGER trg_billing_allocations_conservation
AFTER INSERT OR UPDATE ON public.billing_payment_allocations
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW
EXECUTE FUNCTION public.trg_enforce_billing_allocation_conservation();

-- 5. Trigger PostgreSQL bidireccional sobre billing_payments (AFTER UPDATE)
CREATE OR REPLACE FUNCTION public.trg_enforce_billing_payment_update_conservation()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_alloc_count INTEGER;
    v_sum_applied NUMERIC(14,2);
    v_sum_wh NUMERIC(14,2);
    v_inv RECORD;
    v_nc_total NUMERIC(14,2);
    v_inv_applied_total NUMERIC(14,2);
BEGIN
    IF NEW.status <> 'posted' THEN
        RETURN NEW;
    END IF;

    SELECT
        COUNT(*),
        COALESCE(SUM(amount_applied), 0),
        COALESCE(SUM(retefuente_amount + reteica_amount + reteiva_amount + cent_adjustment), 0)
    INTO v_alloc_count, v_sum_applied, v_sum_wh
    FROM public.billing_payment_allocations
    WHERE payment_id = NEW.id;

    IF v_alloc_count = 0 THEN
        RETURN NEW;
    END IF;

    IF v_sum_applied > COALESCE(NEW.amount_received, 0) THEN
        RAISE EXCEPTION 'Conservación violada en UPDATE billing_payments %: aplicado (%) > recibido (%)', NEW.id, v_sum_applied, NEW.amount_received;
    END IF;

    IF (COALESCE(NEW.amount_received, 0) + v_sum_wh) <= 0 THEN
        RAISE EXCEPTION 'Conservación violada en UPDATE billing_payments %: efecto financiero <= 0', NEW.id;
    END IF;

    FOR v_inv IN
        SELECT DISTINCT bi.id, COALESCE(bi.total_final, 0) AS total_final
        FROM public.billing_payment_allocations a
        JOIN public.billing_invoices bi ON bi.id = a.invoice_id
        WHERE a.payment_id = NEW.id
        ORDER BY bi.id
    LOOP
        PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext(v_inv.id::text));

        SELECT COALESCE(SUM(COALESCE(nc.total_final, 0)), 0)
        INTO v_nc_total
        FROM public.billing_invoices nc
        WHERE COALESCE(nc.is_credit_note, FALSE) = TRUE
          AND nc.parent_invoice_id = v_inv.id;

        SELECT COALESCE(SUM(a.amount_applied + a.retefuente_amount + a.reteica_amount + a.reteiva_amount + a.cent_adjustment), 0)
        INTO v_inv_applied_total
        FROM public.billing_payment_allocations a
        JOIN public.billing_payments p ON p.id = a.payment_id
        WHERE a.invoice_id = v_inv.id
          AND p.status = 'posted';

        IF v_inv_applied_total > (GREATEST(0, v_inv.total_final - v_nc_total) + 1) THEN
            RAISE EXCEPTION 'Sobre-aplicación tras UPDATE billing_payments en factura %: aplicado (%) > neto (%)', v_inv.id, v_inv_applied_total, GREATEST(0, v_inv.total_final - v_nc_total);
        END IF;
    END LOOP;

    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_billing_payments_conservation ON public.billing_payments;
CREATE TRIGGER trg_billing_payments_conservation
AFTER UPDATE OF amount_received, status ON public.billing_payments
FOR EACH ROW
EXECUTE FUNCTION public.trg_enforce_billing_payment_update_conservation();
