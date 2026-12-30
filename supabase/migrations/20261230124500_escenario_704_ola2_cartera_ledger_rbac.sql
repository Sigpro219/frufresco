-- ============================================================================
-- Escenario 704 — Ola 2: Libro Mayor de Recaudos, Vista de Saldo Vivo & RBAC
-- Tablas: public.billing_payments, public.billing_payment_allocations
-- Vista:  public.v_billing_invoice_balances (security_invoker = true)
-- RLS:    Cierra colisión OR en app_settings (billing_%) y RBAC en billing_*
-- Migración 14 dígitos, Expand-Only, 100% idempotente.
-- ============================================================================

-- 1. Libro Mayor de Ingresos de Dinero
CREATE TABLE IF NOT EXISTS public.billing_payments (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    profile_id UUID NULL REFERENCES public.profiles(id),
    payment_date DATE NOT NULL,
    amount_received NUMERIC(14,2) NOT NULL CHECK (amount_received >= 0),
    payment_method TEXT NOT NULL CHECK (
        payment_method IN ('transferencia', 'efectivo_ruta', 'wompi', 'cheque', 'consignacion', 'cruce_nc', 'otro')
    ),
    origin TEXT NOT NULL CHECK (
        origin IN ('manual', 'wompi', 'route_stop', 'wo_import', 'credit_note')
    ),
    bank_name TEXT NULL,
    reference_number TEXT NULL,
    evidence_url TEXT NULL,
    notes TEXT NULL,
    source_order_id UUID NULL REFERENCES public.orders(id),
    source_route_stop_id UUID NULL REFERENCES public.route_stops(id),
    external_tx_id TEXT NULL,
    status TEXT NOT NULL DEFAULT 'posted' CHECK (status IN ('posted', 'voided')),
    created_by UUID NULL REFERENCES public.profiles(id),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    voided_at TIMESTAMPTZ NULL,
    voided_by UUID NULL REFERENCES public.profiles(id),
    void_reason TEXT NULL,
    CONSTRAINT chk_billing_payments_actor CHECK (profile_id IS NOT NULL OR source_order_id IS NOT NULL)
);

CREATE INDEX IF NOT EXISTS idx_billing_payments_profile_date
    ON public.billing_payments (profile_id, payment_date DESC);

CREATE INDEX IF NOT EXISTS idx_billing_payments_source_order
    ON public.billing_payments (source_order_id)
    WHERE source_order_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_billing_payments_origin_ext_tx
    ON public.billing_payments (origin, external_tx_id)
    WHERE external_tx_id IS NOT NULL AND status = 'posted';

CREATE UNIQUE INDEX IF NOT EXISTS uq_billing_payments_route_stop
    ON public.billing_payments (source_route_stop_id)
    WHERE source_route_stop_id IS NOT NULL AND status = 'posted';

