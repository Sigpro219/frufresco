-- Escenario 594: Membresías Multi-Sede & Roles SoD para Portal B2B (Expand-Only)
-- Separa identidad (auth.users) de entidad comercial (profiles) manteniendo compatibilidad 1:1.

CREATE TABLE IF NOT EXISTS public.b2b_client_memberships (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    profile_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    b2b_role TEXT NOT NULL CHECK (b2b_role IN ('corporate_admin', 'branch_buyer')),
    can_order BOOLEAN NOT NULL DEFAULT false,
    scope TEXT NOT NULL CHECK (scope IN ('self', 'parent_and_branches')),
    is_active BOOLEAN NOT NULL DEFAULT true,
    created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT uq_b2b_client_memberships_user_profile UNIQUE (user_id, profile_id),
    CONSTRAINT chk_b2b_role_invariants CHECK (
        (b2b_role = 'corporate_admin' AND can_order = false AND scope = 'parent_and_branches')
        OR
        (b2b_role = 'branch_buyer' AND can_order = true AND scope = 'self')
    )
);

CREATE INDEX IF NOT EXISTS idx_b2b_client_memberships_user_id
    ON public.b2b_client_memberships(user_id)
    WHERE is_active = true;

CREATE INDEX IF NOT EXISTS idx_b2b_client_memberships_profile_id
    ON public.b2b_client_memberships(profile_id);

ALTER TABLE public.b2b_client_memberships ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "b2b_memberships_select_own" ON public.b2b_client_memberships;
CREATE POLICY "b2b_memberships_select_own"
    ON public.b2b_client_memberships
    FOR SELECT
    USING (auth.uid() = user_id);
