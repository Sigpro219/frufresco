-- ============================================================================
-- Escenario 695 — Ola 1: Seguridad Zero-Trust, RBAC, Checkout Colaboradores & Pureza Columna N / Segundas
-- Migración 14 dígitos, Expand-Only, 100% idempotente.
-- ============================================================================

-- 1. Reescritura de las 8 funciones SECURITY DEFINER / helpers con SET search_path = ''
-- y calificación explícita public. / pg_catalog.

CREATE OR REPLACE FUNCTION public.is_super_admin(user_id UUID)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    u_role TEXT;
    u_active BOOLEAN;
BEGIN
    IF user_id IS NULL THEN
        RETURN FALSE;
    END IF;

    SELECT
        pg_catalog.lower(pg_catalog.btrim(COALESCE(role, ''))),
        COALESCE(is_active, TRUE)
    INTO u_role, u_active
    FROM public.profiles
    WHERE id = user_id;

    IF NOT FOUND OR u_active IS NOT TRUE OR u_role = '' THEN
        RETURN FALSE;
    END IF;

    -- Llave maestra estricta: admin | sys_admin (excluye web_admin y comodines *)
    RETURN u_role IN ('admin', 'sys_admin');
END;
$$;

CREATE OR REPLACE FUNCTION public.get_my_profile_role(user_id UUID)
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    u_role TEXT;
    u_active BOOLEAN;
BEGIN
    IF user_id IS NULL THEN
        RETURN NULL;
    END IF;

    SELECT
        pg_catalog.btrim(COALESCE(role, '')),
        COALESCE(is_active, TRUE)
    INTO u_role, u_active
    FROM public.profiles
    WHERE id = user_id;

    IF NOT FOUND OR u_active IS NOT TRUE OR u_role = '' THEN
        RETURN NULL;
    END IF;

    RETURN u_role;
END;
$$;

CREATE OR REPLACE FUNCTION public.is_staff(user_id UUID)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    u_role TEXT;
    u_active BOOLEAN;
BEGIN
    IF user_id IS NULL THEN
        RETURN FALSE;
    END IF;

    SELECT
        pg_catalog.lower(pg_catalog.btrim(COALESCE(role, ''))),
        COALESCE(is_active, TRUE)
    INTO u_role, u_active
    FROM public.profiles
    WHERE id = user_id;

    IF NOT FOUND OR u_active IS NOT TRUE OR u_role = '' THEN
        RETURN FALSE;
    END IF;

    RETURN u_role NOT IN ('b2b_client', 'b2c_client', 'client');
END;
$$;

CREATE OR REPLACE FUNCTION public.jsonb_diff(val_old JSONB, val_new JSONB)
RETURNS JSONB
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
    key_name TEXT;
    old_val JSONB;
    new_val JSONB;
    v_old JSONB := COALESCE(val_old, '{}'::jsonb);
    v_new JSONB := COALESCE(val_new, '{}'::jsonb);
    result JSONB := '{}'::jsonb;
BEGIN
    FOR key_name IN
        SELECT k FROM pg_catalog.jsonb_object_keys(v_old) AS k
        UNION
        SELECT k FROM pg_catalog.jsonb_object_keys(v_new) AS k
    LOOP
        IF key_name NOT IN (
            'updated_at',
            'created_at',
            'fts',
            'password',
            'encrypted_password',
            'raw_app_meta_data',
            'raw_user_meta_data'
        ) THEN
            old_val := v_old -> key_name;
            new_val := v_new -> key_name;
            IF old_val IS DISTINCT FROM new_val THEN
                result := pg_catalog.jsonb_set(
                    result,
                    ARRAY[key_name],
                    pg_catalog.jsonb_build_object('old', old_val, 'new', new_val)
                );
            END IF;
        END IF;
    END LOOP;
    RETURN result;
END;
$$;

