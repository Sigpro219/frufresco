-- ============================================================================
-- Escenario 695 — Ola 3: Biometría Facial PWA, Turnos, Festivos 2026-2027,
-- Horas Extras, Novedades, Préstamos y Cobros RNC/PQRS
-- Migración 14 dígitos, Expand-Only, 100% idempotente.
-- ============================================================================

-- 1. public.hr_biometric_templates + Compuerta Ley 1581
CREATE TABLE IF NOT EXISTS public.hr_biometric_templates (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    collaborator_id UUID NOT NULL UNIQUE REFERENCES public.collaborators(id) ON DELETE CASCADE,
    model_version TEXT NOT NULL,
    embedding REAL[] NOT NULL CHECK (pg_catalog.array_length(embedding, 1) IN (128, 512, 1024)),
    consent_document_id UUID NOT NULL REFERENCES public.hr_documents(id),
    enrolled_by UUID NOT NULL,
    enrolled_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    revoked_at TIMESTAMPTZ,
    is_active BOOLEAN NOT NULL DEFAULT TRUE
);

ALTER TABLE public.hr_biometric_templates ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "HR biometric templates select" ON public.hr_biometric_templates;
CREATE POLICY "HR biometric templates select"
ON public.hr_biometric_templates FOR SELECT
TO authenticated
USING (
    public.is_super_admin(auth.uid())
    OR public.has_hierarchical_permission(auth.uid(), 'admin.hr.manager')
    OR public.has_hierarchical_permission(auth.uid(), 'admin.hr.assistant')
    OR public.has_hierarchical_permission(auth.uid(), 'admin.hr.auditor')
);

CREATE OR REPLACE FUNCTION public.validate_hr_biometric_consent_1581()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_doc_collab UUID;
    v_doc_type TEXT;
    v_is_current BOOLEAN;
BEGIN
    SELECT collaborator_id, doc_type, is_current
    INTO v_doc_collab, v_doc_type, v_is_current
    FROM public.hr_documents
    WHERE id = NEW.consent_document_id;

    IF NOT FOUND
       OR v_doc_collab <> NEW.collaborator_id
       OR v_doc_type <> 'biometric_consent_1581'
       OR v_is_current IS NOT TRUE THEN
        RAISE EXCEPTION 'Ley 1581: consent_document_id debe pertenecer al mismo colaborador, ser doc_type = biometric_consent_1581 y estar vigente (is_current = true).' USING ERRCODE = '23514';
    END IF;

    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_validate_hr_biometric_consent_1581 ON public.hr_biometric_templates;
CREATE TRIGGER trg_validate_hr_biometric_consent_1581
BEFORE INSERT OR UPDATE ON public.hr_biometric_templates
FOR EACH ROW EXECUTE FUNCTION public.validate_hr_biometric_consent_1581();

-- 2. public.hr_attendance_punches + Bucket Privado hr-biometrics-evidence
CREATE TABLE IF NOT EXISTS public.hr_attendance_punches (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    client_event_id UUID NOT NULL UNIQUE,
    collaborator_id UUID NOT NULL REFERENCES public.collaborators(id),
    work_date DATE NOT NULL,
    punch_type TEXT NOT NULL CHECK (punch_type IN ('clock_in', 'lunch_out', 'lunch_in', 'clock_out', 'break_out', 'break_in')),
    captured_at_client TIMESTAMPTZ NOT NULL,
    received_at_server TIMESTAMPTZ NOT NULL DEFAULT now(),
    effective_at TIMESTAMPTZ NOT NULL,
    clock_skew_seconds INT NOT NULL DEFAULT 0,
    method TEXT NOT NULL CHECK (method IN ('face_liveness', 'qr_fallback', 'doc_fallback', 'manual_hr')),
    match_score NUMERIC(5,4),
    liveness_score NUMERIC(5,4),
    evidence_photo_path TEXT,
    verification_status TEXT NOT NULL DEFAULT 'verified' CHECK (verification_status IN ('verified', 'pending_review', 'approved', 'rejected')),
    is_odd_unresolved BOOLEAN NOT NULL DEFAULT FALSE,
    manual_reason TEXT,
    reviewed_by UUID,
    reviewed_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_hr_attendance_punches_collab_date
    ON public.hr_attendance_punches (collaborator_id, work_date);

CREATE INDEX IF NOT EXISTS idx_hr_attendance_punches_odd_unresolved
    ON public.hr_attendance_punches (work_date)
    WHERE is_odd_unresolved = TRUE;

ALTER TABLE public.hr_attendance_punches ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "HR attendance punches select" ON public.hr_attendance_punches;
CREATE POLICY "HR attendance punches select"
ON public.hr_attendance_punches FOR SELECT
TO authenticated
USING (
    public.is_super_admin(auth.uid())
    OR public.has_hierarchical_permission(auth.uid(), 'admin.hr.manager')
    OR public.has_hierarchical_permission(auth.uid(), 'admin.hr.assistant')
    OR public.has_hierarchical_permission(auth.uid(), 'admin.hr.auditor')
);

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
    'hr-biometrics-evidence',
    'hr-biometrics-evidence',
    FALSE,
    81920,
    ARRAY['image/webp']
)
ON CONFLICT (id) DO UPDATE SET
    public = FALSE,
    file_size_limit = 81920,
    allowed_mime_types = ARRAY['image/webp'];

