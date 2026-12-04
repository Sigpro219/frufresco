-- Escenario 536: Habilitar roles operativos ('operations', 'COORDINADOR DE OPERACIONES')
-- para asignar efectivo diario y verificar cierres de caja desde Transporte -> Compras & Caja.

CREATE OR REPLACE FUNCTION public.guard_cash_budget_buyer_update()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    caller_role TEXT;
BEGIN
    IF auth.uid() IS NULL THEN
        RETURN NEW;
    END IF;

    caller_role := public.get_my_profile_role(auth.uid());

    IF caller_role = ANY (ARRAY[
        'admin',
        'sys_admin',
        'web_admin',
        'operations',
        'COORDINADOR DE OPERACIONES',
        'TESORERO',
        'LIDER DE CARTERA'
    ]) THEN
        RETURN NEW;
    END IF;

    IF NEW.amount IS DISTINCT FROM OLD.amount
       OR NEW.rollover_in_amount IS DISTINCT FROM OLD.rollover_in_amount
       OR NEW.rollover_streak_days IS DISTINCT FROM OLD.rollover_streak_days
       OR NEW.buyer_id IS DISTINCT FROM OLD.buyer_id
       OR NEW.target_date IS DISTINCT FROM OLD.target_date THEN
        RAISE EXCEPTION 'Operación denegada: solo Administración o Coordinación de Operaciones puede modificar montos, arrastre, comprador o fecha de un presupuesto.';
    END IF;

    IF OLD.status = 'pending_acceptance' AND NEW.status IN ('accepted', 'disputed') THEN
        RETURN NEW;
    END IF;

    IF OLD.status IN ('accepted', 'authorized') AND NEW.status = 'pending_close' THEN
        RETURN NEW;
    END IF;

    RAISE EXCEPTION 'Transición de estado de caja no permitida (% -> %) para el rol %.', OLD.status, NEW.status, COALESCE(caller_role, 'unknown');
END;
$$;

DROP POLICY IF EXISTS "Allow treasury and admins to manage cash_budgets" ON public.cash_budgets;
CREATE POLICY "Allow treasury and admins to manage cash_budgets"
ON public.cash_budgets FOR ALL
TO authenticated
USING (
    public.get_my_profile_role(auth.uid()) = ANY (ARRAY[
        'admin'::text,
        'sys_admin'::text,
        'web_admin'::text,
        'operations'::text,
        'COORDINADOR DE OPERACIONES'::text,
        'LIDER DE CARTERA'::text,
        'TESORERO'::text
    ])
)
WITH CHECK (
    public.get_my_profile_role(auth.uid()) = ANY (ARRAY[
        'admin'::text,
        'sys_admin'::text,
        'web_admin'::text,
        'operations'::text,
        'COORDINADOR DE OPERACIONES'::text,
        'LIDER DE CARTERA'::text,
        'TESORERO'::text
    ])
);
