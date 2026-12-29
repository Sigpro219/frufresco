-- ============================================================================
-- Escenario 695 — Ola 5 (Final): Vacaciones CST, Liquidaciones Legales,
-- Planilla PILA Res. 2388/2016 y Hardening Corte 2 (Expand-Only, 100% idempotente)
-- ============================================================================

-- 1. Ajustes Expand-Only de hardening Corte 2 y soporte Ola 5
ALTER TABLE public.inventory_movements
    ADD COLUMN IF NOT EXISTS applied_period_id UUID REFERENCES public.payroll_periods(id);

CREATE INDEX IF NOT EXISTS idx_inventory_movements_applied_period
    ON public.inventory_movements (applied_period_id)
    WHERE applied_period_id IS NOT NULL;

ALTER TABLE public.payroll_payslips
    ADD COLUMN IF NOT EXISTS vacation_enjoyed_amount NUMERIC(14,2) NOT NULL DEFAULT 0;

INSERT INTO public.hr_wo_account_map (concept_code, concept_label, cost_center_scope, puc_account, entry_type, third_party_mode) VALUES
    ('VACACIONES_DISFRUTADAS', 'Vacaciones Disfrutadas', 'ALL', '520539', 'debit', 'collaborator'),
    ('VACACIONES_DISFRUTADAS', 'Vacaciones Disfrutadas (Admin)', 'ADMIN', '510539', 'debit', 'collaborator'),
    ('OTROS_DEVENGADOS', 'Otros Devengados Salariales', 'ALL', '520548', 'debit', 'collaborator'),
    ('OTROS_DEVENGADOS', 'Otros Devengados Salariales (Admin)', 'ADMIN', '510548', 'debit', 'collaborator')
ON CONFLICT (concept_code, cost_center_scope) DO NOTHING;

-- ============================================================================
-- 2. PRIMERO: public.hr_settlements (Liquidaciones Legales & Prestaciones)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.hr_settlements (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    collaborator_id UUID NOT NULL REFERENCES public.collaborators(id),
    settlement_type TEXT NOT NULL CHECK (settlement_type IN (
        'final_termination',
        'prima_s1',
        'prima_s2',
        'cesantias_annual',
        'cesantias_interest'
    )),
    period_start DATE NOT NULL,
    period_end DATE NOT NULL,
    worked_days NUMERIC(6,2) NOT NULL CHECK (worked_days >= 0),
    base_salary_cop NUMERIC(14,2) NOT NULL DEFAULT 0,
    variable_avg_cop NUMERIC(14,2) NOT NULL DEFAULT 0,
    transport_allowance_cop NUMERIC(14,2) NOT NULL DEFAULT 0,
    prestacional_base_cop NUMERIC(14,2) NOT NULL DEFAULT 0,
    pending_salary_cop NUMERIC(14,2) NOT NULL DEFAULT 0,
    cesantias_cop NUMERIC(14,2) NOT NULL DEFAULT 0,
    cesantias_interest_cop NUMERIC(14,2) NOT NULL DEFAULT 0,
    prima_cop NUMERIC(14,2) NOT NULL DEFAULT 0,
    vacation_cop NUMERIC(14,2) NOT NULL DEFAULT 0,
    vacation_days_settled NUMERIC(6,2) NOT NULL DEFAULT 0,
    indemnity_cop NUMERIC(14,2) NOT NULL DEFAULT 0,
    termination_cause TEXT CHECK (termination_cause IS NULL OR termination_cause IN (
        'renuncia',
        'justa_causa',
        'sin_justa_causa',
        'mutuo_acuerdo',
        'fin_aprendizaje'
    )),
    gross_total_cop NUMERIC(14,2) NOT NULL DEFAULT 0,
    deductions_loans_cop NUMERIC(14,2) NOT NULL DEFAULT 0,
    deductions_store_web_cop NUMERIC(14,2) NOT NULL DEFAULT 0,
    deductions_segundas_cop NUMERIC(14,2) NOT NULL DEFAULT 0,
    deductions_rnc_cop NUMERIC(14,2) NOT NULL DEFAULT 0,
    deductions_crates_cop NUMERIC(14,2) NOT NULL DEFAULT 0,
    deductions_statutory_cop NUMERIC(14,2) NOT NULL DEFAULT 0,
    deductions_other_cop NUMERIC(14,2) NOT NULL DEFAULT 0,
    deductions_total_cop NUMERIC(14,2) NOT NULL DEFAULT 0,
    net_payable_cop NUMERIC(14,2) NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'closed', 'voided')),
    employment_history_id UUID REFERENCES public.hr_employment_history(id),
    wo_batch_id UUID REFERENCES public.hr_payroll_wo_batches(id),
    document_id UUID REFERENCES public.hr_documents(id),
    params_snapshot JSONB,
    void_reason TEXT,
    voided_at TIMESTAMPTZ,
    voided_by UUID,
    created_by UUID NOT NULL,
    closed_by UUID,
    closed_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK (period_end >= period_start)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_hr_settlements_active_unique
    ON public.hr_settlements (collaborator_id, settlement_type, period_start, period_end)
    WHERE status <> 'voided';

