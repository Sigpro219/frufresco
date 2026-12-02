-- Escenario 526: Gobernanza CEO de Compras & Caja Partida Doble + Firma Táctil Opcional
-- Migración aditiva Zero-Downtime sobre public.cash_budgets y public.purchases

-- 1. Drop dinámico de cualquier CHECK existente sobre cash_budgets.status
DO $$
DECLARE
    c_record RECORD;
BEGIN
    FOR c_record IN
        SELECT conname
        FROM pg_constraint
        WHERE conrelid = 'public.cash_budgets'::regclass
          AND contype = 'c'
          AND pg_get_constraintdef(oid) ILIKE '%status%'
    LOOP
        EXECUTE format('ALTER TABLE public.cash_budgets DROP CONSTRAINT IF EXISTS %I', c_record.conname);
    END LOOP;
END $$;

-- 2. Columnas aditivas en public.cash_budgets (identidad canónica profiles.id)
ALTER TABLE public.cash_budgets
    ADD COLUMN IF NOT EXISTS buyer_id UUID REFERENCES public.profiles(id),
    ADD COLUMN IF NOT EXISTS buyer_name TEXT,
    ADD COLUMN IF NOT EXISTS rollover_in_amount NUMERIC DEFAULT 0,
    ADD COLUMN IF NOT EXISTS rollover_streak_days INTEGER DEFAULT 0,
    ADD COLUMN IF NOT EXISTS accepted_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS accepted_by UUID,
    ADD COLUMN IF NOT EXISTS dispute_note TEXT,
    ADD COLUMN IF NOT EXISTS declared_return_amount NUMERIC DEFAULT 0,
    ADD COLUMN IF NOT EXISTS declared_rollover_amount NUMERIC DEFAULT 0,
    ADD COLUMN IF NOT EXISTS closed_verified_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS closed_verified_by UUID;

-- 3. Nuevo CHECK sobre cash_budgets.status (retrocompatible + máquina de estados partida doble)
ALTER TABLE public.cash_budgets
    ADD CONSTRAINT cash_budgets_status_check
    CHECK (status IN (
        'authorized',
        'pending',
        'closed',
        'pending_acceptance',
        'accepted',
        'pending_close',
        'closed_verified',
        'disputed'
    ));

-- 4. Columnas aditivas en public.purchases (firma táctil opcional + contra-asiento inmutable)
ALTER TABLE public.purchases
    ADD COLUMN IF NOT EXISTS vendor_signature_data TEXT,
    ADD COLUMN IF NOT EXISTS voided_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS void_reason TEXT;

-- 5. Trigger de inmutabilidad BEFORE UPDATE para proteger campos financieros contra alteración por compradores
CREATE OR REPLACE FUNCTION public.guard_cash_budget_buyer_update()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    caller_role TEXT;
BEGIN
    -- Si la llamada viene sin sesión de usuario (ej. service_role / migración), permitir
    IF auth.uid() IS NULL THEN
        RETURN NEW;
    END IF;

    caller_role := public.get_my_profile_role(auth.uid());

    IF caller_role = ANY (ARRAY['admin', 'sys_admin', 'web_admin', 'TESORERO', 'LIDER DE CARTERA']) THEN
        RETURN NEW;
    END IF;

    -- Compradores / roles operativos no pueden mutar montos base ni destinatario ni fecha
    IF NEW.amount IS DISTINCT FROM OLD.amount
       OR NEW.rollover_in_amount IS DISTINCT FROM OLD.rollover_in_amount
       OR NEW.rollover_streak_days IS DISTINCT FROM OLD.rollover_streak_days
       OR NEW.buyer_id IS DISTINCT FROM OLD.buyer_id
       OR NEW.target_date IS DISTINCT FROM OLD.target_date THEN
        RAISE EXCEPTION 'Operación denegada: solo Tesorería o Administración puede modificar montos, arrastre, comprador o fecha de un presupuesto.';
    END IF;

    -- Transiciones válidas para compradores
    IF OLD.status = 'pending_acceptance' AND NEW.status IN ('accepted', 'disputed') THEN
        RETURN NEW;
    END IF;

    IF OLD.status IN ('accepted', 'authorized') AND NEW.status = 'pending_close' THEN
        RETURN NEW;
    END IF;

    RAISE EXCEPTION 'Transición de estado de caja no permitida (% -> %) para el rol %.', OLD.status, NEW.status, COALESCE(caller_role, 'unknown');
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_cash_budget_buyer_update ON public.cash_budgets;
CREATE TRIGGER trg_guard_cash_budget_buyer_update
    BEFORE UPDATE ON public.cash_budgets
    FOR EACH ROW
    EXECUTE FUNCTION public.guard_cash_budget_buyer_update();

-- 6. Políticas RLS en public.cash_budgets (incluyendo COMPRADOR y TESORERO)
ALTER TABLE public.cash_budgets ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Allow staff to manage cash_budgets" ON public.cash_budgets;
DROP POLICY IF EXISTS "Allow buyers and ops staff to read cash_budgets" ON public.cash_budgets;
DROP POLICY IF EXISTS "Allow treasury and admins to manage cash_budgets" ON public.cash_budgets;
DROP POLICY IF EXISTS "Allow buyers to accept or close own cash_budgets" ON public.cash_budgets;

CREATE POLICY "Allow buyers and ops staff to read cash_budgets"
ON public.cash_budgets FOR SELECT
TO authenticated
USING (
    public.get_my_profile_role(auth.uid()) = ANY (ARRAY[
        'admin'::text,
        'sys_admin'::text,
        'web_admin'::text,
        'operations'::text,
        'LIDER DE CARTERA'::text,
        'LIDER DE INVENTARIO'::text,
        'COORDINADOR DE OPERACIONES'::text,
        'TESORERO'::text,
        'COMPRADOR'::text
    ])
);

CREATE POLICY "Allow treasury and admins to manage cash_budgets"
ON public.cash_budgets FOR ALL
TO authenticated
USING (
    public.get_my_profile_role(auth.uid()) = ANY (ARRAY[
        'admin'::text,
        'sys_admin'::text,
        'web_admin'::text,
        'operations'::text,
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
        'LIDER DE CARTERA'::text,
        'TESORERO'::text
    ])
);

CREATE POLICY "Allow buyers to accept or close own cash_budgets"
ON public.cash_budgets FOR UPDATE
TO authenticated
USING (
    public.get_my_profile_role(auth.uid()) = ANY (ARRAY[
        'COMPRADOR'::text,
        'COORDINADOR DE OPERACIONES'::text,
        'LIDER DE INVENTARIO'::text,
        'operations'::text
    ])
    AND (buyer_id = auth.uid() OR buyer_id IS NULL)
)
WITH CHECK (
    status = ANY (ARRAY['accepted'::text, 'disputed'::text, 'pending_close'::text])
);