CREATE OR REPLACE FUNCTION public.has_hierarchical_permission(
    user_id UUID,
    required_perm TEXT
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
    p TEXT;
    clean_p TEXT;
    clean_req TEXT := pg_catalog.btrim(COALESCE(required_perm, ''));
    exp_match TEXT[];
    exp_ts TIMESTAMPTZ;
    is_req_hr BOOLEAN;
    has_allow BOOLEAN := FALSE;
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

    IF NOT FOUND OR u_active IS NOT TRUE OR u_role = '' THEN
        RETURN FALSE;
    END IF;

    IF pg_catalog.lower(u_role) IN ('admin', 'sys_admin') THEN
        RETURN TRUE;
    END IF;

    is_req_hr := (clean_req = 'admin.hr' OR clean_req LIKE 'admin.hr.%');

    -- 1. Evaluar denegaciones explícitas ('-') en custom_permissions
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
        clean_p := pg_catalog.regexp_replace(p, '(?:#until:|#exp:|@until:|#expires:)[^\s]+', '', 'gi');
        clean_p := pg_catalog.regexp_replace(pg_catalog.btrim(clean_p), '^[-+]', '');
        IF clean_p = '*' THEN
            RETURN FALSE;
        END IF;
        IF clean_p = clean_req THEN
            RETURN FALSE;
        END IF;
        IF clean_p LIKE '%*' AND pg_catalog.left(clean_req, pg_catalog.length(clean_p) - 1) = pg_catalog.left(clean_p, pg_catalog.length(clean_p) - 1) THEN
            RETURN FALSE;
        END IF;
        IF (clean_req LIKE clean_p || '.%' OR clean_req LIKE clean_p || ':%') AND clean_p <> 'admin.hr' THEN
            RETURN FALSE;
        END IF;
    END LOOP;

    -- 2. Evaluar permisos explícitos en custom_permissions
    FOREACH p IN ARRAY u_perms LOOP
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
                NULL;
            END;
        END IF;
        clean_p := pg_catalog.regexp_replace(p, '(?:#until:|#exp:|@until:|#expires:)[^\s]+', '', 'gi');
        clean_p := pg_catalog.regexp_replace(pg_catalog.btrim(clean_p), '^[-+]', '');

        -- Prohibido bypass '*' / 'a*' / 'admin*' / 'admin.*' / 'admin.hr*' y literal 'admin' / 'admin.hr' sobre claves admin.hr.*
        IF is_req_hr THEN
            IF clean_p = clean_req THEN
                RETURN TRUE;
            END IF;
            IF clean_p LIKE 'admin.hr.%' AND (clean_req LIKE clean_p || '.%' OR clean_req LIKE clean_p || ':%') THEN
                RETURN TRUE;
            END IF;
            CONTINUE;
        END IF;

        IF clean_p = '*' THEN
            RETURN TRUE;
        END IF;
        IF clean_p = clean_req THEN
            RETURN TRUE;
        END IF;
        IF clean_p LIKE '%*' AND pg_catalog.left(clean_req, pg_catalog.length(clean_p) - 1) = pg_catalog.left(clean_p, pg_catalog.length(clean_p) - 1) THEN
            RETURN TRUE;
        END IF;
        IF clean_req LIKE clean_p || '.%' OR clean_req LIKE clean_p || ':%' THEN
            RETURN TRUE;
        END IF;
        IF (clean_p LIKE clean_req || '.%' OR clean_p LIKE clean_req || ':%')
           AND NOT (clean_req IN ('admin', 'admin.hr') AND clean_p LIKE 'admin.hr.%') THEN
            RETURN TRUE;
        END IF;
    END LOOP;

    -- 3. Fallback a app_settings (system_roles)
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

        FOREACH p IN ARRAY r_perms LOOP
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
                    NULL;
                END;
            END IF;
            clean_p := pg_catalog.regexp_replace(p, '(?:#until:|#exp:|@until:|#expires:)[^\s]+', '', 'gi');
            clean_p := pg_catalog.regexp_replace(pg_catalog.btrim(clean_p), '^[-+]', '');

            IF is_req_hr THEN
                IF clean_p = clean_req THEN
                    has_allow := TRUE;
                    EXIT;
                END IF;
                IF clean_p LIKE 'admin.hr.%' AND (clean_req LIKE clean_p || '.%' OR clean_req LIKE clean_p || ':%') THEN
                    has_allow := TRUE;
                    EXIT;
                END IF;
                CONTINUE;
            END IF;

            IF clean_p = '*' THEN
                has_allow := TRUE;
                EXIT;
            END IF;
            IF clean_p = clean_req THEN
                has_allow := TRUE;
                EXIT;
            END IF;
            IF clean_p LIKE '%*' AND pg_catalog.left(clean_req, pg_catalog.length(clean_p) - 1) = pg_catalog.left(clean_p, pg_catalog.length(clean_p) - 1) THEN
                has_allow := TRUE;
                EXIT;
            END IF;
            IF clean_req LIKE clean_p || '.%' OR clean_req LIKE clean_p || ':%' THEN
                has_allow := TRUE;
                EXIT;
            END IF;
            IF (clean_p LIKE clean_req || '.%' OR clean_p LIKE clean_req || ':%')
               AND NOT (clean_req IN ('admin', 'admin.hr') AND clean_p LIKE 'admin.hr.%') THEN
                has_allow := TRUE;
                EXIT;
            END IF;
        END LOOP;
    END IF;

    RETURN has_allow;
END;
$$;

CREATE OR REPLACE FUNCTION public.sync_collaborator_active_status()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    PERFORM pg_catalog.set_config('frufresco.sync_collab_bypass', '1', TRUE);
    UPDATE public.profiles
    SET is_active = COALESCE(NEW.is_active, TRUE)
    WHERE collaborator_id = NEW.id;
    PERFORM pg_catalog.set_config('frufresco.sync_collab_bypass', '0', TRUE);
    RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.log_user_auth_event(
    p_action TEXT,
    p_details JSONB DEFAULT '{}'::jsonb
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_user_id UUID;
    v_collab_id UUID;
    v_user_name TEXT;
    v_safe_action TEXT;
BEGIN
    v_user_id := auth.uid();

    IF p_action NOT IN ('LOGIN', 'LOGOUT', 'USER_LOGIN', 'USER_LOGOUT') THEN
        v_safe_action := 'AUTH_EVENT';
    ELSE
        v_safe_action := p_action;
    END IF;

    IF v_user_id IS NOT NULL THEN
        SELECT
            COALESCE(contact_name, company_name, email, v_user_id::text),
            collaborator_id
        INTO v_user_name, v_collab_id
        FROM public.profiles
        WHERE id = v_user_id;
    END IF;

    IF v_user_name IS NULL THEN
        IF v_user_id IS NOT NULL THEN
            v_user_name := 'Authenticated User (' || v_user_id::text || ')';
        ELSE
            v_user_name := 'Usuario Desconocido';
        END IF;
    END IF;

    IF v_collab_id IS NOT NULL THEN
        IF NOT EXISTS (SELECT 1 FROM public.collaborators WHERE id = v_collab_id) THEN
            v_collab_id := NULL;
        END IF;
    END IF;

    INSERT INTO public.audit_logs (collaborator_id, collaborator_name, action, module, details)
    VALUES (v_collab_id, v_user_name, v_safe_action, 'SECURITY', COALESCE(p_details, '{}'::jsonb));
END;
$$;

CREATE OR REPLACE FUNCTION public.proc_log_audit()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_user_id UUID;
    v_collab_id UUID;
    v_user_name TEXT;
    v_action TEXT;
    v_module TEXT;
    v_details JSONB;
    v_key TEXT;
    v_target_profile_id TEXT;
BEGIN
    v_user_id := auth.uid();

    IF v_user_id IS NOT NULL THEN
        SELECT
            COALESCE(contact_name, company_name, email, v_user_id::text),
            collaborator_id
        INTO v_user_name, v_collab_id
        FROM public.profiles
        WHERE id = v_user_id;
    END IF;

    IF v_user_name IS NULL THEN
        IF v_user_id IS NOT NULL THEN
            v_user_name := 'Authenticated User (' || v_user_id::text || ')';
        ELSE
            v_user_name := 'System / DB Direct';
        END IF;
    END IF;

    IF v_collab_id IS NOT NULL THEN
        IF NOT EXISTS (SELECT 1 FROM public.collaborators WHERE id = v_collab_id) THEN
            v_collab_id := NULL;
        END IF;
    END IF;

    v_action := TG_OP || '_' || TG_TABLE_NAME;

    IF TG_TABLE_NAME = 'products' THEN
        v_module := 'PRODUCTS';
        IF TG_OP = 'DELETE' THEN
            v_details := pg_catalog.jsonb_build_object('sku', OLD.sku, 'name', OLD.name);
        ELSIF TG_OP = 'UPDATE' THEN
            v_details := pg_catalog.jsonb_build_object(
                'sku', NEW.sku,
                'name', NEW.name,
                'changes', public.jsonb_diff(pg_catalog.to_jsonb(OLD), pg_catalog.to_jsonb(NEW))
            );
        ELSE
            v_details := pg_catalog.jsonb_build_object('sku', NEW.sku, 'name', NEW.name);
        END IF;

    ELSIF TG_TABLE_NAME = 'profiles' THEN
        v_module := 'SECURITY';
        IF TG_OP = 'DELETE' THEN
            v_target_profile_id := OLD.id::text;
            v_details := pg_catalog.jsonb_build_object(
                'target_profile_id', v_target_profile_id,
                'role', OLD.role,
                'company_name', OLD.company_name,
                'contact_name', OLD.contact_name
            );
        ELSIF TG_OP = 'UPDATE' THEN
            v_target_profile_id := NEW.id::text;
            v_details := pg_catalog.jsonb_build_object(
                'target_profile_id', v_target_profile_id,
                'role', NEW.role,
                'company_name', NEW.company_name,
                'contact_name', NEW.contact_name,
                'changes', public.jsonb_diff(pg_catalog.to_jsonb(OLD), pg_catalog.to_jsonb(NEW))
            );
        ELSE
            v_target_profile_id := NEW.id::text;
            v_details := pg_catalog.jsonb_build_object(
                'target_profile_id', v_target_profile_id,
                'role', NEW.role,
                'company_name', NEW.company_name,
                'contact_name', NEW.contact_name
            );
        END IF;

    ELSIF TG_TABLE_NAME = 'orders' THEN
        v_module := 'ORDERS';
        IF TG_OP = 'DELETE' THEN
            v_details := pg_catalog.jsonb_build_object('id', OLD.id, 'sequence_id', OLD.sequence_id, 'total', OLD.total, 'status', OLD.status);
        ELSIF TG_OP = 'UPDATE' THEN
            v_details := pg_catalog.jsonb_build_object(
                'id', NEW.id,
                'sequence_id', NEW.sequence_id,
                'total', NEW.total,
                'status', NEW.status,
                'changes', public.jsonb_diff(pg_catalog.to_jsonb(OLD), pg_catalog.to_jsonb(NEW))
            );
        ELSE
            v_details := pg_catalog.jsonb_build_object('id', NEW.id, 'sequence_id', NEW.sequence_id, 'total', NEW.total, 'status', NEW.status);
        END IF;

    ELSIF TG_TABLE_NAME = 'app_settings' THEN
        v_module := 'SETTINGS';
        IF TG_OP = 'DELETE' THEN
            v_key := OLD.key;
            IF v_key LIKE 'hr_biometrics_kiosk_token%' OR v_key LIKE 'hr_payroll_payer_%' THEN
                v_details := pg_catalog.jsonb_build_object('key', v_key, 'value', '[REDACTED]');
            ELSE
                v_details := pg_catalog.jsonb_build_object('key', v_key, 'value', OLD.value);
            END IF;
        ELSIF TG_OP = 'UPDATE' THEN
            v_key := NEW.key;
            IF v_key LIKE 'hr_biometrics_kiosk_token%' OR v_key LIKE 'hr_payroll_payer_%' THEN
                v_details := pg_catalog.jsonb_build_object(
                    'key', v_key,
                    'value', '[REDACTED]',
                    'changes', pg_catalog.jsonb_build_object(
                        'value', pg_catalog.jsonb_build_object('old', '[REDACTED]', 'new', '[REDACTED]')
                    )
                );
            ELSE
                v_details := pg_catalog.jsonb_build_object(
                    'key', v_key,
                    'value', NEW.value,
                    'changes', public.jsonb_diff(pg_catalog.to_jsonb(OLD), pg_catalog.to_jsonb(NEW))
                );
            END IF;
        ELSE
            v_key := NEW.key;
            IF v_key LIKE 'hr_biometrics_kiosk_token%' OR v_key LIKE 'hr_payroll_payer_%' THEN
                v_details := pg_catalog.jsonb_build_object('key', v_key, 'value', '[REDACTED]');
            ELSE
                v_details := pg_catalog.jsonb_build_object('key', v_key, 'value', NEW.value);
            END IF;
        END IF;

    ELSIF TG_TABLE_NAME = 'hr_biometric_templates' THEN
        v_module := 'BIOMETRICS';
        IF TG_OP = 'DELETE' THEN
            v_details := pg_catalog.to_jsonb(OLD) - 'embedding';
        ELSIF TG_OP = 'UPDATE' THEN
            v_details := public.jsonb_diff(pg_catalog.to_jsonb(OLD) - 'embedding', pg_catalog.to_jsonb(NEW) - 'embedding');
        ELSE
            v_details := pg_catalog.to_jsonb(NEW) - 'embedding';
        END IF;

    ELSIF TG_TABLE_NAME IN ('hr_attendance_punches') THEN
        v_module := 'BIOMETRICS';
        IF TG_OP = 'DELETE' THEN
            v_details := pg_catalog.to_jsonb(OLD);
        ELSIF TG_OP = 'UPDATE' THEN
            v_details := public.jsonb_diff(pg_catalog.to_jsonb(OLD), pg_catalog.to_jsonb(NEW));
        ELSE
            v_details := pg_catalog.to_jsonb(NEW);
        END IF;

    ELSIF TG_TABLE_NAME IN (
        'payroll_periods',
        'payroll_payslips',
        'hr_payroll_wo_batches',
        'hr_payroll_wo_entries',
        'hr_wo_account_map',
        'hr_social_security_entities',
        'hr_overtime_records',
        'hr_novelties',
        'hr_loans',
        'hr_loan_installments',
        'hr_rnc_deductions',
        'hr_settlements'
    ) THEN
        v_module := 'PAYROLL';
        IF TG_OP = 'DELETE' THEN
            v_details := pg_catalog.to_jsonb(OLD);
        ELSIF TG_OP = 'UPDATE' THEN
            v_details := public.jsonb_diff(pg_catalog.to_jsonb(OLD), pg_catalog.to_jsonb(NEW));
        ELSE
            v_details := pg_catalog.to_jsonb(NEW);
        END IF;

    ELSIF TG_TABLE_NAME IN (
        'collaborators',
        'collaborator_operational_roles',
        'hr_documents',
        'hr_employment_history',
        'hr_shifts',
        'hr_shift_assignments',
        'hr_colombia_holidays',
        'hr_segundas_sales',
        'hr_vacation_ledger'
    ) THEN
        v_module := 'HR';
        IF TG_OP = 'DELETE' THEN
            v_details := pg_catalog.to_jsonb(OLD);
        ELSIF TG_OP = 'UPDATE' THEN
            v_details := public.jsonb_diff(pg_catalog.to_jsonb(OLD), pg_catalog.to_jsonb(NEW));
        ELSE
            v_details := pg_catalog.to_jsonb(NEW);
        END IF;

    ELSE
        v_module := 'SYSTEM';
        v_details := '{}'::jsonb;
    END IF;

    INSERT INTO public.audit_logs (collaborator_id, collaborator_name, action, module, details)
    VALUES (v_collab_id, v_user_name, v_action, v_module, v_details);

    IF TG_OP = 'DELETE' THEN
        RETURN OLD;
    ELSE
        RETURN NEW;
    END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.clean_old_audit_logs()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    BEGIN
        DELETE FROM public.audit_logs
        WHERE created_at < pg_catalog.now() - INTERVAL '60 days'
          AND COALESCE(module, '') NOT IN ('HR', 'PAYROLL', 'BIOMETRICS');
    EXCEPTION WHEN OTHERS THEN
        -- Si existe trigger de inmutabilidad en audit_logs, jamás bloquear el INSERT de auditoría
        NULL;
    END;
    RETURN NEW;
END;
$$;

-- ============================================================================
-- 2. public.profiles RLS (RED-HR-01) + Trigger Anti-Escalamiento
-- ============================================================================
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Allow users to select own profile" ON public.profiles;
DROP POLICY IF EXISTS "Allow users to update own profile" ON public.profiles;
DROP POLICY IF EXISTS "Allow staff to select all profiles" ON public.profiles;
DROP POLICY IF EXISTS "Allow staff to manage profiles" ON public.profiles;

CREATE POLICY "Profiles select own siblings or staff"
ON public.profiles FOR SELECT
TO authenticated
USING (
    auth.uid() = id
    OR (
        parent_id IS NOT NULL
        AND parent_id = (SELECT p.parent_id FROM public.profiles p WHERE p.id = auth.uid())
    )
    OR public.is_staff(auth.uid())
);

CREATE POLICY "Profiles insert admin or client by staff"
ON public.profiles FOR INSERT
TO authenticated
WITH CHECK (
    public.is_super_admin(auth.uid())
    OR (
        public.is_staff(auth.uid())
        AND pg_catalog.lower(pg_catalog.btrim(COALESCE(role, ''))) IN ('b2b_client', 'b2c_client', 'client')
    )
);

CREATE POLICY "Profiles update admin staff-clients or self"
ON public.profiles FOR UPDATE
TO authenticated
USING (
    public.is_super_admin(auth.uid())
    OR (
        public.is_staff(auth.uid())
        AND pg_catalog.lower(pg_catalog.btrim(COALESCE(role, ''))) IN ('b2b_client', 'b2c_client', 'client')
    )
    OR auth.uid() = id
)
WITH CHECK (
    public.is_super_admin(auth.uid())
    OR (
        public.is_staff(auth.uid())
        AND pg_catalog.lower(pg_catalog.btrim(COALESCE(role, ''))) IN ('b2b_client', 'b2c_client', 'client')
    )
    OR auth.uid() = id
);

CREATE POLICY "Profiles delete admin or client by staff"
ON public.profiles FOR DELETE
TO authenticated
USING (
    public.is_super_admin(auth.uid())
    OR (
        public.is_staff(auth.uid())
        AND pg_catalog.lower(pg_catalog.btrim(COALESCE(role, ''))) IN ('b2b_client', 'b2c_client', 'client')
    )
);

CREATE OR REPLACE FUNCTION public.guard_profiles_privilege_escalation()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_role TEXT := COALESCE(auth.role(), '');
    v_uid UUID := auth.uid();
    v_client_roles CONSTANT TEXT[] := ARRAY['b2b_client', 'b2c_client', 'client'];
    v_new_role TEXT;
    v_old_role TEXT;
BEGIN
    -- Bypass explícito para service_role, migraciones (uid NULL), super_admin o trigger autorizado sync_collaborator_active_status (depth > 1 + GUC)
    IF v_role = 'service_role'
       OR v_uid IS NULL
       OR public.is_super_admin(v_uid)
       OR (pg_catalog.pg_trigger_depth() > 1 AND pg_catalog.current_setting('frufresco.sync_collab_bypass', TRUE) = '1') THEN
        IF TG_OP = 'DELETE' THEN
            RETURN OLD;
        END IF;
        RETURN NEW;
    END IF;

    IF TG_OP = 'DELETE' THEN
        v_old_role := pg_catalog.lower(pg_catalog.btrim(COALESCE(OLD.role, '')));
        IF NOT (public.is_staff(v_uid) AND v_old_role = ANY(v_client_roles)) THEN
            RAISE EXCEPTION 'Forbidden: no autorizado para eliminar perfil staff/admin.' USING ERRCODE = '42501';
        END IF;
        RETURN OLD;
    END IF;

    v_new_role := pg_catalog.lower(pg_catalog.btrim(COALESCE(NEW.role, '')));

    IF TG_OP = 'INSERT' THEN
        IF NOT (public.is_staff(v_uid) AND v_new_role = ANY(v_client_roles)) THEN
            RAISE EXCEPTION 'Forbidden: solo admin/sys_admin pueden crear perfiles no-cliente.' USING ERRCODE = '42501';
        END IF;
        IF COALESCE(pg_catalog.array_length(NEW.custom_permissions, 1), 0) > 0 OR NEW.collaborator_id IS NOT NULL THEN
            RAISE EXCEPTION 'Forbidden: prohibido asignar custom_permissions o collaborator_id.' USING ERRCODE = '42501';
        END IF;
        RETURN NEW;
    END IF;

    -- TG_OP = 'UPDATE'
    v_old_role := pg_catalog.lower(pg_catalog.btrim(COALESCE(OLD.role, '')));
    IF NEW.role IS DISTINCT FROM OLD.role
       OR NEW.custom_permissions IS DISTINCT FROM OLD.custom_permissions
       OR NEW.is_active IS DISTINCT FROM OLD.is_active
       OR NEW.collaborator_id IS DISTINCT FROM OLD.collaborator_id THEN
        RAISE EXCEPTION 'Forbidden: campos privilegiados de perfil bloqueados.' USING ERRCODE = '42501';
    END IF;

    IF v_uid <> OLD.id AND NOT (public.is_staff(v_uid) AND v_old_role = ANY(v_client_roles)) THEN
        RAISE EXCEPTION 'Forbidden: no autorizado para modificar este perfil.' USING ERRCODE = '42501';
    END IF;

    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_profiles_privilege_escalation ON public.profiles;
CREATE TRIGGER trg_guard_profiles_privilege_escalation
BEFORE INSERT OR UPDATE OR DELETE ON public.profiles
FOR EACH ROW EXECUTE FUNCTION public.guard_profiles_privilege_escalation();

-- ============================================================================
-- 3. public.collaborators RLS + Vista no-PII public.collaborators_directory_public (RED-HR-03)
-- ============================================================================
ALTER TABLE public.collaborators ENABLE ROW LEVEL SECURITY;

DO $$
DECLARE
    pol RECORD;
BEGIN
    FOR pol IN
        SELECT policyname
        FROM pg_policies
        WHERE schemaname = 'public' AND tablename = 'collaborators'
    LOOP
        EXECUTE format('DROP POLICY IF EXISTS %I ON public.collaborators', pol.policyname);
    END LOOP;
END $$;

CREATE POLICY "Collaborators HR or own profile select"
ON public.collaborators FOR SELECT
TO authenticated
USING (
    public.is_super_admin(auth.uid())
    OR public.has_hierarchical_permission(auth.uid(), 'admin.hr.manager')
    OR public.has_hierarchical_permission(auth.uid(), 'admin.hr.assistant')
    OR public.has_hierarchical_permission(auth.uid(), 'admin.hr.auditor')
    OR EXISTS (
        SELECT 1
        FROM public.profiles p
        WHERE p.id = auth.uid()
          AND p.collaborator_id = collaborators.id
          AND COALESCE(p.is_active, TRUE) = TRUE
    )
);

CREATE POLICY "Collaborators admin write only"
ON public.collaborators FOR ALL
TO authenticated
USING (public.is_super_admin(auth.uid()))
WITH CHECK (public.is_super_admin(auth.uid()));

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
    NULL::text AS avatar_url
FROM public.collaborators c
WHERE public.is_staff(auth.uid());

REVOKE ALL ON public.collaborators_directory_public FROM anon;
GRANT SELECT ON public.collaborators_directory_public TO authenticated;

-- ============================================================================
-- 4. public.app_settings RLS (RED-HR-02) + 33 claves anon + employee_free_shipping_min = 150000
-- ============================================================================
ALTER TABLE public.app_settings ENABLE ROW LEVEL SECURITY;

DO $$
DECLARE
    pol RECORD;
BEGIN
    FOR pol IN
        SELECT policyname
        FROM pg_policies
        WHERE schemaname = 'public' AND tablename = 'app_settings'
    LOOP
        EXECUTE format('DROP POLICY IF EXISTS %I ON public.app_settings', pol.policyname);
    END LOOP;
END $$;

CREATE POLICY "App settings anon storefront select"
ON public.app_settings FOR SELECT
TO anon
USING (
    key IN (
        'store_status',
        'min_order_hogar',
        'delivery_fee',
        'max_order_hogar_cod',
        'employee_free_shipping_min',
        'employee_delivery_fee',
        'store_vacation_config',
        'enable_cutoff_rules',
        'cutoff_hour_public',
        'allow_sunday_deliveries',
        'allow_holiday_deliveries',
        'b2c_delivery_allowed_days',
        'packaging_fee_enabled',
        'packaging_fee_percentage',
        'packaging_fee_note',
        'geofence_b2c_poly',
        'geofence_b2b_poly',
        'friogan_storefront_mode',
        'enable_b2b_lead_capture',
        'app_logo_url',
        'app_name',
        'primary_color',
        'secondary_color',
        'last_core_sync',
        'global_banner',
        'global_banner_en',
        'contact_phone',
        'hero_image_url',
        'home_catalog_title',
        'home_featured_title',
        'scarcity_locked_skus',
        'b2b_page_content',
        'b2b_page_content_en'
    )
);

CREATE POLICY "App settings authenticated select with HR denylist"
ON public.app_settings FOR SELECT
TO authenticated
USING (
    NOT (key LIKE 'hr_payroll_%' OR key LIKE 'hr_biometrics_%')
    OR public.is_super_admin(auth.uid())
    OR public.has_hierarchical_permission(auth.uid(), 'admin.hr.manager')
    OR public.has_hierarchical_permission(auth.uid(), 'admin.hr.auditor')
    OR (
        public.has_hierarchical_permission(auth.uid(), 'admin.hr.assistant')
        AND NOT (key LIKE 'hr_payroll_payer_%' OR key LIKE 'hr_biometrics_kiosk_token%')
    )
);

CREATE POLICY "App settings staff insert non-HR"
ON public.app_settings FOR INSERT
TO authenticated
WITH CHECK (
    public.is_staff(auth.uid())
    AND NOT (
        key LIKE 'hr_payroll_%'
        OR key LIKE 'hr_biometrics_%'
        OR key IN ('employee_free_shipping_min', 'employee_delivery_fee')
    )
);

CREATE POLICY "App settings staff update non-HR"
ON public.app_settings FOR UPDATE
TO authenticated
USING (
    public.is_staff(auth.uid())
    AND NOT (
        key LIKE 'hr_payroll_%'
        OR key LIKE 'hr_biometrics_%'
        OR key IN ('employee_free_shipping_min', 'employee_delivery_fee')
    )
)
WITH CHECK (
    public.is_staff(auth.uid())
    AND NOT (
        key LIKE 'hr_payroll_%'
        OR key LIKE 'hr_biometrics_%'
        OR key IN ('employee_free_shipping_min', 'employee_delivery_fee')
    )
);

CREATE POLICY "App settings staff delete non-HR"
ON public.app_settings FOR DELETE
TO authenticated
USING (
    public.is_staff(auth.uid())
    AND NOT (
        key LIKE 'hr_payroll_%'
        OR key LIKE 'hr_biometrics_%'
        OR key IN ('employee_free_shipping_min', 'employee_delivery_fee')
    )
);

-- Actualizar mínimo de envío gratis colaborador a $150.000 COP
INSERT INTO public.app_settings (key, value, description)
VALUES ('employee_free_shipping_min', '150000', 'Monto mínimo de pedido (COP) para domicilio gratis a colaboradores (antes de 5% dto)')
ON CONFLICT (key) DO UPDATE SET value = '150000';

-- Semilla idempotente de roles HR en system_roles (sin sobreescribir los existentes)
DO $$
DECLARE
    v_raw TEXT;
    v_arr JSONB := '[]'::jsonb;
    v_changed BOOLEAN := FALSE;
BEGIN
    SELECT value INTO v_raw FROM public.app_settings WHERE key = 'system_roles' LIMIT 1;
    IF v_raw IS NOT NULL AND pg_catalog.btrim(v_raw) <> '' THEN
        v_arr := v_raw::jsonb;
        IF pg_catalog.jsonb_typeof(v_arr) <> 'array' THEN
            RAISE EXCEPTION 'app_settings.system_roles no es un JSON array válido; abortando seed para evitar pérdida de roles.';
        END IF;
    END IF;

    IF NOT EXISTS (SELECT 1 FROM pg_catalog.jsonb_array_elements(v_arr) e WHERE pg_catalog.upper(e->>'value') = 'JEFE DE TALENTO HUMANO') THEN
        v_arr := v_arr || jsonb_build_array(jsonb_build_object('value', 'JEFE DE TALENTO HUMANO', 'label', 'Jefe de Talento Humano', 'permissions', jsonb_build_array('admin.hr.manager')));
        v_changed := TRUE;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_catalog.jsonb_array_elements(v_arr) e WHERE pg_catalog.upper(e->>'value') = 'AUXILIAR DE TALENTO HUMANO') THEN
        v_arr := v_arr || jsonb_build_array(jsonb_build_object('value', 'AUXILIAR DE TALENTO HUMANO', 'label', 'Auxiliar de Talento Humano', 'permissions', jsonb_build_array('admin.hr.assistant')));
        v_changed := TRUE;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_catalog.jsonb_array_elements(v_arr) e WHERE pg_catalog.upper(e->>'value') = 'REVISOR DE TALENTO HUMANO') THEN
        v_arr := v_arr || jsonb_build_array(jsonb_build_object('value', 'REVISOR DE TALENTO HUMANO', 'label', 'Revisor de Talento Humano', 'permissions', jsonb_build_array('admin.hr.auditor')));
        v_changed := TRUE;
    END IF;

    IF v_changed THEN
        INSERT INTO public.app_settings (key, value, description)
        VALUES ('system_roles', v_arr::text, 'Configuración de roles institucionales y permisos base')
        ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value;
    END IF;
