-- Escenario 713: Ampliación de Conceptos de Deducciones de Nómina
-- (Adelantos de nómina, Faltantes de inventario, Faltantes en ruta + trazabilidad en liquidaciones)
-- Migración idempotente Expand-Only.

DO $$
DECLARE
    v_con_name TEXT;
BEGIN
    FOR v_con_name IN
        SELECT conname
        FROM pg_constraint
        WHERE conrelid = 'public.hr_novelties'::regclass
          AND contype = 'c'
          AND pg_get_constraintdef(oid) ILIKE '%novelty_type%'
    LOOP
        EXECUTE format('ALTER TABLE public.hr_novelties DROP CONSTRAINT IF EXISTS %I', v_con_name);
    END LOOP;

    ALTER TABLE public.hr_novelties
        ADD CONSTRAINT hr_novelties_novelty_type_check
        CHECK (novelty_type IN (
            'incapacity_eps',
            'incapacity_arl',
            'paid_leave',
            'unpaid_leave',
            'bereavement_leave',
            'maternity_paternity_leave',
            'unjustified_absence',
            'vacation',
            'salaried_bonus',
            'non_salaried_bonus',
            'other_deduction',
            'payroll_advance',
            'inventory_shortage_deduction',
            'route_shortage_deduction'
        ));
END $$;

ALTER TABLE public.hr_novelties
    ADD COLUMN IF NOT EXISTS applied_settlement_id UUID REFERENCES public.hr_settlements(id);

CREATE INDEX IF NOT EXISTS idx_hr_novelties_applied_settlement
    ON public.hr_novelties (applied_settlement_id)
    WHERE applied_settlement_id IS NOT NULL;

ALTER TABLE public.payroll_payslips
    ADD COLUMN IF NOT EXISTS inventory_shortage_deduction_amount NUMERIC(14,2) NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS route_shortage_deduction_amount NUMERIC(14,2) NOT NULL DEFAULT 0;

INSERT INTO public.hr_wo_account_map (concept_code, concept_label, cost_center_scope, puc_account, entry_type, third_party_mode)
VALUES
    ('CXC_FALTANTE_INVENTARIO', 'CxC Faltantes de Inventario', 'ALL', '136522', 'credit', 'collaborator'),
    ('CXC_FALTANTE_RUTA', 'CxC Faltantes en Ruta', 'ALL', '136524', 'credit', 'collaborator')
ON CONFLICT (concept_code, cost_center_scope) DO NOTHING;