DROP POLICY IF EXISTS "HR biometrics evidence storage service role only" ON storage.objects;
CREATE POLICY "HR biometrics evidence storage service role only"
ON storage.objects
AS RESTRICTIVE
FOR ALL
TO anon, authenticated
USING (bucket_id <> 'hr-biometrics-evidence')
WITH CHECK (bucket_id <> 'hr-biometrics-evidence');

DROP POLICY IF EXISTS "HR documents storage service role only" ON storage.objects;
CREATE POLICY "HR documents storage service role only"
ON storage.objects
AS RESTRICTIVE
FOR ALL
TO anon, authenticated
USING (bucket_id <> 'hr-documents')
WITH CHECK (bucket_id <> 'hr-documents');

-- 3. public.hr_shifts (8 plantillas) + public.hr_shift_assignments + public.hr_colombia_holidays
CREATE TABLE IF NOT EXISTS public.hr_shifts (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    code TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    modality TEXT NOT NULL CHECK (modality IN ('madrugada', 'diurno', 'rotativo_24_7')),
    start_time TIME NOT NULL,
    end_time TIME NOT NULL,
    crosses_midnight BOOLEAN NOT NULL DEFAULT FALSE,
    break_minutes SMALLINT NOT NULL DEFAULT 30 CHECK (break_minutes >= 0 AND break_minutes <= 180),
    expected_work_minutes SMALLINT NOT NULL CHECK (expected_work_minutes > 0),
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.hr_shifts ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "HR shifts select" ON public.hr_shifts;
CREATE POLICY "HR shifts select"
ON public.hr_shifts FOR SELECT
TO authenticated
USING (
    public.is_super_admin(auth.uid())
    OR public.has_hierarchical_permission(auth.uid(), 'admin.hr.manager')
    OR public.has_hierarchical_permission(auth.uid(), 'admin.hr.assistant')
    OR public.has_hierarchical_permission(auth.uid(), 'admin.hr.auditor')
);

INSERT INTO public.hr_shifts (code, name, modality, start_time, end_time, crosses_midnight, break_minutes, expected_work_minutes) VALUES
    ('MADRUGADA_18_04', 'Planta Madrugada (18:00 - 04:00)', 'madrugada', '18:00', '04:00', TRUE, 30, 570),
    ('MADRUGADA_0030_10', 'Planta Madrugada (00:30 - 10:00)', 'madrugada', '00:30', '10:00', FALSE, 30, 540),
    ('MADRUGADA_01_11', 'Planta Madrugada (01:00 - 11:00)', 'madrugada', '01:00', '11:00', FALSE, 30, 570),
    ('MADRUGADA_03_13', 'Planta Madrugada (03:00 - 13:00)', 'madrugada', '03:00', '13:00', FALSE, 30, 570),
    ('ADMIN_DIURNO', 'Administrativo Diurno (08:00 - 17:00)', 'diurno', '08:00', '17:00', FALSE, 60, 480),
    ('ROT_T1_06_14', 'Rotativo 24/7 Turno 1 (06:00 - 14:00)', 'rotativo_24_7', '06:00', '14:00', FALSE, 30, 450),
    ('ROT_T2_14_22', 'Rotativo 24/7 Turno 2 (14:00 - 22:00)', 'rotativo_24_7', '14:00', '22:00', FALSE, 30, 450),
    ('ROT_T3_22_06', 'Rotativo 24/7 Turno 3 (22:00 - 06:00)', 'rotativo_24_7', '22:00', '06:00', TRUE, 30, 450)
ON CONFLICT (code) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.hr_shift_assignments (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    collaborator_id UUID NOT NULL REFERENCES public.collaborators(id) ON DELETE CASCADE,
    shift_id UUID NOT NULL REFERENCES public.hr_shifts(id),
    effective_from DATE NOT NULL,
    effective_to DATE,
    rest_days SMALLINT[] NOT NULL DEFAULT '{0}',
    assigned_by UUID NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK (effective_to IS NULL OR effective_to >= effective_from)
);

CREATE INDEX IF NOT EXISTS idx_hr_shift_assignments_collab_dates
    ON public.hr_shift_assignments (collaborator_id, effective_from DESC);

ALTER TABLE public.hr_shift_assignments ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "HR shift assignments select" ON public.hr_shift_assignments;
CREATE POLICY "HR shift assignments select"
ON public.hr_shift_assignments FOR SELECT
TO authenticated
USING (
    public.is_super_admin(auth.uid())
    OR public.has_hierarchical_permission(auth.uid(), 'admin.hr.manager')
    OR public.has_hierarchical_permission(auth.uid(), 'admin.hr.assistant')
    OR public.has_hierarchical_permission(auth.uid(), 'admin.hr.auditor')
);

CREATE TABLE IF NOT EXISTS public.hr_colombia_holidays (
    holiday_date DATE PRIMARY KEY,
    name TEXT NOT NULL
);

ALTER TABLE public.hr_colombia_holidays ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "HR colombia holidays select" ON public.hr_colombia_holidays;
CREATE POLICY "HR colombia holidays select"
ON public.hr_colombia_holidays FOR SELECT
TO authenticated
USING (
    public.is_staff(auth.uid())
);

-- Calendario Oficial de Festivos Colombia (Ley 51/1983 - Ley Emiliani) 2026 y 2027
INSERT INTO public.hr_colombia_holidays (holiday_date, name) VALUES
    ('2026-01-01', 'Año Nuevo'),
    ('2026-01-12', 'Día de los Reyes Magos'),
    ('2026-03-23', 'Día de San José'),
    ('2026-04-02', 'Jueves Santo'),
    ('2026-04-03', 'Viernes Santo'),
    ('2026-05-01', 'Día del Trabajo'),
    ('2026-05-18', 'Ascensión del Señor'),
    ('2026-06-08', 'Corpus Christi'),
    ('2026-06-15', 'Sagrado Corazón de Jesús'),
    ('2026-06-29', 'San Pedro y San Pablo'),
    ('2026-07-20', 'Día de la Independencia'),
    ('2026-08-07', 'Batalla de Boyacá'),
    ('2026-08-17', 'Asunción de la Virgen'),
    ('2026-10-12', 'Día de la Raza'),
    ('2026-11-02', 'Todos los Santos'),
    ('2026-11-16', 'Independencia de Cartagena'),
    ('2026-12-08', 'Inmaculada Concepción'),
    ('2026-12-25', 'Navidad'),
    ('2027-01-01', 'Año Nuevo'),
    ('2027-01-11', 'Día de los Reyes Magos'),
    ('2027-03-22', 'Día de San José'),
    ('2027-03-25', 'Jueves Santo'),
    ('2027-03-26', 'Viernes Santo'),
    ('2027-05-01', 'Día del Trabajo'),
    ('2027-05-10', 'Ascensión del Señor'),
    ('2027-05-31', 'Corpus Christi'),
    ('2027-06-07', 'Sagrado Corazón de Jesús'),
    ('2027-07-05', 'San Pedro y San Pablo'),
    ('2027-07-20', 'Día de la Independencia'),
    ('2027-08-07', 'Batalla de Boyacá'),
    ('2027-08-16', 'Asunción de la Virgen'),
    ('2027-10-18', 'Día de la Raza'),
    ('2027-11-01', 'Todos los Santos'),
    ('2027-11-15', 'Independencia de Cartagena'),
    ('2027-12-08', 'Inmaculada Concepción'),
    ('2027-12-25', 'Navidad')
ON CONFLICT (holiday_date) DO NOTHING;

-- 4. public.hr_overtime_records & public.hr_novelties
CREATE TABLE IF NOT EXISTS public.hr_overtime_records (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    collaborator_id UUID NOT NULL REFERENCES public.collaborators(id),
    work_date DATE NOT NULL,
    source_punch_ids UUID[] NOT NULL DEFAULT '{}',
    overtime_type TEXT NOT NULL CHECK (overtime_type IN ('HED', 'HEN', 'HEDF', 'HENF', 'RN', 'RDF', 'RNF')),
    minutes INT NOT NULL CHECK (minutes > 0),
    approval_status TEXT NOT NULL DEFAULT 'suggested' CHECK (approval_status IN ('suggested', 'approved', 'rejected')),
    approved_by UUID,
    approved_at TIMESTAMPTZ,
    is_exceptional_delegation BOOLEAN NOT NULL DEFAULT FALSE,
    approval_notes TEXT,
    period_id UUID REFERENCES public.payroll_periods(id),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_hr_overtime_collab_date
    ON public.hr_overtime_records (collaborator_id, work_date);

ALTER TABLE public.hr_overtime_records ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "HR overtime records select" ON public.hr_overtime_records;
CREATE POLICY "HR overtime records select"
ON public.hr_overtime_records FOR SELECT
TO authenticated
USING (
    public.is_super_admin(auth.uid())
    OR public.has_hierarchical_permission(auth.uid(), 'admin.hr.manager')
    OR public.has_hierarchical_permission(auth.uid(), 'admin.hr.assistant')
    OR public.has_hierarchical_permission(auth.uid(), 'admin.hr.auditor')
);

CREATE TABLE IF NOT EXISTS public.hr_novelties (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    collaborator_id UUID NOT NULL REFERENCES public.collaborators(id),
    period_id UUID REFERENCES public.payroll_periods(id),
    novelty_type TEXT NOT NULL CHECK (novelty_type IN (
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
        'other_deduction'
    )),
    start_date DATE NOT NULL,
    end_date DATE NOT NULL,
    days NUMERIC(4,1) NOT NULL CHECK (days >= 0 AND days <= 30),
    amount_cop NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (amount_cop >= 0),
    continuous_prev_novelty_id UUID REFERENCES public.hr_novelties(id),
    document_id UUID REFERENCES public.hr_documents(id),
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'applied', 'rejected')),
    notes TEXT,
    created_by UUID NOT NULL,
    approved_by UUID,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK (end_date >= start_date)
);

