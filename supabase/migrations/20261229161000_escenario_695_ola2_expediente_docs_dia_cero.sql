-- ============================================================================
-- Escenario 695 — Ola 2: Expediente 360°, 22 Documentos, Multi-Rol OPS Realtime,
-- Retiro 2 Fases, Catálogo Entidades SS & Día Cero
-- Migración 14 dígitos, Expand-Only, 100% idempotente.
-- ============================================================================

-- 1. Expansión Expand-Only de public.collaborators (preserva 53 UUIDs y specialty)
ALTER TABLE public.collaborators
    ADD COLUMN IF NOT EXISTS first_names TEXT,
    ADD COLUMN IF NOT EXISTS last_names TEXT,
    ADD COLUMN IF NOT EXISTS dane_dept_code TEXT NOT NULL DEFAULT '11',
    ADD COLUMN IF NOT EXISTS dane_city_code TEXT NOT NULL DEFAULT '001',
    ADD COLUMN IF NOT EXISTS vacation_opening_balance_days NUMERIC(6,2) NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS employment_status TEXT NOT NULL DEFAULT 'active',
    ADD COLUMN IF NOT EXISTS store_payroll_enabled BOOLEAN NOT NULL DEFAULT TRUE,
    ADD COLUMN IF NOT EXISTS biometric_enabled BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN IF NOT EXISTS document_type TEXT NOT NULL DEFAULT 'CC',
    ADD COLUMN IF NOT EXISTS document_issue_date DATE,
    ADD COLUMN IF NOT EXISTS document_issue_place TEXT,
    ADD COLUMN IF NOT EXISTS birth_date DATE,
    ADD COLUMN IF NOT EXISTS gender TEXT,
    ADD COLUMN IF NOT EXISTS marital_status TEXT,
    ADD COLUMN IF NOT EXISTS blood_type TEXT,
    ADD COLUMN IF NOT EXISTS personal_email TEXT,
    ADD COLUMN IF NOT EXISTS address TEXT,
    ADD COLUMN IF NOT EXISTS neighborhood TEXT,
    ADD COLUMN IF NOT EXISTS city TEXT,
    ADD COLUMN IF NOT EXISTS emergency_contact_name TEXT,
    ADD COLUMN IF NOT EXISTS emergency_contact_relation TEXT,
    ADD COLUMN IF NOT EXISTS emergency_contact_phone TEXT,
    ADD COLUMN IF NOT EXISTS has_children BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN IF NOT EXISTS children_count SMALLINT NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS contract_type TEXT NOT NULL DEFAULT 'termino_indefinido',
    ADD COLUMN IF NOT EXISTS apprenticeship_stage TEXT,
    ADD COLUMN IF NOT EXISTS apprenticeship_end_date DATE,
    ADD COLUMN IF NOT EXISTS hire_date DATE,
    ADD COLUMN IF NOT EXISTS termination_date DATE,
    ADD COLUMN IF NOT EXISTS termination_reason TEXT,
    ADD COLUMN IF NOT EXISTS cost_center TEXT,
    ADD COLUMN IF NOT EXISTS site TEXT,
    ADD COLUMN IF NOT EXISTS manager_id UUID REFERENCES public.collaborators(id),
    ADD COLUMN IF NOT EXISTS uniform_shirt_size TEXT,
    ADD COLUMN IF NOT EXISTS uniform_pants_size TEXT,
    ADD COLUMN IF NOT EXISTS uniform_shoe_size TEXT,
    ADD COLUMN IF NOT EXISTS last_uniform_delivery_date DATE,
    ADD COLUMN IF NOT EXISTS next_uniform_delivery_date DATE,
    ADD COLUMN IF NOT EXISTS salary_modality TEXT NOT NULL DEFAULT 'ordinario',
    ADD COLUMN IF NOT EXISTS mobility_allowance_monthly NUMERIC(14,2) NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS bank_account_type TEXT,
    ADD COLUMN IF NOT EXISTS custom_store_cap_pct NUMERIC(5,2),
    ADD COLUMN IF NOT EXISTS eps_name TEXT,
    ADD COLUMN IF NOT EXISTS afp_name TEXT,
    ADD COLUMN IF NOT EXISTS arl_name TEXT,
    ADD COLUMN IF NOT EXISTS arl_risk_class SMALLINT,
    ADD COLUMN IF NOT EXISTS ccf_name TEXT,
    ADD COLUMN IF NOT EXISTS cesantias_fund TEXT;

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.collaborators'::regclass AND conname = 'chk_collaborators_employment_status') THEN
        ALTER TABLE public.collaborators ADD CONSTRAINT chk_collaborators_employment_status CHECK (employment_status IN ('active', 'incapacitated', 'vacation', 'suspended', 'retiro_en_proceso', 'retirado'));
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.collaborators'::regclass AND conname = 'chk_collaborators_document_type') THEN
        ALTER TABLE public.collaborators ADD CONSTRAINT chk_collaborators_document_type CHECK (document_type IN ('CC', 'CE', 'PPT'));
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.collaborators'::regclass AND conname = 'chk_collaborators_blood_type') THEN
        ALTER TABLE public.collaborators ADD CONSTRAINT chk_collaborators_blood_type CHECK (blood_type IS NULL OR blood_type IN ('A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'));
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.collaborators'::regclass AND conname = 'chk_collaborators_contract_type') THEN
        ALTER TABLE public.collaborators ADD CONSTRAINT chk_collaborators_contract_type CHECK (contract_type IN ('termino_indefinido', 'aprendizaje'));
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.collaborators'::regclass AND conname = 'chk_collaborators_apprenticeship_stage') THEN
        ALTER TABLE public.collaborators ADD CONSTRAINT chk_collaborators_apprenticeship_stage CHECK (apprenticeship_stage IS NULL OR apprenticeship_stage IN ('lectiva', 'practica'));
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.collaborators'::regclass AND conname = 'chk_collaborators_salary_modality') THEN
        ALTER TABLE public.collaborators ADD CONSTRAINT chk_collaborators_salary_modality CHECK (salary_modality IN ('ordinario', 'integral'));
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.collaborators'::regclass AND conname = 'chk_collaborators_mobility_allowance') THEN
        ALTER TABLE public.collaborators ADD CONSTRAINT chk_collaborators_mobility_allowance CHECK (mobility_allowance_monthly >= 0);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.collaborators'::regclass AND conname = 'chk_collaborators_bank_account_type') THEN
        ALTER TABLE public.collaborators ADD CONSTRAINT chk_collaborators_bank_account_type CHECK (bank_account_type IS NULL OR bank_account_type IN ('ahorros', 'corriente', 'billetera'));
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.collaborators'::regclass AND conname = 'chk_collaborators_arl_risk_class') THEN
        ALTER TABLE public.collaborators ADD CONSTRAINT chk_collaborators_arl_risk_class CHECK (arl_risk_class IS NULL OR (arl_risk_class BETWEEN 1 AND 5));
    END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS idx_collaborators_document_id_unique
    ON public.collaborators (document_id)
    WHERE document_id IS NOT NULL AND document_id <> '';

