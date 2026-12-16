-- Migration: Governance Blackbox Status & System Exceptions (Escenario 644)
-- Expand-Only idempotent migration (PostgreSQL / Supabase)

-- 1. Expand public.system_telemetry_errors with lifecycle status & fingerprint index
ALTER TABLE public.system_telemetry_errors
    ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'open';

ALTER TABLE public.system_telemetry_errors
    ADD COLUMN IF NOT EXISTS resolved_at TIMESTAMPTZ;

ALTER TABLE public.system_telemetry_errors
    ADD COLUMN IF NOT EXISTS resolved_by UUID;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conname = 'system_telemetry_errors_status_check'
          AND conrelid = 'public.system_telemetry_errors'::regclass
    ) THEN
        ALTER TABLE public.system_telemetry_errors
            ADD CONSTRAINT system_telemetry_errors_status_check
            CHECK (status IN ('open', 'acknowledged', 'resolved'));
    END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_system_telemetry_errors_fingerprint
    ON public.system_telemetry_errors ((metadata->>'fingerprint'));

CREATE INDEX IF NOT EXISTS idx_system_telemetry_errors_status_created
    ON public.system_telemetry_errors (status, created_at DESC);

-- Note: Intentionally NO RLS UPDATE policy for authenticated on system_telemetry_errors.
-- Status updates happen exclusively through server-side PATCH /api/admin/governance/incidents/[id] (service_role).

-- 2. Create public.system_exceptions for governed temporary exceptions
CREATE TABLE IF NOT EXISTS public.system_exceptions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    rule_code TEXT NOT NULL,
    requester_id UUID NOT NULL,
    requester_name TEXT NOT NULL,
    target_entity_type TEXT NOT NULL,
    target_entity_id TEXT,
    target_summary TEXT NOT NULL,
    reason TEXT NOT NULL,
    impact_snapshot JSONB NOT NULL DEFAULT '{}'::jsonb,
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'consumed', 'expired')),
    scope_type TEXT NOT NULL DEFAULT 'single_use' CHECK (scope_type IN ('single_use', 'time_window')),
    expires_at TIMESTAMPTZ,
    reviewed_by UUID,
    reviewed_by_name TEXT,
    reviewed_at TIMESTAMPTZ,
    review_note TEXT,
    consumed_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_system_exceptions_status_created
    ON public.system_exceptions (status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_system_exceptions_requester_rule
    ON public.system_exceptions (requester_id, rule_code, status);

ALTER TABLE public.system_exceptions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Allow staff to view system_exceptions" ON public.system_exceptions;
CREATE POLICY "Allow staff to view system_exceptions"
ON public.system_exceptions FOR SELECT
TO authenticated
USING (public.is_staff(auth.uid()));

-- Note: Mutations on public.system_exceptions happen exclusively through server-side endpoints (service_role).

-- 3. Atomic RPC to validate and consume a system exception safely under concurrency
CREATE OR REPLACE FUNCTION public.consume_system_exception(
    p_exception_id UUID,
    p_actor_id UUID,
    p_rule_code TEXT,
    p_target_entity_id TEXT DEFAULT NULL
)
RETURNS TABLE (
    consumed BOOLEAN,
    message TEXT,
    exception_id UUID,
    scope_type TEXT
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_row public.system_exceptions%ROWTYPE;
BEGIN
    SELECT *
    INTO v_row
    FROM public.system_exceptions
    WHERE id = p_exception_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RETURN QUERY SELECT FALSE, 'Permiso especial no encontrado.'::TEXT, p_exception_id, NULL::TEXT;
        RETURN;
    END IF;

    IF v_row.requester_id <> p_actor_id THEN
        RETURN QUERY SELECT FALSE, 'Este permiso especial pertenece a otro usuario.'::TEXT, v_row.id, v_row.scope_type;
        RETURN;
    END IF;

    IF v_row.rule_code <> p_rule_code THEN
        RETURN QUERY SELECT FALSE, 'Este permiso especial no corresponde a esta regla operativa.'::TEXT, v_row.id, v_row.scope_type;
        RETURN;
    END IF;

    IF v_row.target_entity_id IS NOT NULL
       AND p_target_entity_id IS NOT NULL
       AND v_row.target_entity_id <> p_target_entity_id THEN
        RETURN QUERY SELECT FALSE, 'Este permiso especial fue autorizado para otro cliente o entidad.'::TEXT, v_row.id, v_row.scope_type;
        RETURN;
    END IF;

    IF v_row.status <> 'approved' THEN
        RETURN QUERY SELECT FALSE, ('El permiso especial ya no está disponible (estado: ' || v_row.status || ').')::TEXT, v_row.id, v_row.scope_type;
        RETURN;
    END IF;

    IF v_row.expires_at IS NOT NULL AND v_row.expires_at <= NOW() THEN
        UPDATE public.system_exceptions
        SET status = 'expired'
        WHERE id = v_row.id;

        RETURN QUERY SELECT FALSE, 'El permiso especial ha vencido.'::TEXT, v_row.id, v_row.scope_type;
        RETURN;
    END IF;

    IF v_row.scope_type = 'single_use' THEN
        UPDATE public.system_exceptions
        SET status = 'consumed',
            consumed_at = NOW()
        WHERE id = v_row.id;
    END IF;

    RETURN QUERY SELECT TRUE, 'Permiso especial validado correctamente.'::TEXT, v_row.id, v_row.scope_type;
END;
$$;