CREATE INDEX IF NOT EXISTS idx_hr_novelties_collab_dates
    ON public.hr_novelties (collaborator_id, start_date, end_date);

ALTER TABLE public.hr_novelties ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "HR novelties select" ON public.hr_novelties;
CREATE POLICY "HR novelties select"
ON public.hr_novelties FOR SELECT
TO authenticated
USING (
    public.is_super_admin(auth.uid())
    OR public.has_hierarchical_permission(auth.uid(), 'admin.hr.manager')
    OR public.has_hierarchical_permission(auth.uid(), 'admin.hr.assistant')
    OR public.has_hierarchical_permission(auth.uid(), 'admin.hr.auditor')
);

-- 5. public.hr_loans & public.hr_loan_installments
CREATE TABLE IF NOT EXISTS public.hr_loans (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    collaborator_id UUID NOT NULL REFERENCES public.collaborators(id),
    principal_cop NUMERIC(14,2) NOT NULL CHECK (principal_cop > 0),
    interest_rate_pct NUMERIC(5,2) NOT NULL DEFAULT 0 CHECK (interest_rate_pct >= 0 AND interest_rate_pct <= 100),
    interest_basis TEXT NOT NULL DEFAULT 'monthly_flat' CHECK (interest_basis IN ('none', 'monthly_flat', 'fortnightly_flat', 'total_flat')),
    installments_count INT NOT NULL CHECK (installments_count >= 1 AND installments_count <= 60),
    total_payable_cop NUMERIC(14,2) NOT NULL CHECK (total_payable_cop >= principal_cop),
    remaining_balance_cop NUMERIC(14,2) NOT NULL CHECK (remaining_balance_cop >= 0),
    disbursement_date DATE NOT NULL,
    disbursement_method TEXT NOT NULL CHECK (disbursement_method IN ('cash_box', 'bank_transfer', 'digital_wallet')),
    first_period_start DATE NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending_approval' CHECK (status IN ('pending_approval', 'active', 'paid', 'cancelled', 'settled_on_termination')),
    receipt_document_id UUID REFERENCES public.hr_documents(id),
    created_by UUID NOT NULL,
    approved_by UUID,
    approved_at TIMESTAMPTZ,
    notes TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_hr_loans_collab_status
    ON public.hr_loans (collaborator_id, status);

ALTER TABLE public.hr_loans ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "HR loans select" ON public.hr_loans;
CREATE POLICY "HR loans select"
ON public.hr_loans FOR SELECT
TO authenticated
USING (
    public.is_super_admin(auth.uid())
    OR public.has_hierarchical_permission(auth.uid(), 'admin.hr.manager')
    OR public.has_hierarchical_permission(auth.uid(), 'admin.hr.assistant')
    OR public.has_hierarchical_permission(auth.uid(), 'admin.hr.auditor')
);

CREATE TABLE IF NOT EXISTS public.hr_loan_installments (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    loan_id UUID NOT NULL REFERENCES public.hr_loans(id) ON DELETE CASCADE,
    installment_number INT NOT NULL CHECK (installment_number >= 1),
    scheduled_period_start DATE NOT NULL,
    principal_part_cop NUMERIC(14,2) NOT NULL CHECK (principal_part_cop >= 0),
    interest_part_cop NUMERIC(14,2) NOT NULL CHECK (interest_part_cop >= 0),
    total_installment_cop NUMERIC(14,2) NOT NULL CHECK (total_installment_cop > 0),
    paid_amount_cop NUMERIC(14,2) NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'paid', 'deferred', 'prepaid_cash', 'reversed')),
    applied_period_id UUID REFERENCES public.payroll_periods(id),
    applied_payslip_id UUID REFERENCES public.payroll_payslips(id),
    paid_at TIMESTAMPTZ,
    payment_channel TEXT CHECK (payment_channel IS NULL OR payment_channel IN ('payroll', 'cash_extraordinary', 'termination_settlement')),
    UNIQUE (loan_id, installment_number)
);