-- Actualizar vista no-PII incluyendo employment_status
CREATE OR REPLACE VIEW public.collaborators_directory_public
WITH (security_invoker = false) AS
SELECT
    c.id,
    c.contact_name,
    c.role,
    c.specialty,
    c.phone,
    c.email,
    c.is_active,
    NULL::text AS avatar_url,
    c.employment_status
FROM public.collaborators c
WHERE public.is_staff(auth.uid());

REVOKE ALL ON public.collaborators_directory_public FROM anon;
GRANT SELECT ON public.collaborators_directory_public TO authenticated;

-- ============================================================================
-- 2. public.hr_documents (22 tipos) + Bucket Privado hr-documents
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.hr_documents (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    collaborator_id UUID NOT NULL REFERENCES public.collaborators(id) ON DELETE CASCADE,
    doc_type TEXT NOT NULL CHECK (doc_type IN (
        'medical_exam',
        'uniform_delivery',
        'driver_license',
        'invima_food_handler',
        'background_check',
        'apprenticeship_stage_cert',
        'resume_cv',
        'national_id',
        'signed_contract',
        'biometric_consent_1581',
        'loan_signed_receipt',
        'termination_clearance',
        'vacation_notice',
        'final_settlement',
        'bank_certificate',
        'eps_certificate',
        'afp_certificate',
        'cesantias_certificate',
        'arl_affiliation',
        'ccf_affiliation',
        'child_birth_certificate',
        'diploma_cert'
    )),
    subtype_label TEXT,
    file_path TEXT NOT NULL,
    mime_type TEXT NOT NULL CHECK (mime_type IN ('application/pdf', 'image/jpeg', 'image/png', 'image/webp')),
    file_size_bytes INT NOT NULL CHECK (file_size_bytes > 0 AND file_size_bytes <= 10485760),
    issued_at DATE,
    expires_at DATE,
    version INT NOT NULL DEFAULT 1,
    is_current BOOLEAN NOT NULL DEFAULT TRUE,
    uploaded_by UUID NOT NULL,
    uploaded_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_hr_documents_single_current
    ON public.hr_documents (collaborator_id, doc_type)
    WHERE is_current = TRUE
      AND doc_type NOT IN (
          'background_check',
          'child_birth_certificate',
          'diploma_cert',
          'loan_signed_receipt',
          'vacation_notice',
          'final_settlement'
      );

CREATE INDEX IF NOT EXISTS idx_hr_documents_collab_current
    ON public.hr_documents (collaborator_id, is_current);

ALTER TABLE public.hr_documents ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "HR documents select" ON public.hr_documents;
CREATE POLICY "HR documents select"
ON public.hr_documents FOR SELECT
TO authenticated
USING (
    public.is_super_admin(auth.uid())
    OR public.has_hierarchical_permission(auth.uid(), 'admin.hr.manager')
    OR public.has_hierarchical_permission(auth.uid(), 'admin.hr.assistant')
    OR public.has_hierarchical_permission(auth.uid(), 'admin.hr.auditor')
);

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
    'hr-documents',
    'hr-documents',
    FALSE,
    10485760,
    ARRAY['application/pdf', 'image/jpeg', 'image/png', 'image/webp']
)
ON CONFLICT (id) DO UPDATE SET
    public = FALSE,
    file_size_limit = 10485760,
    allowed_mime_types = ARRAY['application/pdf', 'image/jpeg', 'image/png', 'image/webp'];

