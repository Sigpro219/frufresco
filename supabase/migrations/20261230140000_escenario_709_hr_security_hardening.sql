-- Escenario 709 (Ola 1): Blindaje RLS de app_settings.system_roles
-- Preserva billing_% (Escenario 704) y restringe escritura de system_roles exclusivamente a super_admin.

DROP POLICY IF EXISTS "App settings staff insert non-HR" ON public.app_settings;
CREATE POLICY "App settings staff insert non-HR"
ON public.app_settings FOR INSERT
TO authenticated
WITH CHECK (
    public.is_staff(auth.uid())
    AND NOT (
        key LIKE 'hr_payroll_%'
        OR key LIKE 'hr_biometrics_%'
        OR key LIKE 'billing_%'
        OR key = 'system_roles'
        OR key IN ('employee_free_shipping_min', 'employee_delivery_fee')
    )
);

DROP POLICY IF EXISTS "App settings staff update non-HR" ON public.app_settings;
CREATE POLICY "App settings staff update non-HR"
ON public.app_settings FOR UPDATE
TO authenticated
USING (
    public.is_staff(auth.uid())
    AND NOT (
        key LIKE 'hr_payroll_%'
        OR key LIKE 'hr_biometrics_%'
        OR key LIKE 'billing_%'
        OR key = 'system_roles'
        OR key IN ('employee_free_shipping_min', 'employee_delivery_fee')
    )
)
WITH CHECK (
    public.is_staff(auth.uid())
    AND NOT (
        key LIKE 'hr_payroll_%'
        OR key LIKE 'hr_biometrics_%'
        OR key LIKE 'billing_%'
        OR key = 'system_roles'
        OR key IN ('employee_free_shipping_min', 'employee_delivery_fee')
    )
);

DROP POLICY IF EXISTS "App settings staff delete non-HR" ON public.app_settings;
CREATE POLICY "App settings staff delete non-HR"
ON public.app_settings FOR DELETE
TO authenticated
USING (
    public.is_staff(auth.uid())
    AND NOT (
        key LIKE 'hr_payroll_%'
        OR key LIKE 'hr_biometrics_%'
        OR key LIKE 'billing_%'
        OR key = 'system_roles'
        OR key IN ('employee_free_shipping_min', 'employee_delivery_fee')
    )
);

DROP POLICY IF EXISTS "App settings super_admin manage system_roles" ON public.app_settings;
CREATE POLICY "App settings super_admin manage system_roles"
ON public.app_settings FOR ALL
TO authenticated
USING (
    key = 'system_roles'
    AND public.is_super_admin(auth.uid())
)
WITH CHECK (
    key = 'system_roles'
    AND public.is_super_admin(auth.uid())
);
