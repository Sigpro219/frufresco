-- ============================================================================
-- Hotfix RLS: Evita recursión infinita (42P17) en policy SELECT de public.profiles
-- Encapsula la lectura de parent_id en helper SECURITY DEFINER con search_path = ''
-- Idempotente y Expand-Only.
-- ============================================================================

CREATE OR REPLACE FUNCTION public.get_my_parent_id(user_id UUID)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_parent_id UUID;
BEGIN
    IF user_id IS NULL THEN
        RETURN NULL;
    END IF;

    SELECT p.parent_id
    INTO v_parent_id
    FROM public.profiles p
    WHERE p.id = user_id;

    RETURN v_parent_id;
END;
$$;

REVOKE ALL ON FUNCTION public.get_my_parent_id(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_my_parent_id(UUID) TO authenticated, service_role;

DROP POLICY IF EXISTS "Profiles select own siblings or staff" ON public.profiles;
CREATE POLICY "Profiles select own siblings or staff"
ON public.profiles FOR SELECT
TO authenticated
USING (
    auth.uid() = id
    OR (
        parent_id IS NOT NULL
        AND parent_id = public.get_my_parent_id(auth.uid())
    )
    OR public.is_staff(auth.uid())
);