CREATE INDEX IF NOT EXISTS idx_hr_settlements_collab_status
    ON public.hr_settlements (collaborator_id, status);

CREATE INDEX IF NOT EXISTS idx_hr_settlements_wo_batch
    ON public.hr_settlements (wo_batch_id)
    WHERE wo_batch_id IS NOT NULL;

ALTER TABLE public.hr_settlements ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "HR settlements select" ON public.hr_settlements;
CREATE POLICY "HR settlements select"
ON public.hr_settlements FOR SELECT
TO authenticated
USING (
    public.is_super_admin(auth.uid())
    OR public.has_hierarchical_permission(auth.uid(), 'admin.hr.manager')
    OR public.has_hierarchical_permission(auth.uid(), 'admin.hr.auditor')
);

CREATE OR REPLACE FUNCTION public.validate_hr_settlement_document()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_doc_collab UUID;
    v_doc_type TEXT;
BEGIN
    IF NEW.document_id IS NULL THEN
        RETURN NEW;
    END IF;

    SELECT collaborator_id, doc_type
    INTO v_doc_collab, v_doc_type
    FROM public.hr_documents
    WHERE id = NEW.document_id;

    IF NOT FOUND OR v_doc_collab <> NEW.collaborator_id OR v_doc_type <> 'final_settlement' THEN
        RAISE EXCEPTION 'document_id en hr_settlements debe pertenecer al mismo colaborador y ser doc_type = final_settlement.' USING ERRCODE = '23514';
    END IF;

    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_validate_hr_settlement_document ON public.hr_settlements;
CREATE TRIGGER trg_validate_hr_settlement_document
BEFORE INSERT OR UPDATE ON public.hr_settlements
FOR EACH ROW EXECUTE FUNCTION public.validate_hr_settlement_document();

DROP TRIGGER IF EXISTS trg_audit_hr_settlements ON public.hr_settlements;
CREATE TRIGGER trg_audit_hr_settlements
AFTER INSERT OR UPDATE OR DELETE ON public.hr_settlements
FOR EACH ROW EXECUTE FUNCTION public.proc_log_audit();

-- Trazabilidad atómica de reversión de préstamos y RNC liquidados en terminación
ALTER TABLE public.hr_loan_installments
    ADD COLUMN IF NOT EXISTS applied_settlement_id UUID REFERENCES public.hr_settlements(id);

CREATE INDEX IF NOT EXISTS idx_hr_loan_installments_settlement
    ON public.hr_loan_installments (applied_settlement_id)
    WHERE applied_settlement_id IS NOT NULL;

ALTER TABLE public.hr_rnc_deductions
    ADD COLUMN IF NOT EXISTS applied_settlement_id UUID REFERENCES public.hr_settlements(id);

CREATE INDEX IF NOT EXISTS idx_hr_rnc_deductions_settlement
    ON public.hr_rnc_deductions (applied_settlement_id)
    WHERE applied_settlement_id IS NOT NULL;

ALTER TABLE public.inventory_movements
    ADD COLUMN IF NOT EXISTS applied_settlement_id UUID REFERENCES public.hr_settlements(id);

CREATE INDEX IF NOT EXISTS idx_inventory_movements_settlement
    ON public.inventory_movements (applied_settlement_id)
    WHERE applied_settlement_id IS NOT NULL;

ALTER TABLE public.hr_segundas_sales
    ADD COLUMN IF NOT EXISTS applied_period_id UUID REFERENCES public.payroll_periods(id),
    ADD COLUMN IF NOT EXISTS applied_settlement_id UUID REFERENCES public.hr_settlements(id);

CREATE INDEX IF NOT EXISTS idx_hr_segundas_sales_period
    ON public.hr_segundas_sales (applied_period_id)
    WHERE applied_period_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_hr_segundas_sales_settlement
    ON public.hr_segundas_sales (applied_settlement_id)
    WHERE applied_settlement_id IS NOT NULL;

