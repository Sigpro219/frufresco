-- ============================================================================
-- Escenario 695 — Ola 4: Motor CST/SENA/UGPP, Golden Print, 3 Planos Bancarios,
-- World Office PUC & Parámetros de Nómina
-- Migración 14 dígitos, Expand-Only, 100% idempotente.
-- ============================================================================

-- 1. Expansión Expand-Only de public.payroll_payslips (27 columnas nuevas)
ALTER TABLE public.payroll_payslips
    ADD COLUMN IF NOT EXISTS contract_type TEXT,
    ADD COLUMN IF NOT EXISTS apprenticeship_stage TEXT,
    ADD COLUMN IF NOT EXISTS cost_center TEXT,
    ADD COLUMN IF NOT EXISTS surcharges_amount NUMERIC(14,2) NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS vacation_compensated_amount NUMERIC(14,2) NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS mobility_allowance_amount NUMERIC(14,2) NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS overtime_excess_bonus_amount NUMERIC(14,2) NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS non_salaried_bonuses_amount NUMERIC(14,2) NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS ugpp_non_salaried_pct NUMERIC(6,2) NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS ugpp_excess_40_cop NUMERIC(14,2) NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS ugpp_include_excess_in_ibc BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN IF NOT EXISTS fsp_deduction NUMERIC(14,2) NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS web_store_deduction_amount NUMERIC(14,2) NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS segundas_deduction_amount NUMERIC(14,2) NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS rnc_deduction_amount NUMERIC(14,2) NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS employer_health_cop NUMERIC(14,2) NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS employer_pension_cop NUMERIC(14,2) NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS employer_arl_cop NUMERIC(14,2) NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS employer_ccf_cop NUMERIC(14,2) NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS employer_sena_cop NUMERIC(14,2) NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS employer_icbf_cop NUMERIC(14,2) NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS provision_prima_cop NUMERIC(14,2) NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS provision_cesantias_cop NUMERIC(14,2) NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS provision_int_cesantias_cop NUMERIC(14,2) NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS provision_vacations_cop NUMERIC(14,2) NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS min_net_pay_protected_cop NUMERIC(14,2) NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS net_pay_violation BOOLEAN NOT NULL DEFAULT FALSE;