END $$;

-- ============================================================================
-- 5. public.payroll_periods y public.payroll_payslips RLS + expansión estados
-- ============================================================================
ALTER TABLE public.payroll_periods ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payroll_payslips ENABLE ROW LEVEL SECURITY;

DO $$
DECLARE
    pol RECORD;
BEGIN
    FOR pol IN
        SELECT policyname, tablename
        FROM pg_policies
        WHERE schemaname = 'public' AND tablename IN ('payroll_periods', 'payroll_payslips')
    LOOP
        EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', pol.policyname, pol.tablename);
    END LOOP;
END $$;

CREATE POLICY "Payroll periods HR select"
ON public.payroll_periods FOR SELECT
TO authenticated
USING (
    public.is_super_admin(auth.uid())
    OR public.has_hierarchical_permission(auth.uid(), 'admin.hr.manager')
    OR public.has_hierarchical_permission(auth.uid(), 'admin.hr.assistant')
    OR public.has_hierarchical_permission(auth.uid(), 'admin.hr.auditor')
);

CREATE POLICY "Payroll payslips HR select"
ON public.payroll_payslips FOR SELECT
TO authenticated
USING (
    public.is_super_admin(auth.uid())
    OR public.has_hierarchical_permission(auth.uid(), 'admin.hr.manager')
    OR public.has_hierarchical_permission(auth.uid(), 'admin.hr.assistant')
    OR public.has_hierarchical_permission(auth.uid(), 'admin.hr.auditor')
);