-- ============================================================================
-- 3. SEGUNDO: public.hr_vacation_ledger (Libro de Saldos & Control de Vacaciones)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.hr_vacation_ledger (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    collaborator_id UUID NOT NULL REFERENCES public.collaborators(id),
    entry_type TEXT NOT NULL CHECK (entry_type IN (
        'opening_balance',
        'taken',
        'compensated',
        'adjustment',
        'termination_payout'
    )),
    direction TEXT NOT NULL CHECK (direction IN ('credit', 'debit')),
    start_date DATE,
    end_date DATE,
    business_days NUMERIC(6,2) NOT NULL CHECK (business_days > 0),
    calendar_days SMALLINT CHECK (calendar_days IS NULL OR calendar_days >= 0),
    amount_cop NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (amount_cop >= 0),
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN (
        'pending',
        'approved',
        'applied',
        'rejected',
        'voided'
    )),
    novelty_id UUID REFERENCES public.hr_novelties(id),
    settlement_id UUID REFERENCES public.hr_settlements(id),
    applied_period_id UUID REFERENCES public.payroll_periods(id),
    document_id UUID REFERENCES public.hr_documents(id),
    notes TEXT,
    void_reason TEXT,
    voided_at TIMESTAMPTZ,
    voided_by UUID,
    created_by UUID NOT NULL,
    approved_by UUID,
    approved_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK (end_date IS NULL OR start_date IS NULL OR end_date >= start_date)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_hr_vacation_opening_once
    ON public.hr_vacation_ledger (collaborator_id)
    WHERE entry_type = 'opening_balance' AND status <> 'voided';

CREATE INDEX IF NOT EXISTS idx_hr_vacation_ledger_collab_status
    ON public.hr_vacation_ledger (collaborator_id, status);

CREATE INDEX IF NOT EXISTS idx_hr_vacation_ledger_settlement
    ON public.hr_vacation_ledger (settlement_id)
    WHERE settlement_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_hr_vacation_ledger_period
    ON public.hr_vacation_ledger (applied_period_id)
    WHERE applied_period_id IS NOT NULL;

ALTER TABLE public.hr_vacation_ledger ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "HR vacation ledger select" ON public.hr_vacation_ledger;
CREATE POLICY "HR vacation ledger select"
ON public.hr_vacation_ledger FOR SELECT
TO authenticated
USING (
    public.is_super_admin(auth.uid())
    OR public.has_hierarchical_permission(auth.uid(), 'admin.hr.manager')
    OR public.has_hierarchical_permission(auth.uid(), 'admin.hr.assistant')
    OR public.has_hierarchical_permission(auth.uid(), 'admin.hr.auditor')
);

CREATE OR REPLACE FUNCTION public.validate_hr_vacation_document()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_doc_collab UUID;
    v_doc_type TEXT;
BEGIN
    IF NEW.document_id IS NULL THEN
        RETURN NEW;
    END IF;

    SELECT collaborator_id, doc_type
    INTO v_doc_collab, v_doc_type
    FROM public.hr_documents
    WHERE id = NEW.document_id;

    IF NOT FOUND OR v_doc_collab <> NEW.collaborator_id OR v_doc_type <> 'vacation_notice' THEN
        RAISE EXCEPTION 'document_id en hr_vacation_ledger debe pertenecer al mismo colaborador y ser doc_type = vacation_notice.' USING ERRCODE = '23514';
    END IF;

    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_validate_hr_vacation_document ON public.hr_vacation_ledger;
CREATE TRIGGER trg_validate_hr_vacation_document
BEFORE INSERT OR UPDATE ON public.hr_vacation_ledger
FOR EACH ROW EXECUTE FUNCTION public.validate_hr_vacation_document();

DROP TRIGGER IF EXISTS trg_audit_hr_vacation_ledger ON public.hr_vacation_ledger;
CREATE TRIGGER trg_audit_hr_vacation_ledger
AFTER INSERT OR UPDATE OR DELETE ON public.hr_vacation_ledger
FOR EACH ROW EXECUTE FUNCTION public.proc_log_audit();

-- ============================================================================
-- 4. TERCERO: Backfill idempotente de collaborators.vacation_opening_balance_days
-- ============================================================================
DO $$
DECLARE
    v_actor_id UUID;
BEGIN
    SELECT id INTO v_actor_id
    FROM public.profiles
    WHERE role IN ('sys_admin', 'admin')
    ORDER BY created_at ASC
    LIMIT 1;

    v_actor_id := COALESCE(v_actor_id, '00000000-0000-0000-0000-000000000000'::uuid);

    INSERT INTO public.hr_vacation_ledger (
        collaborator_id,
        entry_type,
        direction,
        business_days,
        calendar_days,
        amount_cop,
        status,
        notes,
        created_by,
        approved_by,
        approved_at
    )
    SELECT
        c.id,
        'opening_balance',
        'credit',
        c.vacation_opening_balance_days,
        NULL,
        0,
        'applied',
        'Saldo inicial migrado Día Cero (Ola 5)',
        v_actor_id,
        v_actor_id,
        now()
    FROM public.collaborators c
    WHERE COALESCE(c.vacation_opening_balance_days, 0) > 0
      AND NOT EXISTS (
          SELECT 1
          FROM public.hr_vacation_ledger v
          WHERE v.collaborator_id = c.id
            AND v.entry_type = 'opening_balance'
            AND v.status <> 'voided'
      )
    ON CONFLICT DO NOTHING;
END $$;
