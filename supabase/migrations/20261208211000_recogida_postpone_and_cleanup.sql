-- Escenario 580: Saneamiento pre-digital y rezagos (>48h) en purchases
-- Nota: usa estado terminal cerrado 'received_ok' (NUNCA 'picked_up') para evitar inundar /ops/recepcion.

UPDATE public.purchases
SET status = 'received_ok'
WHERE status = 'pending_pickup'
  AND voided_at IS NULL
  AND (
    is_pre_digital_entry IS TRUE
    OR created_at < NOW() - INTERVAL '48 hours'
  );