ALTER TABLE public.payroll_periods
    ADD COLUMN IF NOT EXISTS reopened_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS reopened_by UUID,
    ADD COLUMN IF NOT EXISTS reopen_reason TEXT,
    ADD COLUMN IF NOT EXISTS revision_number INT NOT NULL DEFAULT 1,
    ADD COLUMN IF NOT EXISTS params_snapshot JSONB,
    ADD COLUMN IF NOT EXISTS voided_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS voided_by UUID,
    ADD COLUMN IF NOT EXISTS void_reason TEXT;

DO $$
DECLARE
    con RECORD;
BEGIN
    FOR con IN
        SELECT conname
        FROM pg_constraint
        WHERE conrelid = 'public.payroll_periods'::regclass
          AND contype = 'c'
          AND pg_get_constraintdef(oid) LIKE '%status%'
    LOOP
        EXECUTE format('ALTER TABLE public.payroll_periods DROP CONSTRAINT %I', con.conname);
    END LOOP;
    ALTER TABLE public.payroll_periods
        ADD CONSTRAINT payroll_periods_status_check CHECK (status IN ('draft', 'closed', 'reopened', 'voided'));

    FOR con IN
        SELECT conname
        FROM pg_constraint
        WHERE conrelid = 'public.payroll_payslips'::regclass
          AND contype = 'c'
          AND (pg_get_constraintdef(oid) LIKE '%status%' OR pg_get_constraintdef(oid) LIKE '%days_worked%')
    LOOP
        EXECUTE format('ALTER TABLE public.payroll_payslips DROP CONSTRAINT %I', con.conname);
    END LOOP;
    ALTER TABLE public.payroll_payslips
        ADD CONSTRAINT payroll_payslips_status_check CHECK (status IN ('draft', 'closed', 'reopened', 'voided'));
    ALTER TABLE public.payroll_payslips
        ADD CONSTRAINT payroll_payslips_days_worked_check CHECK (days_worked >= 0 AND days_worked <= 15);
