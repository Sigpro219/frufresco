-- Escenario 541: Caja Roja Transversal Lean (Jidoka Inverso)
-- Idempotente: seguro de ejecutar múltiples veces en Sandbox y Producción.

CREATE TABLE IF NOT EXISTS public.red_box_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  red_box_code TEXT NOT NULL UNIQUE,
  product_id UUID NOT NULL REFERENCES public.products(id) ON DELETE CASCADE,
  quantity NUMERIC(10,2) NOT NULL CHECK (quantity > 0),
  unit TEXT NOT NULL DEFAULT 'Kg',
  origin_stage TEXT NOT NULL
    CHECK (origin_stage IN ('transporte', 'rectificar', 'alistar', 'recepcion', 'inventario', 'recogida')),
  current_stage TEXT NOT NULL
    CHECK (current_stage IN ('transporte', 'rectificar', 'alistar', 'recepcion', 'inventario', 'recogida', 'compras', 'cerrado')),
  status TEXT NOT NULL DEFAULT 'open_quarantine'
    CHECK (status IN ('open_quarantine', 'replacement_requested', 'returned_to_provider', 'scrapped_merma', 'cleared_ok')),
  quarantine_applied BOOLEAN NOT NULL DEFAULT false,
  reason TEXT NOT NULL
    CHECK (reason IN ('calidad_fuera_estandar', 'dano_manipulacion', 'temperatura_maduracion', 'faltante_empaque', 'otro')),
  notes TEXT NULL,
  evidence_url TEXT NULL,
  order_id UUID NULL REFERENCES public.orders(id) ON DELETE SET NULL,
  order_item_id UUID NULL REFERENCES public.order_items(id) ON DELETE SET NULL,
  purchase_id UUID NULL REFERENCES public.purchases(id) ON DELETE SET NULL,
  provider_id UUID NULL REFERENCES public.providers(id) ON DELETE SET NULL,
  warehouse_id UUID NULL REFERENCES public.warehouses(id) ON DELETE SET NULL,
  detected_by UUID NULL REFERENCES public.profiles(id) ON DELETE SET NULL,
  current_owner_id UUID NULL REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  closed_at TIMESTAMPTZ NULL
);

CREATE INDEX IF NOT EXISTS idx_red_box_items_stage_status
  ON public.red_box_items (current_stage, status, created_at DESC);

CREATE TABLE IF NOT EXISTS public.red_box_transitions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  red_box_id UUID NOT NULL REFERENCES public.red_box_items(id) ON DELETE CASCADE,
  from_stage TEXT NOT NULL,
  to_stage TEXT NOT NULL,
  action TEXT NOT NULL
    CHECK (action IN ('created', 'escalated_upstream', 'replacement_triggered', 'returned_provider', 'scrapped_merma', 'cleared_ok')),
  actor_id UUID NULL REFERENCES public.profiles(id) ON DELETE SET NULL,
  notes TEXT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_red_box_transitions_red_box_id
  ON public.red_box_transitions (red_box_id, created_at ASC);

-- Realtime idempotente para red_box_items
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime'
      AND schemaname = 'public'
      AND tablename = 'red_box_items'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.red_box_items;
  END IF;
END $$;

-- RLS estricto para staff interno (bloquea b2b_client / b2c_client / client)
ALTER TABLE public.red_box_items ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Staff read red_box_items" ON public.red_box_items;
CREATE POLICY "Staff read red_box_items"
  ON public.red_box_items
  FOR SELECT
  TO authenticated
  USING (public.is_staff(auth.uid()));

DROP POLICY IF EXISTS "Staff insert red_box_items" ON public.red_box_items;
CREATE POLICY "Staff insert red_box_items"
  ON public.red_box_items
  FOR INSERT
  TO authenticated
  WITH CHECK (public.is_staff(auth.uid()));

DROP POLICY IF EXISTS "Staff update red_box_items" ON public.red_box_items;
CREATE POLICY "Staff update red_box_items"
  ON public.red_box_items
  FOR UPDATE
  TO authenticated
  USING (public.is_staff(auth.uid()))
  WITH CHECK (public.is_staff(auth.uid()));

ALTER TABLE public.red_box_transitions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Staff read red_box_transitions" ON public.red_box_transitions;
CREATE POLICY "Staff read red_box_transitions"
  ON public.red_box_transitions
  FOR SELECT
  TO authenticated
  USING (public.is_staff(auth.uid()));

DROP POLICY IF EXISTS "Staff insert red_box_transitions" ON public.red_box_transitions;
CREATE POLICY "Staff insert red_box_transitions"
  ON public.red_box_transitions
  FOR INSERT
  TO authenticated
  WITH CHECK (public.is_staff(auth.uid()));