-- 2. public.hr_payroll_wo_batches & public.hr_payroll_wo_entries
CREATE TABLE IF NOT EXISTS public.hr_payroll_wo_batches (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    source_type TEXT NOT NULL CHECK (source_type IN ('payroll_period', 'settlement')),
    period_id UUID REFERENCES public.payroll_periods(id),
    settlement_batch_key TEXT,
    doc_type TEXT NOT NULL DEFAULT 'CC',
    prefix TEXT NOT NULL DEFAULT 'NOM',
    consecutive INT NOT NULL,
    batch_date DATE NOT NULL,
    total_debit NUMERIC(16,2) NOT NULL CHECK (total_debit >= 0),
    total_credit NUMERIC(16,2) NOT NULL CHECK (total_credit = total_debit),
    status TEXT NOT NULL DEFAULT 'generated' CHECK (status IN ('generated', 'exported', 'superseded')),
    exported_at TIMESTAMPTZ,
    exported_by UUID,
    created_by UUID NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK (
        (source_type = 'payroll_period' AND period_id IS NOT NULL AND settlement_batch_key IS NULL)
        OR (source_type = 'settlement' AND settlement_batch_key IS NOT NULL AND period_id IS NULL)
    )
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_hr_wo_batches_active_period
    ON public.hr_payroll_wo_batches (period_id)
    WHERE period_id IS NOT NULL AND status <> 'superseded';

CREATE UNIQUE INDEX IF NOT EXISTS idx_hr_wo_batches_active_settlement
    ON public.hr_payroll_wo_batches (settlement_batch_key)
    WHERE settlement_batch_key IS NOT NULL AND status <> 'superseded';

ALTER TABLE public.hr_payroll_wo_batches ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "HR wo batches select" ON public.hr_payroll_wo_batches;
CREATE POLICY "HR wo batches select"
ON public.hr_payroll_wo_batches FOR SELECT
TO authenticated
USING (
    public.is_super_admin(auth.uid())
    OR public.has_hierarchical_permission(auth.uid(), 'admin.hr.manager')
    OR public.has_hierarchical_permission(auth.uid(), 'admin.hr.auditor')
    OR public.has_hierarchical_permission(auth.uid(), 'admin.procurement.export')
);

CREATE TABLE IF NOT EXISTS public.hr_payroll_wo_entries (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    batch_id UUID NOT NULL REFERENCES public.hr_payroll_wo_batches(id) ON DELETE CASCADE,
    line_number INT NOT NULL,
    puc_account TEXT NOT NULL,
    third_party_document TEXT NOT NULL,
    third_party_name TEXT NOT NULL,
    cost_center TEXT,
    concept_code TEXT NOT NULL,
    note TEXT NOT NULL,
    debit_cop NUMERIC(14,2) NOT NULL DEFAULT 0,
    credit_cop NUMERIC(14,2) NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_hr_wo_entries_batch_line
    ON public.hr_payroll_wo_entries (batch_id, line_number);

ALTER TABLE public.hr_payroll_wo_entries ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "HR wo entries select" ON public.hr_payroll_wo_entries;
CREATE POLICY "HR wo entries select"
ON public.hr_payroll_wo_entries FOR SELECT
TO authenticated
USING (
    public.is_super_admin(auth.uid())
    OR public.has_hierarchical_permission(auth.uid(), 'admin.hr.manager')
    OR public.has_hierarchical_permission(auth.uid(), 'admin.hr.auditor')
    OR public.has_hierarchical_permission(auth.uid(), 'admin.procurement.export')
);

-- 3. public.hr_wo_account_map + Semilla NIIF Colombia (5105xx ADMIN / 5205xx ALL)
CREATE TABLE IF NOT EXISTS public.hr_wo_account_map (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    concept_code TEXT NOT NULL,
    concept_label TEXT NOT NULL,
    cost_center_scope TEXT NOT NULL DEFAULT 'ALL' CHECK (cost_center_scope IN ('ALL', 'OPERACIONES', 'ADMIN', 'COMERCIAL')),
    puc_account TEXT NOT NULL,
    entry_type TEXT NOT NULL CHECK (entry_type IN ('debit', 'credit')),
    third_party_mode TEXT NOT NULL CHECK (third_party_mode IN ('collaborator', 'company', 'entity_eps', 'entity_afp', 'entity_arl', 'entity_ccf', 'entity_cesantias')),
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    updated_by UUID,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (concept_code, cost_center_scope)
);

ALTER TABLE public.hr_wo_account_map ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "HR wo account map select" ON public.hr_wo_account_map;
CREATE POLICY "HR wo account map select"
ON public.hr_wo_account_map FOR SELECT
TO authenticated
USING (
    public.is_super_admin(auth.uid())
    OR public.has_hierarchical_permission(auth.uid(), 'admin.hr.manager')
    OR public.has_hierarchical_permission(auth.uid(), 'admin.hr.auditor')
    OR public.has_hierarchical_permission(auth.uid(), 'admin.procurement.export')
);

INSERT INTO public.hr_wo_account_map (concept_code, concept_label, cost_center_scope, puc_account, entry_type, third_party_mode) VALUES
    -- Débitos OPERACIONES/ALL (5205xx)
    ('SALARIO_BASE', 'Salario Base Quincena', 'ALL', '520506', 'debit', 'collaborator'),
    ('AUX_TRANSPORTE', 'Auxilio de Transporte', 'ALL', '520527', 'debit', 'collaborator'),
    ('HORAS_EXTRAS', 'Horas Extras Salariales', 'ALL', '520515', 'debit', 'collaborator'),
    ('RECARGOS_NOCT_DOM', 'Recargos Nocturnos/Dominicales', 'ALL', '520518', 'debit', 'collaborator'),
    ('INCAPACIDADES', 'Incapacidades y Licencias', 'ALL', '520524', 'debit', 'collaborator'),
    ('VACACIONES_COMPENSADAS', 'Vacaciones Compensadas Art. 189', 'ALL', '520539', 'debit', 'collaborator'),
    ('BONOS_SALARIALES', 'Bonificaciones Salariales', 'ALL', '520548', 'debit', 'collaborator'),
    ('BONO_MOVILIDAD', 'Bono de Movilidad No Salarial', 'ALL', '520551', 'debit', 'collaborator'),
    ('BONO_EXCESO_EXTRAS', 'Bono Exceso > 24h Extras', 'ALL', '520554', 'debit', 'collaborator'),
    ('BONOS_NO_SALARIALES', 'Bonificaciones No Salariales', 'ALL', '520557', 'debit', 'collaborator'),
    ('APOYO_SENA', 'Apoyo Sostenimiento SENA', 'ALL', '520560', 'debit', 'collaborator'),
    ('GASTO_INDEMNIZACION', 'Indemnización Terminación Contrato', 'ALL', '520566', 'debit', 'collaborator'),
    ('APORTE_SALUD_EMP', 'Aporte Patronal Salud', 'ALL', '520569', 'debit', 'entity_eps'),
    ('APORTE_PENSION_EMP', 'Aporte Patronal Pensión', 'ALL', '520570', 'debit', 'entity_afp'),
    ('APORTE_ARL_EMP', 'Aporte Patronal ARL', 'ALL', '520568', 'debit', 'entity_arl'),
    ('APORTE_CCF_EMP', 'Aporte Patronal CCF', 'ALL', '520572', 'debit', 'entity_ccf'),
    ('APORTE_SENA_EMP', 'Aporte Parafiscal SENA (2%)', 'ALL', '520575', 'debit', 'company'),
    ('APORTE_ICBF_EMP', 'Aporte Parafiscal ICBF (3%)', 'ALL', '520578', 'debit', 'company'),
    ('PROV_PRIMA', 'Provisión Prima de Servicios', 'ALL', '520536', 'debit', 'collaborator'),
    ('PROV_CESANTIAS', 'Provisión Cesantías', 'ALL', '520530', 'debit', 'collaborator'),
    ('PROV_INT_CESANTIAS', 'Provisión Intereses Cesantías', 'ALL', '520533', 'debit', 'collaborator'),
    ('PROV_VACACIONES', 'Provisión Vacaciones', 'ALL', '520539', 'debit', 'collaborator'),
    -- Débitos ADMIN (5105xx)
    ('SALARIO_BASE', 'Salario Base Quincena (Admin)', 'ADMIN', '510506', 'debit', 'collaborator'),
    ('AUX_TRANSPORTE', 'Auxilio de Transporte (Admin)', 'ADMIN', '510527', 'debit', 'collaborator'),
    ('HORAS_EXTRAS', 'Horas Extras Salariales (Admin)', 'ADMIN', '510515', 'debit', 'collaborator'),
    ('RECARGOS_NOCT_DOM', 'Recargos Nocturnos/Dom (Admin)', 'ADMIN', '510518', 'debit', 'collaborator'),
    ('INCAPACIDADES', 'Incapacidades (Admin)', 'ADMIN', '510524', 'debit', 'collaborator'),
    ('VACACIONES_COMPENSADAS', 'Vacaciones Compensadas (Admin)', 'ADMIN', '510539', 'debit', 'collaborator'),
    ('BONOS_SALARIALES', 'Bonos Salariales (Admin)', 'ADMIN', '510548', 'debit', 'collaborator'),
    ('BONO_MOVILIDAD', 'Bono Movilidad (Admin)', 'ADMIN', '510551', 'debit', 'collaborator'),
    ('BONO_EXCESO_EXTRAS', 'Bono Exceso > 24h (Admin)', 'ADMIN', '510554', 'debit', 'collaborator'),
    ('BONOS_NO_SALARIALES', 'Bonos No Salariales (Admin)', 'ADMIN', '510557', 'debit', 'collaborator'),
    ('APOYO_SENA', 'Apoyo SENA (Admin)', 'ADMIN', '510560', 'debit', 'collaborator'),
    ('GASTO_INDEMNIZACION', 'Indemnización (Admin)', 'ADMIN', '510566', 'debit', 'collaborator'),
    ('APORTE_SALUD_EMP', 'Aporte Salud Emp (Admin)', 'ADMIN', '510569', 'debit', 'entity_eps'),
    ('APORTE_PENSION_EMP', 'Aporte Pensión Emp (Admin)', 'ADMIN', '510570', 'debit', 'entity_afp'),
    ('APORTE_ARL_EMP', 'Aporte ARL Emp (Admin)', 'ADMIN', '510568', 'debit', 'entity_arl'),
    ('APORTE_CCF_EMP', 'Aporte CCF Emp (Admin)', 'ADMIN', '510572', 'debit', 'entity_ccf'),
    ('APORTE_SENA_EMP', 'Aporte SENA Emp (Admin)', 'ADMIN', '510575', 'debit', 'company'),
    ('APORTE_ICBF_EMP', 'Aporte ICBF Emp (Admin)', 'ADMIN', '510578', 'debit', 'company'),
    ('PROV_PRIMA', 'Provisión Prima (Admin)', 'ADMIN', '510536', 'debit', 'collaborator'),
    ('PROV_CESANTIAS', 'Provisión Cesantías (Admin)', 'ADMIN', '510530', 'debit', 'collaborator'),
    ('PROV_INT_CESANTIAS', 'Provisión Int. Cesantías (Admin)', 'ADMIN', '510533', 'debit', 'collaborator'),
    ('PROV_VACACIONES', 'Provisión Vacaciones (Admin)', 'ADMIN', '510539', 'debit', 'collaborator'),
    -- Créditos (ALL)
    ('RET_SALUD_EMP', 'Retención Salud Empleado', 'ALL', '237005', 'credit', 'entity_eps'),
    ('RET_PENSION_EMP', 'Retención Pensión Empleado', 'ALL', '238030', 'credit', 'entity_afp'),
    ('RET_FSP_EMP', 'Retención Fondo Solidaridad Pensional', 'ALL', '238035', 'credit', 'entity_afp'),
    ('CXC_TIENDA_WEB', 'CxC Tienda Web Columna N', 'ALL', '136510', 'credit', 'collaborator'),
    ('CXC_TIENDA_SEGUNDAS', 'CxC Tienda Interna Segundas', 'ALL', '136512', 'credit', 'collaborator'),
    ('CXC_PRESTAMOS', 'CxC Préstamos Trabajadores', 'ALL', '136515', 'credit', 'collaborator'),
    ('CXC_ADELANTOS', 'CxC Adelantos de Nómina', 'ALL', '136518', 'credit', 'collaborator'),
    ('CXC_RNC', 'CxC Cobros RNC / PQRS', 'ALL', '136520', 'credit', 'collaborator'),
    ('CXC_CANASTILLAS', 'CxC Canastillas', 'ALL', '136525', 'credit', 'collaborator'),
    ('OTROS_DESCUENTOS', 'Otros Descuentos Autorizados', 'ALL', '237095', 'credit', 'collaborator'),
    ('SALARIOS_POR_PAGAR', 'Salarios por Pagar', 'ALL', '250505', 'credit', 'collaborator'),
    ('LIQUIDACIONES_POR_PAGAR', 'Liquidaciones por Pagar', 'ALL', '250510', 'credit', 'collaborator'),
    ('PASIVO_SALUD_EMP', 'Pasivo Salud Patronal', 'ALL', '237006', 'credit', 'entity_eps'),
    ('PASIVO_PENSION_EMP', 'Pasivo Pensión Patronal', 'ALL', '238031', 'credit', 'entity_afp'),
    ('PASIVO_ARL_EMP', 'Pasivo ARL Patronal', 'ALL', '237010', 'credit', 'entity_arl'),
    ('PASIVO_CCF_EMP', 'Pasivo CCF Patronal', 'ALL', '237015', 'credit', 'entity_ccf'),
    ('PASIVO_SENA_EMP', 'Pasivo SENA Patronal', 'ALL', '237020', 'credit', 'company'),
    ('PASIVO_ICBF_EMP', 'Pasivo ICBF Patronal', 'ALL', '237025', 'credit', 'company'),
    ('PASIVO_PRIMA', 'Pasivo Prima Consolidada', 'ALL', '252005', 'credit', 'collaborator'),
    ('PASIVO_CESANTIAS', 'Pasivo Cesantías Consolidadas', 'ALL', '251005', 'credit', 'entity_cesantias'),
    ('PASIVO_INT_CESANTIAS', 'Pasivo Intereses Cesantías', 'ALL', '251505', 'credit', 'collaborator'),
    ('PASIVO_VACACIONES', 'Pasivo Vacaciones Consolidadas', 'ALL', '252505', 'credit', 'collaborator')
ON CONFLICT (concept_code, cost_center_scope) DO NOTHING;

-- 4. Semilla completa app_settings para Nómina, Membrete, World Office y Bancos (ON CONFLICT DO NOTHING)
INSERT INTO public.app_settings (key, value, description) VALUES
    ('hr_payroll_smlv', '1750905', 'Salario Mínimo Legal Vigente (COP)'),
    ('hr_payroll_transport_allowance', '249095', 'Auxilio de Transporte Mensual (COP)'),
    ('hr_payroll_health_employee_pct', '4', 'Aporte Salud empleado (%)'),
    ('hr_payroll_pension_employee_pct', '4', 'Aporte Pensión empleado (%)'),
    ('hr_payroll_sena_lectiva_pct', '50', 'Apoyo SENA etapa lectiva (% SMLV)'),
    ('hr_payroll_sena_practica_pct', '100', 'Apoyo SENA etapa práctica (% SMLV)'),
    ('hr_payroll_sena_employer_health_pct', '12.5', 'Salud empleador aprendiz SENA (%)'),
    ('hr_payroll_ley1607_exonerated', 'true', 'Exoneración Art. 114-1 E.T. (< 10 SMLV)'),
    ('hr_payroll_eps_days1_2_pct', '66.67', 'Porcentaje incapacidad EPS días 1-2'),
    ('hr_payroll_employer_health_pct', '8.5', 'Aporte patronal Salud (%)'),
    ('hr_payroll_employer_pension_pct', '12', 'Aporte patronal Pensión (%)'),
    ('hr_payroll_ccf_pct', '4', 'Aporte CCF (%)'),
    ('hr_payroll_sena_parafiscal_pct', '2', 'Aporte SENA (%)'),
    ('hr_payroll_icbf_parafiscal_pct', '3', 'Aporte ICBF (%)'),
    ('hr_payroll_arl_rates_json', '{"1":0.522,"2":1.044,"3":2.436,"4":4.35,"5":6.96}', 'Tarifas ARL clases 1-5'),
    ('hr_payroll_prima_pct', '8.33', 'Provisión Prima (%)'),
    ('hr_payroll_cesantias_pct', '8.33', 'Provisión Cesantías (%)'),
    ('hr_payroll_int_cesantias_pct', '1', 'Provisión Intereses Cesantías (%)'),
    ('hr_payroll_vacations_pct', '4.17', 'Provisión Vacaciones (%)'),
    ('hr_payroll_weekly_legal_hours', '44', 'Jornada máxima semanal legal'),
    ('hr_payroll_monthly_hours_divisor', '220', 'Divisor horas mensuales para valor hora'),
    ('hr_payroll_night_start_hour', '19', 'Hora inicio jornada nocturna'),
    ('hr_payroll_sunday_surcharge_pct', '80', 'Recargo dominical/festivo (%)'),
    ('hr_payroll_mult_hed', '1.25', 'Multiplicador HED'),
    ('hr_payroll_mult_hen', '1.75', 'Multiplicador HEN'),
    ('hr_payroll_mult_rn', '0.35', 'Multiplicador RN'),
    ('hr_payroll_overtime_cap_fortnight', '24', 'Tope horas extras salariales quincena'),
    ('hr_payroll_overtime_excess_rate_mode', 'same_overtime_rate', 'Modo tarifa exceso > 24h'),
    ('hr_payroll_overtime_excess_fixed_cop', '0', 'Tarifa fija exceso > 24h (si aplica)'),
    ('hr_payroll_purchase_cap_pct', '30', 'Tope cupo compras nómina (%)'),
    ('hr_payroll_min_net_pay_mode', 'pct', 'Modo mínimo neto protegido (pct | cop)'),
    ('hr_payroll_min_net_pay_value', '50', 'Valor mínimo neto protegido'),
    ('hr_payroll_pila_operator', 'soi', 'Operador PILA'),
    ('hr_payroll_pila_email', '', 'Correo aportante PILA'),
    ('hr_payroll_pila_dane_dept', '11', 'Código DANE departamento'),
    ('hr_payroll_pila_dane_city', '001', 'Código DANE municipio'),
    ('hr_payroll_pila_aportante_class', 'A', 'Clase aportante PILA'),
    ('hr_payroll_pila_legal_nature', '2', 'Naturaleza jurídica PILA'),
    ('hr_payroll_pila_branch_code', '', 'Código sucursal PILA'),
    ('hr_payroll_pila_arl_code', '', 'Código ARL PILA'),
    ('hr_payroll_cutover_date', '2026-12-29', 'Fecha de corte oficial nómina'),
    ('hr_payroll_company_name', 'INVESTMENTS CORTES SAS', 'Razón social empleador'),
    ('hr_payroll_company_nit', '901393217-5', 'NIT empleador'),
    ('hr_payroll_company_phone', '313 398 9069', 'Teléfono empleador'),
    ('hr_payroll_company_address', '', 'Dirección empleador'),
    ('hr_payroll_company_logo_url', '', 'URL logo membrete nómina'),
    ('hr_payroll_wo_doc_type', 'CC', 'Tipo documento World Office'),
    ('hr_payroll_wo_prefix', 'NOM', 'Prefijo World Office'),
    ('hr_payroll_wo_next_consecutive', '1', 'Siguiente consecutivo World Office'),
    ('hr_payroll_payer_bank', 'bancolombia', 'Banco dispersor nómina'),
    ('hr_payroll_payer_account', '', 'Cuenta débito dispersión'),
    ('hr_payroll_payer_account_type', 'ahorros', 'Tipo cuenta dispersión'),
    ('hr_payroll_payer_bancolombia_agreement', '', 'Convenio Bancolombia PAB'),
    ('hr_payroll_payer_davivienda_agreement', '', 'Convenio Davivienda'),
    ('hr_payroll_payer_bogota_agreement', '', 'Convenio Banco de Bogotá')
ON CONFLICT (key) DO NOTHING;

-- 5. Triggers de auditoría Ola 4
DROP TRIGGER IF EXISTS trg_audit_hr_payroll_wo_batches ON public.hr_payroll_wo_batches;
CREATE TRIGGER trg_audit_hr_payroll_wo_batches
AFTER INSERT OR UPDATE OR DELETE ON public.hr_payroll_wo_batches
FOR EACH ROW EXECUTE FUNCTION public.proc_log_audit();

DROP TRIGGER IF EXISTS trg_audit_hr_payroll_wo_entries ON public.hr_payroll_wo_entries;
CREATE TRIGGER trg_audit_hr_payroll_wo_entries
AFTER INSERT OR UPDATE OR DELETE ON public.hr_payroll_wo_entries
FOR EACH ROW EXECUTE FUNCTION public.proc_log_audit();

DROP TRIGGER IF EXISTS trg_audit_hr_wo_account_map ON public.hr_wo_account_map;
CREATE TRIGGER trg_audit_hr_wo_account_map
AFTER INSERT OR UPDATE OR DELETE ON public.hr_wo_account_map
FOR EACH ROW EXECUTE FUNCTION public.proc_log_audit();
