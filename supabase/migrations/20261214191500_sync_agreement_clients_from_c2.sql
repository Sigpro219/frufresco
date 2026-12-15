-- Escenario 627: Sincronización idempotente (Expand-Only) de app_settings['agreement_clients:<master_quote_id>']
-- desde la fuente autoritativa Camino 2 (special_agreement_model_clients).

INSERT INTO public.app_settings (key, value)
SELECT
  'agreement_clients:' || m.master_quote_id AS key,
  COALESCE(
    (
      SELECT jsonb_agg(DISTINCT c.client_id ORDER BY c.client_id)
      FROM public.special_agreement_model_clients c
      WHERE c.model_id = m.id
    ),
    '[]'::jsonb
  )::text AS value
FROM public.special_agreement_models m
WHERE m.is_active = true
  AND m.master_quote_id IS NOT NULL
ON CONFLICT (key) DO UPDATE
SET value = EXCLUDED.value;
