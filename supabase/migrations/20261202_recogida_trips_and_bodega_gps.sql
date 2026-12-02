-- Escenario 528: Digiturno Capacitado de Recogida (/ops/recogida V1) & Calibración GPS por Bodega
-- Idempotente: seguro de ejecutar múltiples veces en Sandbox y Producción.

ALTER TABLE public.purchases
  ADD COLUMN IF NOT EXISTS pickup_trip_id UUID NULL,
  ADD COLUMN IF NOT EXISTS pickup_claimed_by UUID NULL REFERENCES public.profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS pickup_claimed_at TIMESTAMPTZ NULL,
  ADD COLUMN IF NOT EXISTS pickup_loaded_at TIMESTAMPTZ NULL;

CREATE INDEX IF NOT EXISTS idx_purchases_pending_pickup_trip
  ON public.purchases (status, pickup_trip_id)
  WHERE voided_at IS NULL;

-- Semilla inicial de configuración (app_settings.value es TEXT JSON-serializado)
INSERT INTO public.app_settings (key, value)
VALUES (
  'recogida_config',
  '{"cart_capacity_kg":200,"ready_threshold_pct":70,"small_lot_threshold_kg":25,"max_cluster_radius_m":250,"urgent_minutes_before":15,"bodega_coords":{}}'
)
ON CONFLICT (key) DO NOTHING;

-- RPC atómico para calibración GPS silenciosa por Bodega (evita last-write-wins y bloqueos RLS)
CREATE OR REPLACE FUNCTION public.merge_recogida_bodega_gps(
  p_bodega_key TEXT,
  p_lat DOUBLE PRECISION,
  p_lng DOUBLE PRECISION
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_raw TEXT;
  v_cfg JSONB;
  v_coords JSONB;
  v_prev JSONB;
  v_samples INT;
  v_old_lat DOUBLE PRECISION;
  v_old_lng DOUBLE PRECISION;
  v_new_lat DOUBLE PRECISION;
  v_new_lng DOUBLE PRECISION;
  v_next_entry JSONB;
  v_default CONSTANT JSONB := '{"cart_capacity_kg":200,"ready_threshold_pct":70,"small_lot_threshold_kg":25,"max_cluster_radius_m":250,"urgent_minutes_before":15,"bodega_coords":{}}'::JSONB;
BEGIN
  IF p_bodega_key IS NULL OR btrim(p_bodega_key) = '' THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'empty_bodega_key');
  END IF;

  IF p_lat IS NULL OR p_lng IS NULL OR p_lat < -90 OR p_lat > 90 OR p_lng < -180 OR p_lng > 180 THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'invalid_coordinates');
  END IF;

  SELECT value INTO v_raw
  FROM public.app_settings
  WHERE key = 'recogida_config'
  FOR UPDATE;

  IF v_raw IS NULL OR btrim(v_raw) = '' THEN
    v_cfg := v_default;
  ELSE
    BEGIN
      v_cfg := v_raw::JSONB;
    EXCEPTION WHEN OTHERS THEN
      v_cfg := v_default;
    END;
  END IF;

  v_coords := COALESCE(v_cfg -> 'bodega_coords', '{}'::JSONB);
  v_prev := v_coords -> p_bodega_key;

  IF v_prev IS NULL THEN
    v_samples := 1;
    v_new_lat := p_lat;
    v_new_lng := p_lng;
  ELSE
    v_samples := LEAST(100, COALESCE((v_prev ->> 'samples')::INT, 1));
    v_old_lat := COALESCE((v_prev ->> 'lat')::DOUBLE PRECISION, p_lat);
    v_old_lng := COALESCE((v_prev ->> 'lng')::DOUBLE PRECISION, p_lng);
    v_new_lat := ((v_old_lat * v_samples) + p_lat) / (v_samples + 1);
    v_new_lng := ((v_old_lng * v_samples) + p_lng) / (v_samples + 1);
    v_samples := LEAST(100, v_samples + 1);
  END IF;

  v_next_entry := jsonb_build_object(
    'lat', round(v_new_lat::NUMERIC, 7),
    'lng', round(v_new_lng::NUMERIC, 7),
    'samples', v_samples,
    'updated_at', to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
  );

  v_coords := jsonb_set(v_coords, ARRAY[p_bodega_key], v_next_entry, true);
  v_cfg := jsonb_set(v_cfg, ARRAY['bodega_coords'], v_coords, true);

  INSERT INTO public.app_settings (key, value)
  VALUES ('recogida_config', v_cfg::TEXT)
  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value;

  RETURN jsonb_build_object('ok', true, 'bodega_key', p_bodega_key, 'entry', v_next_entry);
END;
$$;

GRANT EXECUTE ON FUNCTION public.merge_recogida_bodega_gps(TEXT, DOUBLE PRECISION, DOUBLE PRECISION) TO authenticated;
