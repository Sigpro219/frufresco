-- Migration: Harden public.providers RLS (is_staff only) + Create system_telemetry_errors (Caja Negra)
-- Escenario 559

-- 1. Hardening RLS on public.providers: remove permissive `auth.uid() IS NOT NULL`
ALTER TABLE public.providers ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Allow staff to manage providers" ON public.providers;

CREATE POLICY "Allow staff to manage providers"
ON public.providers FOR ALL
TO authenticated
USING (public.is_staff(auth.uid()))
WITH CHECK (public.is_staff(auth.uid()));

-- 2. Caja Negra: Forensic Error Telemetry Table ($0 Supabase native)
CREATE TABLE IF NOT EXISTS public.system_telemetry_errors (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    source TEXT NOT NULL DEFAULT 'client',
    severity TEXT NOT NULL DEFAULT 'error',
    module TEXT,
    route TEXT,
    error_message TEXT NOT NULL,
    error_stack TEXT,
    user_id UUID,
    user_role TEXT,
    metadata JSONB NOT NULL DEFAULT '{}'::jsonb
);

CREATE INDEX IF NOT EXISTS idx_system_telemetry_errors_created_at
    ON public.system_telemetry_errors (created_at DESC);

CREATE INDEX IF NOT EXISTS idx_system_telemetry_errors_module
    ON public.system_telemetry_errors (module, created_at DESC);

ALTER TABLE public.system_telemetry_errors ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Allow authenticated users to report telemetry errors" ON public.system_telemetry_errors;
CREATE POLICY "Allow authenticated users to report telemetry errors"
ON public.system_telemetry_errors FOR INSERT
TO authenticated
WITH CHECK (
    auth.uid() IS NOT NULL
    AND (user_id IS NULL OR user_id = auth.uid())
);

DROP POLICY IF EXISTS "Allow staff to view telemetry errors" ON public.system_telemetry_errors;
CREATE POLICY "Allow staff to view telemetry errors"
ON public.system_telemetry_errors FOR SELECT
TO authenticated
USING (public.is_staff(auth.uid()));