END $$;

-- ============================================================================
-- 6. public.audit_logs RLS para HR Auditor & Manager
-- ============================================================================
DROP POLICY IF EXISTS "Admins and HR auditors can view audit logs" ON public.audit_logs;
DROP POLICY IF EXISTS "Admins can view audit logs" ON public.audit_logs;

CREATE POLICY "Admins and HR auditors can view audit logs"
ON public.audit_logs FOR SELECT
TO authenticated
USING (
    public.is_super_admin(auth.uid())
    OR public.has_hierarchical_permission(auth.uid(), 'admin.dashboard.audit')
    OR (
        (
            public.has_hierarchical_permission(auth.uid(), 'admin.hr.auditor')
            OR public.has_hierarchical_permission(auth.uid(), 'admin.hr.manager')
        )
        AND (
            module IN ('HR', 'PAYROLL', 'BIOMETRICS')
            OR (
                module = 'SECURITY'
                AND (
                    collaborator_id IS NOT NULL
                    OR EXISTS (
                        SELECT 1
                        FROM public.profiles p
                        WHERE p.id::text = (audit_logs.details ->> 'target_profile_id')
                          AND p.collaborator_id IS NOT NULL
                    )
                )
            )
            OR (
                module = 'SETTINGS'
                AND (
                    (audit_logs.details ->> 'key') LIKE 'hr_%'
                    OR (audit_logs.details ->> 'key') LIKE 'employee_%'
                )
            )
        )
    )
);