CREATE INDEX IF NOT EXISTS idx_hr_loan_installments_period_status
    ON public.hr_loan_installments (scheduled_period_start, status);

ALTER TABLE public.hr_loan_installments ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "HR loan installments select" ON public.hr_loan_installments;
CREATE POLICY "HR loan installments select"
ON public.hr_loan_installments FOR SELECT
TO authenticated
USING (
    public.is_super_admin(auth.uid())
    OR public.has_hierarchical_permission(auth.uid(), 'admin.hr.manager')
    OR public.has_hierarchical_permission(auth.uid(), 'admin.hr.assistant')
    OR public.has_hierarchical_permission(auth.uid(), 'admin.hr.auditor')
);

-- 6. public.hr_rnc_deductions (Cobros RNC / PQRS)
CREATE TABLE IF NOT EXISTS public.hr_rnc_deductions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    pqr_id UUID NOT NULL REFERENCES public.customer_service_pqrs(id),
    order_id UUID REFERENCES public.orders(id),
    collaborator_id UUID REFERENCES public.collaborators(id),
    raw_entity_label TEXT,
    incident_date DATE NOT NULL,
    original_amount_cop NUMERIC(14,2) NOT NULL CHECK (original_amount_cop > 0),
    approved_amount_cop NUMERIC(14,2) CHECK (approved_amount_cop IS NULL OR approved_amount_cop >= 0),
    share_percent NUMERIC(5,2),
    status TEXT NOT NULL DEFAULT 'pending_hr_review' CHECK (status IN (
        'pending_collaborator_map',
        'pending_hr_review',
        'approved_for_payroll',
        'postponed',
        'deferred_to_loan',
        'waived',
        'applied'
    )),
    converted_loan_id UUID REFERENCES public.hr_loans(id),
    applied_period_id UUID REFERENCES public.payroll_periods(id),
    applied_payslip_id UUID REFERENCES public.payroll_payslips(id),
    reviewed_by UUID,
    reviewed_at TIMESTAMPTZ,
    review_notes TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK ((status = 'pending_collaborator_map' AND raw_entity_label IS NOT NULL) OR collaborator_id IS NOT NULL)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_hr_rnc_pqr_collab_unique
    ON public.hr_rnc_deductions (pqr_id, collaborator_id)
    WHERE collaborator_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_hr_rnc_pqr_raw_unique
    ON public.hr_rnc_deductions (pqr_id, raw_entity_label)
    WHERE collaborator_id IS NULL;

