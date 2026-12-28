-- Escenario 676: Portal Institucional B2B Editorial, Solicitudes de Acceso y Blindaje RLS
-- Migración Expand-Only (idempotente)

-- 1. Tabla de solicitudes de acceso B2B (Zero-Leak)
CREATE TABLE IF NOT EXISTS public.b2b_access_requests (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    requester_name TEXT NOT NULL,
    company_hint TEXT,
    email TEXT NOT NULL,
    phone TEXT NOT NULL,
    matched_profile_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    match_type TEXT NOT NULL CHECK (match_type IN ('email', 'phone', 'both')),
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
    resolved_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
    resolved_at TIMESTAMPTZ,
    resolution_notes TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_b2b_access_requests_status_created
    ON public.b2b_access_requests (status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_b2b_access_requests_email_pending
    ON public.b2b_access_requests (email)
    WHERE status = 'pending';

CREATE INDEX IF NOT EXISTS idx_b2b_access_requests_phone_pending
    ON public.b2b_access_requests (phone)
    WHERE status = 'pending';

ALTER TABLE public.b2b_access_requests ENABLE ROW LEVEL SECURITY;
-- Sin políticas para anon ni authenticated: acceso exclusivo vía SUPABASE_SERVICE_ROLE_KEY en /api/b2b/access-requests.

-- 2. Funciones auxiliares SECURITY DEFINER para RLS
CREATE OR REPLACE FUNCTION public.is_internal_staff(p_uid UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
    SELECT EXISTS (
        SELECT 1
        FROM public.profiles p
        WHERE p.id = p_uid
          AND COALESCE(p.is_active, true) = true
          AND LOWER(COALESCE(p.role, '')) NOT IN ('', 'b2b_client', 'b2c_client', 'client')
    );
$$;

CREATE OR REPLACE FUNCTION public.can_read_b2b_quote(p_uid UUID, p_quote_id UUID, p_client_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
    SELECT
        public.is_internal_staff(p_uid)
        OR EXISTS (
            WITH authorized_profiles AS (
                -- Membresías activas N:M
                SELECT m.profile_id AS pid
                FROM public.b2b_client_memberships m
                WHERE m.user_id = p_uid
                  AND m.is_active = true
                UNION
                SELECT p.parent_id AS pid
                FROM public.b2b_client_memberships m
                JOIN public.profiles p ON p.id = m.profile_id
                WHERE m.user_id = p_uid
                  AND m.is_active = true
                  AND p.parent_id IS NOT NULL
                UNION
                SELECT ch.id AS pid
                FROM public.b2b_client_memberships m
                JOIN public.profiles ch ON ch.parent_id = m.profile_id
                WHERE m.user_id = p_uid
                  AND m.is_active = true
                  AND m.scope = 'parent_and_branches'
                  AND COALESCE(ch.is_active, true) = true
                UNION
                -- Perfil legacy 1:1
                SELECT p.id AS pid
                FROM public.profiles p
                WHERE p.id = p_uid
                  AND p.role = 'b2b_client'
                  AND COALESCE(p.is_active, true) = true
                UNION
                SELECT p.parent_id AS pid
                FROM public.profiles p
                WHERE p.id = p_uid
                  AND p.role = 'b2b_client'
                  AND COALESCE(p.is_active, true) = true
                  AND p.parent_id IS NOT NULL
            )
            SELECT 1
            FROM authorized_profiles ap
            WHERE ap.pid = p_client_id
               OR EXISTS (
                   SELECT 1
                   FROM public.special_agreement_model_clients samc
                   JOIN public.special_agreement_models sam ON sam.id = samc.model_id
                   WHERE samc.client_id = ap.pid
                     AND sam.master_quote_id = p_quote_id
               )
        );
$$;

-- 3. Endurecimiento RLS en public.quotes
DROP POLICY IF EXISTS "Allow read to quotes" ON public.quotes;
DROP POLICY IF EXISTS "Allow authenticated manage to quotes" ON public.quotes;
DROP POLICY IF EXISTS "quotes_staff_all" ON public.quotes;
DROP POLICY IF EXISTS "quotes_client_select_own" ON public.quotes;

CREATE POLICY "quotes_staff_all"
    ON public.quotes
    FOR ALL
    TO authenticated
    USING (public.is_internal_staff(auth.uid()))
    WITH CHECK (public.is_internal_staff(auth.uid()));

CREATE POLICY "quotes_client_select_own"
    ON public.quotes
    FOR SELECT
    TO authenticated
    USING (public.can_read_b2b_quote(auth.uid(), id, client_id));

-- 4. Endurecimiento RLS en public.quote_items (100% cerrado a Staff)
DROP POLICY IF EXISTS "Allow read to quote items" ON public.quote_items;
DROP POLICY IF EXISTS "Allow authenticated manage to quote items" ON public.quote_items;
DROP POLICY IF EXISTS "quote_items_staff_all" ON public.quote_items;

CREATE POLICY "quote_items_staff_all"
    ON public.quote_items
    FOR ALL
    TO authenticated
    USING (public.is_internal_staff(auth.uid()))
    WITH CHECK (public.is_internal_staff(auth.uid()));

-- 5. Endurecimiento RLS en public.customer_service_pqrs
DROP POLICY IF EXISTS "Enable all for authenticated on pqrs" ON public.customer_service_pqrs;
DROP POLICY IF EXISTS "pqrs_staff_all" ON public.customer_service_pqrs;
DROP POLICY IF EXISTS "pqrs_client_select_own" ON public.customer_service_pqrs;
DROP POLICY IF EXISTS "pqrs_client_insert_own" ON public.customer_service_pqrs;

CREATE POLICY "pqrs_staff_all"
    ON public.customer_service_pqrs
    FOR ALL
    TO authenticated
    USING (public.is_internal_staff(auth.uid()))
    WITH CHECK (public.is_internal_staff(auth.uid()));

CREATE POLICY "pqrs_client_select_own"
    ON public.customer_service_pqrs
    FOR SELECT
    TO authenticated
    USING (
        client_id = auth.uid()
        OR EXISTS (
            SELECT 1
            FROM public.b2b_client_memberships m
            WHERE m.user_id = auth.uid()
              AND m.is_active = true
              AND (
                  m.profile_id = customer_service_pqrs.client_id
                  OR (
                      m.scope = 'parent_and_branches'
                      AND EXISTS (
                          SELECT 1
                          FROM public.profiles ch
                          WHERE ch.id = customer_service_pqrs.client_id
                            AND ch.parent_id = m.profile_id
                      )
                  )
              )
        )
    );

CREATE POLICY "pqrs_client_insert_own"
    ON public.customer_service_pqrs
    FOR INSERT
    TO authenticated
    WITH CHECK (
        client_id = auth.uid()
        OR EXISTS (
            SELECT 1
            FROM public.b2b_client_memberships m
            WHERE m.user_id = auth.uid()
              AND m.is_active = true
              AND m.can_order = true
              AND m.profile_id = customer_service_pqrs.client_id
        )
    );