-- 2. Cruce N:M Pago -> Facturas + Retenciones
CREATE TABLE IF NOT EXISTS public.billing_payment_allocations (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    payment_id UUID NOT NULL REFERENCES public.billing_payments(id) ON DELETE CASCADE,
    invoice_id UUID NOT NULL REFERENCES public.billing_invoices(id),
    amount_applied NUMERIC(14,2) NOT NULL CHECK (amount_applied >= 0),
    retefuente_amount NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (retefuente_amount >= 0),
    reteica_amount NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (reteica_amount >= 0),
    reteiva_amount NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (reteiva_amount >= 0),
    cent_adjustment NUMERIC(14,2) NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_billing_payment_allocations_payment
    ON public.billing_payment_allocations (payment_id);

CREATE INDEX IF NOT EXISTS idx_billing_payment_allocations_invoice
    ON public.billing_payment_allocations (invoice_id);

-- 3. Asegurar que ningún CHECK legado bloquee 'partial' en billing_invoices.payment_status
DO $$
DECLARE
    c RECORD;
BEGIN
    FOR c IN
        SELECT conname, pg_get_constraintdef(oid) AS def
        FROM pg_constraint
        WHERE conrelid = 'public.billing_invoices'::regclass
          AND contype = 'c'
          AND pg_get_constraintdef(oid) ILIKE '%payment_status%'
    LOOP
        IF c.def NOT ILIKE '%partial%' THEN
            EXECUTE format('ALTER TABLE public.billing_invoices DROP CONSTRAINT %I', c.conname);
        END IF;
    END LOOP;
END $$;

-- 4. Vista Canónica de Saldo Vivo (security_invoker = true)
CREATE OR REPLACE VIEW public.v_billing_invoice_balances
WITH (security_invoker = true) AS
WITH nc_agg AS (
    SELECT
        nc.parent_invoice_id AS invoice_id,
        COALESCE(SUM(COALESCE(nc.total_final, 0)), 0)::numeric(14,2) AS credit_notes_total
    FROM public.billing_invoices nc
    WHERE COALESCE(nc.is_credit_note, false) = true
      AND nc.parent_invoice_id IS NOT NULL
    GROUP BY nc.parent_invoice_id
),
pay_agg AS (
    SELECT
        a.invoice_id,
        COALESCE(SUM(a.amount_applied), 0)::numeric(14,2) AS payments_applied_total,
        COALESCE(SUM(a.retefuente_amount + a.reteica_amount + a.reteiva_amount + a.cent_adjustment), 0)::numeric(14,2) AS withholdings_total
    FROM public.billing_payment_allocations a
    JOIN public.billing_payments p ON p.id = a.payment_id
    WHERE p.status = 'posted'
    GROUP BY a.invoice_id
)
SELECT
    bi.id,
    bi.order_id,
    bi.cut_id,
    bi.invoice_number,
    bi.invoice_prefix,
    bi.invoice_number_raw,
    bi.total_base,
    bi.total_tax,
    bi.total_final,
    bi.status,
    bi.payment_status,
    bi.due_date,
    bi.paid_at,
    bi.payment_method,
    bi.created_at,
    o.profile_id,
    o.sequence_id AS order_sequence_id,
    o.delivery_date,
    pr.parent_id,
    pr.company_name,
    pr.razon_social,
    pr.nit,
    pr.payment_days,
    COALESCE(nc.credit_notes_total, 0)::numeric(14,2) AS credit_notes_total,
    COALESCE(pa.payments_applied_total, 0)::numeric(14,2) AS payments_applied_total,
    COALESCE(pa.withholdings_total, 0)::numeric(14,2) AS withholdings_total,
    CASE
        WHEN bi.payment_status = 'paid' THEN 0::numeric(14,2)
        ELSE GREATEST(
            0,
            ROUND(
                COALESCE(bi.total_final, 0)
                - COALESCE(nc.credit_notes_total, 0)
                - COALESCE(pa.payments_applied_total, 0)
                - COALESCE(pa.withholdings_total, 0),
                2
            )
        )::numeric(14,2)
    END AS net_balance,
    CASE
        WHEN bi.payment_status = 'paid' THEN 'paid'
        WHEN GREATEST(
            0,
            ROUND(
                COALESCE(bi.total_final, 0)
                - COALESCE(nc.credit_notes_total, 0)
                - COALESCE(pa.payments_applied_total, 0)
                - COALESCE(pa.withholdings_total, 0),
                2
            )
        ) <= 0.01 THEN 'paid'
        WHEN (COALESCE(pa.payments_applied_total, 0) + COALESCE(pa.withholdings_total, 0)) > 0 THEN 'partial'
        ELSE 'pending'
    END AS derived_payment_status
FROM public.billing_invoices bi
LEFT JOIN public.orders o ON o.id = bi.order_id
LEFT JOIN public.profiles pr ON pr.id = o.profile_id
LEFT JOIN nc_agg nc ON nc.invoice_id = bi.id
LEFT JOIN pay_agg pa ON pa.invoice_id = bi.id
WHERE COALESCE(bi.is_credit_note, false) = false;

REVOKE ALL ON public.v_billing_invoice_balances FROM anon;
GRANT SELECT ON public.v_billing_invoice_balances TO authenticated, service_role;

-- 5. RLS & GRANTs para billing_payments y billing_payment_allocations
ALTER TABLE public.billing_payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.billing_payment_allocations ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.billing_payments FROM anon;
REVOKE ALL ON public.billing_payment_allocations FROM anon;

DROP POLICY IF EXISTS "Billing payments select staff or group" ON public.billing_payments;
DROP POLICY IF EXISTS "Billing payments write portfolio" ON public.billing_payments;
DROP POLICY IF EXISTS "Billing allocations select staff or group" ON public.billing_payment_allocations;
DROP POLICY IF EXISTS "Billing allocations write portfolio" ON public.billing_payment_allocations;

CREATE POLICY "Billing payments select staff or group"
ON public.billing_payments FOR SELECT
TO authenticated
USING (
    public.has_billing_permission(auth.uid(), 'admin.commercial.billing.portfolio')
    OR public.has_billing_permission(auth.uid(), 'admin.commercial.billing.invoicing')
    OR (profile_id IS NOT NULL AND public.is_billing_profile_in_my_group(profile_id))
);

CREATE POLICY "Billing payments write portfolio"
ON public.billing_payments FOR ALL
TO authenticated
USING (public.has_billing_permission(auth.uid(), 'admin.commercial.billing.portfolio'))
WITH CHECK (public.has_billing_permission(auth.uid(), 'admin.commercial.billing.portfolio'));

CREATE POLICY "Billing allocations select staff or group"
ON public.billing_payment_allocations FOR SELECT
TO authenticated
USING (
    public.has_billing_permission(auth.uid(), 'admin.commercial.billing.portfolio')
    OR public.has_billing_permission(auth.uid(), 'admin.commercial.billing.invoicing')
    OR EXISTS (
        SELECT 1
        FROM public.billing_payments p
        WHERE p.id = billing_payment_allocations.payment_id
          AND p.profile_id IS NOT NULL
          AND public.is_billing_profile_in_my_group(p.profile_id)
    )
);

CREATE POLICY "Billing allocations write portfolio"
ON public.billing_payment_allocations FOR ALL
TO authenticated
USING (public.has_billing_permission(auth.uid(), 'admin.commercial.billing.portfolio'))
WITH CHECK (public.has_billing_permission(auth.uid(), 'admin.commercial.billing.portfolio'));

-- 6. Cierre colisión OR en app_settings (excluye billing_% de non-HR y crea policies billing)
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
        OR key IN ('employee_free_shipping_min', 'employee_delivery_fee')
    )
)
WITH CHECK (
    public.is_staff(auth.uid())
    AND NOT (
        key LIKE 'hr_payroll_%'
        OR key LIKE 'hr_biometrics_%'
        OR key LIKE 'billing_%'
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
        OR key IN ('employee_free_shipping_min', 'employee_delivery_fee')
    )
);