-- ============================================================================
-- 7. public.hr_segundas_sales (Separación física de Tienda Interna de Segundas)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.hr_segundas_sales (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    collaborator_id UUID NOT NULL REFERENCES public.collaborators(id),
    sale_date DATE NOT NULL,
    product_id UUID NOT NULL REFERENCES public.products(id),
    accounting_id TEXT,
    product_name TEXT NOT NULL,
    quantity NUMERIC(10,3) NOT NULL CHECK (quantity > 0),
    unit TEXT NOT NULL,
    unit_price_cop NUMERIC(14,2) NOT NULL CHECK (unit_price_cop > 0),
    total_cop NUMERIC(14,2) NOT NULL CHECK (total_cop > 0),
    notes TEXT,
    created_by UUID NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    voided_at TIMESTAMPTZ,
    voided_by UUID,
    void_reason TEXT
);

CREATE INDEX IF NOT EXISTS idx_hr_segundas_sales_collab_date
    ON public.hr_segundas_sales (collaborator_id, sale_date);

ALTER TABLE public.hr_segundas_sales ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "HR segundas sales select" ON public.hr_segundas_sales;
CREATE POLICY "HR segundas sales select"
ON public.hr_segundas_sales FOR SELECT
TO authenticated
USING (
    public.is_super_admin(auth.uid())
    OR public.has_hierarchical_permission(auth.uid(), 'admin.hr.manager')
    OR public.has_hierarchical_permission(auth.uid(), 'admin.hr.assistant')
    OR public.has_hierarchical_permission(auth.uid(), 'admin.hr.auditor')
);