ALTER TABLE public.hr_rnc_deductions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "HR rnc deductions select" ON public.hr_rnc_deductions;
CREATE POLICY "HR rnc deductions select"
ON public.hr_rnc_deductions FOR SELECT
TO authenticated
USING (
    public.is_super_admin(auth.uid())
    OR public.has_hierarchical_permission(auth.uid(), 'admin.hr.manager')
    OR public.has_hierarchical_permission(auth.uid(), 'admin.hr.assistant')
    OR public.has_hierarchical_permission(auth.uid(), 'admin.hr.auditor')
);

-- 7. Semilla app_settings Biometría (sin sobreescribir existentes)
INSERT INTO public.app_settings (key, value, description) VALUES
    ('hr_biometrics_late_tolerance_min', '5', 'Tolerancia en minutos para llegada tarde antes de marcar novedad'),
    ('hr_biometrics_debounce_min', '2', 'Ventana antirrebote en minutos entre marcaciones consecutivas del mismo colaborador'),
    ('hr_biometrics_evidence_retention_days', '180', 'Días de retención de fotos WebP de evidencia en hr-biometrics-evidence')
ON CONFLICT (key) DO NOTHING;

-- 8. Triggers de auditoría Ola 3
DROP TRIGGER IF EXISTS trg_audit_hr_biometric_templates ON public.hr_biometric_templates;
CREATE TRIGGER trg_audit_hr_biometric_templates
AFTER INSERT OR UPDATE OR DELETE ON public.hr_biometric_templates
FOR EACH ROW EXECUTE FUNCTION public.proc_log_audit();