DROP POLICY IF EXISTS "App settings billing insert" ON public.app_settings;
CREATE POLICY "App settings billing insert"
ON public.app_settings FOR INSERT
TO authenticated
WITH CHECK (
    key LIKE 'billing_%'
    AND (
        public.has_billing_permission(auth.uid(), 'admin.commercial.billing.config')
        OR (
            key IN ('billing_invoice_next_number', 'billing_nc_next_number')
            AND public.has_billing_permission(auth.uid(), 'admin.commercial.billing.invoicing')
        )
    )
);

DROP POLICY IF EXISTS "App settings billing update" ON public.app_settings;
CREATE POLICY "App settings billing update"
ON public.app_settings FOR UPDATE
TO authenticated
USING (
    key LIKE 'billing_%'
    AND (
        public.has_billing_permission(auth.uid(), 'admin.commercial.billing.config')
        OR (
            key IN ('billing_invoice_next_number', 'billing_nc_next_number')
            AND public.has_billing_permission(auth.uid(), 'admin.commercial.billing.invoicing')
        )
    )
)
WITH CHECK (
    key LIKE 'billing_%'
    AND (
        public.has_billing_permission(auth.uid(), 'admin.commercial.billing.config')
        OR (
            key IN ('billing_invoice_next_number', 'billing_nc_next_number')
            AND public.has_billing_permission(auth.uid(), 'admin.commercial.billing.invoicing')
        )
    )
);