DROP POLICY IF EXISTS "HR documents storage service role only" ON storage.objects;
CREATE POLICY "HR documents storage service role only"
ON storage.objects
AS RESTRICTIVE
FOR ALL
TO authenticated
USING (bucket_id <> 'hr-documents')
WITH CHECK (bucket_id <> 'hr-documents');

-- ============================================================================
-- 3. public.collaborator_operational_roles + Realtime
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.collaborator_operational_roles (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    collaborator_id UUID NOT NULL REFERENCES public.collaborators(id) ON DELETE CASCADE,
    profile_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    role_key TEXT NOT NULL,
    source TEXT NOT NULL CHECK (source IN ('hr', 'ops_backup')),
    granted_by UUID NOT NULL,
    granted_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    expires_at TIMESTAMPTZ,
    revoked_at TIMESTAMPTZ,
    reason TEXT
);

CREATE INDEX IF NOT EXISTS idx_collab_op_roles_collab_active
    ON public.collaborator_operational_roles (collaborator_id)
    WHERE revoked_at IS NULL;

ALTER TABLE public.collaborator_operational_roles ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Collab operational roles select" ON public.collaborator_operational_roles;
CREATE POLICY "Collab operational roles select"
ON public.collaborator_operational_roles FOR SELECT
TO authenticated
USING (
    profile_id = auth.uid()
    OR public.is_super_admin(auth.uid())
    OR public.has_hierarchical_permission(auth.uid(), 'admin.hr.manager')
    OR public.has_hierarchical_permission(auth.uid(), 'admin.hr.assistant')
    OR public.has_hierarchical_permission(auth.uid(), 'admin.hr.auditor')
    OR public.has_hierarchical_permission(auth.uid(), 'ops.roles.delegate')
);

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_publication_tables
        WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'profiles'
    ) THEN
        ALTER PUBLICATION supabase_realtime ADD TABLE public.profiles;
    END IF;
    IF NOT EXISTS (
        SELECT 1 FROM pg_publication_tables
        WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'collaborator_operational_roles'
    ) THEN
        ALTER PUBLICATION supabase_realtime ADD TABLE public.collaborator_operational_roles;
    END IF;
END $$;