-- ============================================================================
-- 8. public.inventory_movements: payroll_include_pre_cutover + CHECK NOT VALID + Trigger Anti-Bypass
-- ============================================================================
ALTER TABLE public.inventory_movements
    ADD COLUMN IF NOT EXISTS payroll_include_pre_cutover BOOLEAN NOT NULL DEFAULT FALSE;

CREATE INDEX IF NOT EXISTS idx_inv_movements_employee_sale_collab
    ON public.inventory_movements (collaborator_id, created_at)
    WHERE reference_type = 'employee_sale';

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conrelid = 'public.inventory_movements'::regclass
          AND conname = 'chk_inventory_movements_employee_sale_collaborator'
    ) THEN
        ALTER TABLE public.inventory_movements
            ADD CONSTRAINT chk_inventory_movements_employee_sale_collaborator
            CHECK (
                reference_type <> 'employee_sale'
                OR collaborator_id IS NOT NULL
                OR notes LIKE '[SIMULACIÓN]%'
            ) NOT VALID;
    END IF;
END $$;

CREATE OR REPLACE FUNCTION public.guard_employee_sale_movements()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_role TEXT := COALESCE(auth.role(), '');
    v_uid UUID := auth.uid();
    v_is_privileged BOOLEAN := FALSE;
    v_old_restricted BOOLEAN := FALSE;
    v_new_restricted BOOLEAN := FALSE;