DROP POLICY IF EXISTS "App settings billing delete" ON public.app_settings;
CREATE POLICY "App settings billing delete"
ON public.app_settings FOR DELETE
TO authenticated
USING (
    key LIKE 'billing_%'
    AND public.has_billing_permission(auth.uid(), 'admin.commercial.billing.config')
);

-- 7. Endurecer RLS staff en billing_cuts, billing_invoices y billing_returns (lectura staff, escritura billing)
DROP POLICY IF EXISTS "Allow staff to manage billing_cuts" ON public.billing_cuts;
DROP POLICY IF EXISTS "Staff select billing_cuts" ON public.billing_cuts;
DROP POLICY IF EXISTS "Billing write billing_cuts" ON public.billing_cuts;

CREATE POLICY "Staff select billing_cuts"
ON public.billing_cuts FOR SELECT
TO authenticated
USING (public.is_staff(auth.uid()));

CREATE POLICY "Billing write billing_cuts"
ON public.billing_cuts FOR ALL
TO authenticated
USING (
    public.has_billing_permission(auth.uid(), 'admin.commercial.billing.invoicing')
    OR public.has_billing_permission(auth.uid(), 'admin.commercial.billing.portfolio')
)
WITH CHECK (
    public.has_billing_permission(auth.uid(), 'admin.commercial.billing.invoicing')
    OR public.has_billing_permission(auth.uid(), 'admin.commercial.billing.portfolio')
);

DROP POLICY IF EXISTS "Allow staff to manage billing_invoices" ON public.billing_invoices;
DROP POLICY IF EXISTS "Staff select billing_invoices" ON public.billing_invoices;
DROP POLICY IF EXISTS "Billing write billing_invoices" ON public.billing_invoices;

CREATE POLICY "Staff select billing_invoices"
ON public.billing_invoices FOR SELECT
TO authenticated
USING (public.is_staff(auth.uid()));

CREATE POLICY "Billing write billing_invoices"
ON public.billing_invoices FOR ALL
TO authenticated
USING (
    public.has_billing_permission(auth.uid(), 'admin.commercial.billing.invoicing')
    OR public.has_billing_permission(auth.uid(), 'admin.commercial.billing.portfolio')
)
WITH CHECK (
    public.has_billing_permission(auth.uid(), 'admin.commercial.billing.invoicing')
    OR public.has_billing_permission(auth.uid(), 'admin.commercial.billing.portfolio')
);

DROP POLICY IF EXISTS "Allow staff to manage billing_returns" ON public.billing_returns;
DROP POLICY IF EXISTS "Staff select billing_returns" ON public.billing_returns;
DROP POLICY IF EXISTS "Staff operational insert billing_returns" ON public.billing_returns;
DROP POLICY IF EXISTS "Billing write billing_returns" ON public.billing_returns;

CREATE POLICY "Staff select billing_returns"
ON public.billing_returns FOR SELECT
TO authenticated
USING (public.is_staff(auth.uid()));

CREATE POLICY "Staff operational insert billing_returns"
ON public.billing_returns FOR INSERT
TO authenticated
WITH CHECK (
    public.is_staff(auth.uid())
    AND status IN ('pending', 'pending_review')
    AND credit_note_number IS NULL
);

CREATE POLICY "Billing write billing_returns"
ON public.billing_returns FOR ALL
TO authenticated
USING (
    public.has_billing_permission(auth.uid(), 'admin.commercial.billing.invoicing')
    OR public.has_billing_permission(auth.uid(), 'admin.commercial.billing.portfolio')
    OR public.has_hierarchical_permission(auth.uid(), 'admin.customer-service')
)
WITH CHECK (
    public.has_billing_permission(auth.uid(), 'admin.commercial.billing.invoicing')
    OR public.has_billing_permission(auth.uid(), 'admin.commercial.billing.portfolio')
    OR public.has_hierarchical_permission(auth.uid(), 'admin.customer-service')
);