DROP TRIGGER IF EXISTS trg_audit_hr_attendance_punches ON public.hr_attendance_punches;
CREATE TRIGGER trg_audit_hr_attendance_punches
AFTER INSERT OR UPDATE OR DELETE ON public.hr_attendance_punches
FOR EACH ROW EXECUTE FUNCTION public.proc_log_audit();

DROP TRIGGER IF EXISTS trg_audit_hr_shifts ON public.hr_shifts;
CREATE TRIGGER trg_audit_hr_shifts
AFTER INSERT OR UPDATE OR DELETE ON public.hr_shifts
FOR EACH ROW EXECUTE FUNCTION public.proc_log_audit();

DROP TRIGGER IF EXISTS trg_audit_hr_shift_assignments ON public.hr_shift_assignments;
CREATE TRIGGER trg_audit_hr_shift_assignments
AFTER INSERT OR UPDATE OR DELETE ON public.hr_shift_assignments
FOR EACH ROW EXECUTE FUNCTION public.proc_log_audit();

DROP TRIGGER IF EXISTS trg_audit_hr_colombia_holidays ON public.hr_colombia_holidays;
CREATE TRIGGER trg_audit_hr_colombia_holidays
AFTER INSERT OR UPDATE OR DELETE ON public.hr_colombia_holidays
FOR EACH ROW EXECUTE FUNCTION public.proc_log_audit();

DROP TRIGGER IF EXISTS trg_audit_hr_overtime_records ON public.hr_overtime_records;
CREATE TRIGGER trg_audit_hr_overtime_records
AFTER INSERT OR UPDATE OR DELETE ON public.hr_overtime_records
FOR EACH ROW EXECUTE FUNCTION public.proc_log_audit();

DROP TRIGGER IF EXISTS trg_audit_hr_novelties ON public.hr_novelties;
CREATE TRIGGER trg_audit_hr_novelties
AFTER INSERT OR UPDATE OR DELETE ON public.hr_novelties
FOR EACH ROW EXECUTE FUNCTION public.proc_log_audit();

DROP TRIGGER IF EXISTS trg_audit_hr_loans ON public.hr_loans;
CREATE TRIGGER trg_audit_hr_loans
AFTER INSERT OR UPDATE OR DELETE ON public.hr_loans
FOR EACH ROW EXECUTE FUNCTION public.proc_log_audit();

DROP TRIGGER IF EXISTS trg_audit_hr_loan_installments ON public.hr_loan_installments;
CREATE TRIGGER trg_audit_hr_loan_installments
AFTER INSERT OR UPDATE OR DELETE ON public.hr_loan_installments
FOR EACH ROW EXECUTE FUNCTION public.proc_log_audit();

DROP TRIGGER IF EXISTS trg_audit_hr_rnc_deductions ON public.hr_rnc_deductions;
CREATE TRIGGER trg_audit_hr_rnc_deductions
AFTER INSERT OR UPDATE OR DELETE ON public.hr_rnc_deductions
FOR EACH ROW EXECUTE FUNCTION public.proc_log_audit();