BEGIN
    IF v_role = 'service_role' OR v_uid IS NULL THEN
        IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
        RETURN NEW;
    END IF;

    v_is_privileged := public.is_super_admin(v_uid) OR public.has_hierarchical_permission(v_uid, 'admin.hr.manager');

    IF TG_OP = 'DELETE' THEN
        v_old_restricted := (OLD.reference_type = 'employee_sale' AND COALESCE(OLD.notes, '') NOT LIKE '[SIMULACIÓN]%');
        IF v_old_restricted AND NOT v_is_privileged THEN
            RAISE EXCEPTION 'Forbidden: movimientos employee_sale protegidos; usar /admin/hr o endpoint servidor.' USING ERRCODE = '42501';
        END IF;
        RETURN OLD;
    END IF;

    IF TG_OP = 'INSERT' THEN
        v_new_restricted := (NEW.reference_type = 'employee_sale' AND COALESCE(NEW.notes, '') NOT LIKE '[SIMULACIÓN]%');
        IF v_new_restricted AND NOT v_is_privileged THEN
            RAISE EXCEPTION 'Forbidden: movimientos employee_sale protegidos; usar /admin/hr o endpoint servidor.' USING ERRCODE = '42501';
        END IF;
        RETURN NEW;
    END IF;

    -- TG_OP = 'UPDATE': evalúa tanto OLD como NEW para impedir evasión mutando reference_type o notes
    v_old_restricted := (OLD.reference_type = 'employee_sale' AND COALESCE(OLD.notes, '') NOT LIKE '[SIMULACIÓN]%');
    v_new_restricted := (NEW.reference_type = 'employee_sale' AND COALESCE(NEW.notes, '') NOT LIKE '[SIMULACIÓN]%');
    IF (v_old_restricted OR v_new_restricted) AND NOT v_is_privileged THEN
        RAISE EXCEPTION 'Forbidden: movimientos employee_sale protegidos; usar /admin/hr o endpoint servidor.' USING ERRCODE = '42501';
    END IF;

    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_employee_sale_movements ON public.inventory_movements;
CREATE TRIGGER trg_guard_employee_sale_movements
BEFORE INSERT OR UPDATE OR DELETE ON public.inventory_movements
FOR EACH ROW EXECUTE FUNCTION public.guard_employee_sale_movements();

-- ============================================================================
-- 9. Triggers de auditoría sobre tablas HR existentes en Ola 1
-- ============================================================================
DROP TRIGGER IF EXISTS trg_audit_collaborators ON public.collaborators;
CREATE TRIGGER trg_audit_collaborators
AFTER INSERT OR UPDATE OR DELETE ON public.collaborators
FOR EACH ROW EXECUTE FUNCTION public.proc_log_audit();

DROP TRIGGER IF EXISTS trg_audit_payroll_periods ON public.payroll_periods;
CREATE TRIGGER trg_audit_payroll_periods
AFTER INSERT OR UPDATE OR DELETE ON public.payroll_periods
FOR EACH ROW EXECUTE FUNCTION public.proc_log_audit();

DROP TRIGGER IF EXISTS trg_audit_payroll_payslips ON public.payroll_payslips;
CREATE TRIGGER trg_audit_payroll_payslips
AFTER INSERT OR UPDATE OR DELETE ON public.payroll_payslips
FOR EACH ROW EXECUTE FUNCTION public.proc_log_audit();

DROP TRIGGER IF EXISTS trg_audit_hr_segundas_sales ON public.hr_segundas_sales;
CREATE TRIGGER trg_audit_hr_segundas_sales
AFTER INSERT OR UPDATE OR DELETE ON public.hr_segundas_sales
FOR EACH ROW EXECUTE FUNCTION public.proc_log_audit();
