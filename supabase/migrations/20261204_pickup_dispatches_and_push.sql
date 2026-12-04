-- Escenario 540: Despacho Manual en Tablet, Notificaciones PWA/Realtime y Cierre Acoplado en Recepción
-- Idempotente: seguro de ejecutar múltiples veces en Sandbox y Producción.

CREATE TABLE IF NOT EXISTS public.pickup_dispatches (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  dispatch_code TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'assigned'
    CHECK (status IN ('assigned', 'accepted', 'delivered_awaiting_reception', 'received_closed', 'cancelled')),
  assigned_by UUID NULL REFERENCES public.profiles(id) ON DELETE SET NULL,
  assigned_to UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  total_estimated_kg NUMERIC(10,2) NOT NULL DEFAULT 0,
  item_count INT NOT NULL DEFAULT 0,
  notes TEXT NULL,
  assigned_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  accepted_at TIMESTAMPTZ NULL,
  delivered_at TIMESTAMPTZ NULL,
  received_closed_at TIMESTAMPTZ NULL
);

CREATE INDEX IF NOT EXISTS idx_pickup_dispatches_status_assigned_to
  ON public.pickup_dispatches (status, assigned_to, assigned_at DESC);

ALTER TABLE public.purchases
  ADD COLUMN IF NOT EXISTS pickup_dispatch_id UUID NULL REFERENCES public.pickup_dispatches(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_purchases_pickup_dispatch_id
  ON public.purchases (pickup_dispatch_id)
  WHERE pickup_dispatch_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.push_subscriptions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  endpoint TEXT NOT NULL UNIQUE,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  user_agent TEXT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_push_subscriptions_user_id
  ON public.push_subscriptions (user_id);

-- Habilitar Realtime idempotente para pickup_dispatches
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime'
      AND schemaname = 'public'
      AND tablename = 'pickup_dispatches'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.pickup_dispatches;
  END IF;
END $$;

-- RLS para pickup_dispatches (personal autenticado)
ALTER TABLE public.pickup_dispatches ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Allow read pickup_dispatches for authenticated" ON public.pickup_dispatches;
CREATE POLICY "Allow read pickup_dispatches for authenticated"
  ON public.pickup_dispatches
  FOR SELECT
  TO authenticated
  USING (true);

DROP POLICY IF EXISTS "Allow insert pickup_dispatches for authenticated" ON public.pickup_dispatches;
CREATE POLICY "Allow insert pickup_dispatches for authenticated"
  ON public.pickup_dispatches
  FOR INSERT
  TO authenticated
  WITH CHECK (true);

DROP POLICY IF EXISTS "Allow update pickup_dispatches for authenticated" ON public.pickup_dispatches;
CREATE POLICY "Allow update pickup_dispatches for authenticated"
  ON public.pickup_dispatches
  FOR UPDATE
  TO authenticated
  USING (true)
  WITH CHECK (true);

-- RLS para push_subscriptions (estricto por usuario)
ALTER TABLE public.push_subscriptions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users manage own push_subscriptions" ON public.push_subscriptions;
CREATE POLICY "Users manage own push_subscriptions"
  ON public.push_subscriptions
  FOR ALL
  TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);