-- ============================================================================
-- 4. public.hr_employment_history + trigger clearance_document_id
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.hr_employment_history (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    collaborator_id UUID NOT NULL REFERENCES public.collaborators(id) ON DELETE CASCADE,
    event_type TEXT NOT NULL CHECK (event_type IN ('hire', 'termination_phase1', 'termination_phase2', 'rehire', 'salary_change')),
    event_date DATE NOT NULL,
    contract_type TEXT CHECK (contract_type IS NULL OR contract_type IN ('termino_indefinido', 'aprendizaje')),
    base_salary_snapshot NUMERIC(14,2),
    reason TEXT,
    clearance_document_id UUID REFERENCES public.hr_documents(id),
    outstanding_loans_cop NUMERIC(14,2) NOT NULL DEFAULT 0,
    outstanding_store_cop NUMERIC(14,2) NOT NULL DEFAULT 0,
    outstanding_rnc_cop NUMERIC(14,2) NOT NULL DEFAULT 0,
    actor_id UUID NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_hr_emp_history_collab_date
    ON public.hr_employment_history (collaborator_id, event_date DESC);

ALTER TABLE public.hr_employment_history ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "HR employment history select" ON public.hr_employment_history;
CREATE POLICY "HR employment history select"
ON public.hr_employment_history FOR SELECT
TO authenticated
USING (
    public.is_super_admin(auth.uid())
    OR public.has_hierarchical_permission(auth.uid(), 'admin.hr.manager')
    OR public.has_hierarchical_permission(auth.uid(), 'admin.hr.assistant')
    OR public.has_hierarchical_permission(auth.uid(), 'admin.hr.auditor')
);

CREATE OR REPLACE FUNCTION public.validate_hr_employment_clearance_doc()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_doc_collab UUID;
    v_doc_type TEXT;
BEGIN
    IF NEW.clearance_document_id IS NULL THEN
        RETURN NEW;
    END IF;

    SELECT collaborator_id, doc_type
    INTO v_doc_collab, v_doc_type
    FROM public.hr_documents
    WHERE id = NEW.clearance_document_id;

    IF NOT FOUND OR v_doc_collab <> NEW.collaborator_id OR v_doc_type <> 'termination_clearance' THEN
        RAISE EXCEPTION 'clearance_document_id debe pertenecer al mismo colaborador y ser doc_type = termination_clearance.' USING ERRCODE = '23514';
    END IF;

    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_validate_hr_employment_clearance ON public.hr_employment_history;
CREATE TRIGGER trg_validate_hr_employment_clearance
BEFORE INSERT OR UPDATE ON public.hr_employment_history
FOR EACH ROW EXECUTE FUNCTION public.validate_hr_employment_clearance_doc();

-- ============================================================================
-- 5. public.hr_social_security_entities + Semilla Colombia (EPS, AFP, ARL, CCF, Cesantías)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.hr_social_security_entities (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    entity_type TEXT NOT NULL CHECK (entity_type IN ('eps', 'afp', 'arl', 'ccf', 'cesantias')),
    name TEXT NOT NULL,
    nit TEXT NOT NULL,
    pila_code TEXT,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    UNIQUE (entity_type, name)
);

ALTER TABLE public.hr_social_security_entities ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "HR social security entities select" ON public.hr_social_security_entities;
CREATE POLICY "HR social security entities select"
ON public.hr_social_security_entities FOR SELECT
TO authenticated
USING (
    public.is_super_admin(auth.uid())
    OR public.has_hierarchical_permission(auth.uid(), 'admin.hr.manager')
    OR public.has_hierarchical_permission(auth.uid(), 'admin.hr.assistant')
    OR public.has_hierarchical_permission(auth.uid(), 'admin.hr.auditor')
    OR public.has_hierarchical_permission(auth.uid(), 'admin.procurement.export')
);

INSERT INTO public.hr_social_security_entities (entity_type, name, nit, pila_code) VALUES
    ('eps', 'EPS Sura', '800088702-2', 'EPS010'),
    ('eps', 'Sanitas EPS', '800251440-6', 'EPS005'),
    ('eps', 'Compensar EPS', '860066942-7', 'EPS008'),
    ('eps', 'Salud Total EPS', '800130907-4', 'EPS002'),
    ('eps', 'Nueva EPS', '900156264-2', 'EPS037'),
    ('eps', 'Famisanar EPS', '830003564-7', 'EPS017'),
    ('eps', 'Coosalud EPS', '900226715-3', 'ESS024'),
    ('eps', 'Mutual Ser EPS', '806008394-7', 'ESS207'),
    ('afp', 'Porvenir', '800144331-3', '230301'),
    ('afp', 'Protección', '800229739-0', '230201'),
    ('afp', 'Colfondos', '800149496-2', '231001'),
    ('afp', 'Skandia', '800148514-2', '230901'),
    ('afp', 'Colpensiones', '900336004-7', '25-14'),
    ('arl', 'ARL Sura', '890903407-9', '14-28'),
    ('arl', 'Positiva ARL', '860011153-6', '14-23'),
    ('arl', 'ARL Bolívar', '860002503-2', '14-7'),
    ('arl', 'ARL Colmena', '800226175-3', '14-25'),
    ('arl', 'ARL Axa Colpatria', '860002184-6', '14-4'),
    ('arl', 'ARL Equidad', '830008686-1', '14-29'),
    ('ccf', 'Compensar CCF', '860066942-7', 'CCF24'),
    ('ccf', 'Colsubsidio', '860007336-1', 'CCF22'),
    ('ccf', 'Cafam', '860013570-3', 'CCF21'),
    ('ccf', 'Comfama', '890900841-9', 'CCF04'),
    ('ccf', 'Comfenalco Valle', '890303093-5', 'CCF56'),
    ('cesantias', 'Porvenir Cesantías', '800144331-3', '230301'),
    ('cesantias', 'Protección Cesantías', '800229739-0', '230201'),
    ('cesantias', 'Colfondos Cesantías', '800149496-2', '231001'),
    ('cesantias', 'Fondo Nacional del Ahorro', '899999284-4', 'FNA001')
ON CONFLICT (entity_type, name) DO NOTHING;

-- ============================================================================
-- 6. Trigger tr_sync_collaborator_active_status + idx_profiles_collaborator_id_unique
-- ============================================================================
CREATE OR REPLACE FUNCTION public.sync_collaborator_active_status()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    PERFORM pg_catalog.set_config('frufresco.sync_collab_bypass', '1', TRUE);
    UPDATE public.profiles
    SET is_active = (
        COALESCE(NEW.is_active, TRUE)
        AND COALESCE(NEW.employment_status, 'active') NOT IN ('retiro_en_proceso', 'retirado')
    )
    WHERE collaborator_id = NEW.id;
    PERFORM pg_catalog.set_config('frufresco.sync_collab_bypass', '0', TRUE);
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS tr_sync_collaborator_active_status ON public.collaborators;
CREATE TRIGGER tr_sync_collaborator_active_status
AFTER UPDATE OF is_active, employment_status ON public.collaborators
FOR EACH ROW EXECUTE FUNCTION public.sync_collaborator_active_status();

DO $$
DECLARE
    v_dup_count INT := 0;
BEGIN
    SELECT COUNT(*) INTO v_dup_count
    FROM (
        SELECT collaborator_id
        FROM public.profiles
        WHERE collaborator_id IS NOT NULL
        GROUP BY collaborator_id
        HAVING COUNT(*) > 1
    ) d;

    IF v_dup_count = 0 THEN
        CREATE UNIQUE INDEX IF NOT EXISTS idx_profiles_collaborator_id_unique
            ON public.profiles (collaborator_id)
            WHERE collaborator_id IS NOT NULL;
    ELSE
        RAISE NOTICE 'Omitiendo idx_profiles_collaborator_id_unique por % duplicados existentes en profiles.collaborator_id', v_dup_count;
    END IF;
END $$;

-- ============================================================================
-- 7. Triggers de Auditoría Ola 2
-- ============================================================================
DROP TRIGGER IF EXISTS trg_audit_hr_documents ON public.hr_documents;
CREATE TRIGGER trg_audit_hr_documents
AFTER INSERT OR UPDATE OR DELETE ON public.hr_documents
FOR EACH ROW EXECUTE FUNCTION public.proc_log_audit();

DROP TRIGGER IF EXISTS trg_audit_collaborator_operational_roles ON public.collaborator_operational_roles;
CREATE TRIGGER trg_audit_collaborator_operational_roles
AFTER INSERT OR UPDATE OR DELETE ON public.collaborator_operational_roles
FOR EACH ROW EXECUTE FUNCTION public.proc_log_audit();

DROP TRIGGER IF EXISTS trg_audit_hr_employment_history ON public.hr_employment_history;
CREATE TRIGGER trg_audit_hr_employment_history
AFTER INSERT OR UPDATE OR DELETE ON public.hr_employment_history
FOR EACH ROW EXECUTE FUNCTION public.proc_log_audit();

DROP TRIGGER IF EXISTS trg_audit_hr_social_security_entities ON public.hr_social_security_entities;
CREATE TRIGGER trg_audit_hr_social_security_entities
AFTER INSERT OR UPDATE OR DELETE ON public.hr_social_security_entities
FOR EACH ROW EXECUTE FUNCTION public.proc_log_audit();
