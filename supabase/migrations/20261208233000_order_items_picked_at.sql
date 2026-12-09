-- Escenario 582-A: Columna picked_at en order_items para medición real de ritmo (kg/min) en truckRiskEngine (582-B)
ALTER TABLE public.order_items
  ADD COLUMN IF NOT EXISTS picked_at TIMESTAMPTZ NULL;
