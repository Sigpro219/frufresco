-- Escenario 627: Sincronización idempotente (Expand-Only) de app_settings['agreement_clients:<master_quote_id>']
-- desde la fuente autoritativa Camino 2 (special_agreement_model_clients), agrupando por master_quote_id.

INSERT INTO public.app_settings (key, value)
SELECT
  'agreement_clients:' || m.master_quote_id::text AS key,
  COALESCE(
    jsonb_agg(DISTINCT c.client_id ORDER BY c.client_id) FILTER (WHERE c.client_id IS NOT NULL),
    '[]'::jsonb
  )::text AS value
FROM public.special_agreement_models m
LEFT JOIN public.special_agreement_model_clients c ON c.model_id = m.id
WHERE m.is_active = true
  AND m.master_quote_id IS NOT NULL
GROUP BY m.master_quote_id
ON CONFLICT (key) DO UPDATE
SET value = EXCLUDED.value;
