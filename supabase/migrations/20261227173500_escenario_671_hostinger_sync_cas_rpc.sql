-- Escenario 671: Lease CAS atómico y avance monotónico de lastSyncedUid para Hostinger IMAP Sync (Canal 3)
-- 100% Expand-Only: no altera ni borra tablas/columnas existentes.

CREATE OR REPLACE FUNCTION public.acquire_hostinger_sync_lease(
  p_key text,
  p_owner_token text,
  p_now_ms bigint,
  p_lease_ms bigint,
  p_cooldown_ms bigint,
  p_force boolean,
  p_default_account text,
  p_default_epoch text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_raw text;
  v_state jsonb;
  v_lease_exp_ms bigint;
  v_last_run_ms bigint;
  v_new_lease_iso text;
  v_now_iso text;
  v_last_uid bigint;
  v_account text;
  v_epoch text;
  v_uid_validity bigint;
BEGIN
  -- Serialize concurrent callers for this exact settings key
  INSERT INTO public.app_settings (key, value)
  VALUES (
    p_key,
    jsonb_build_object(
      'account', p_default_account,
      'lastSyncedUid', 0,
      'lastRunAt', NULL,
      'inFlightUntil', NULL,
      'ownerToken', NULL,
      'uidValidity', NULL,
      'transitionEpochAt', p_default_epoch,
      'totalIngested', 0
    )::text
  )
  ON CONFLICT (key) DO NOTHING;

  SELECT value INTO v_raw
  FROM public.app_settings
  WHERE key = p_key
  FOR UPDATE;

  BEGIN
    v_state := COALESCE(v_raw, '{}')::jsonb;
  EXCEPTION WHEN OTHERS THEN
    v_state := '{}'::jsonb;
  END;

  v_account := COALESCE(NULLIF(v_state->>'account', ''), p_default_account);
  v_epoch := COALESCE(NULLIF(v_state->>'transitionEpochAt', ''), p_default_epoch);
  v_last_uid := COALESCE(NULLIF(v_state->>'lastSyncedUid', '')::bigint, 0);
  v_uid_validity := CASE
    WHEN NULLIF(v_state->>'uidValidity', '') ~ '^\d+$' THEN (v_state->>'uidValidity')::bigint
    ELSE NULL
  END;

  -- Check active lease
  IF NULLIF(v_state->>'inFlightUntil', '') IS NOT NULL THEN
    BEGIN
      v_lease_exp_ms := (EXTRACT(EPOCH FROM (v_state->>'inFlightUntil')::timestamptz) * 1000)::bigint;
      IF v_lease_exp_ms > p_now_ms THEN
        RETURN jsonb_build_object(
          'acquired', false,
          'reason', 'Distributed lease lock active until ' || (v_state->>'inFlightUntil'),
          'state', v_state
        );
      END IF;
    EXCEPTION WHEN OTHERS THEN
      -- Malformed timestamp -> fail-open and reacquire
    END;
  END IF;

  -- Check cooldown unless forced
  IF NOT COALESCE(p_force, false) AND NULLIF(v_state->>'lastRunAt', '') IS NOT NULL THEN
    BEGIN
      v_last_run_ms := (EXTRACT(EPOCH FROM (v_state->>'lastRunAt')::timestamptz) * 1000)::bigint;
      IF (p_now_ms - v_last_run_ms) < p_cooldown_ms THEN
        RETURN jsonb_build_object(
          'acquired', false,
          'reason', 'Cooldown active (< ' || p_cooldown_ms || 'ms since last sync)',
          'state', v_state
        );
      END IF;
    EXCEPTION WHEN OTHERS THEN
      -- Ignore malformed lastRunAt
    END;
  END IF;

  v_now_iso := to_char(to_timestamp(p_now_ms / 1000.0) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
  v_new_lease_iso := to_char(to_timestamp((p_now_ms + p_lease_ms) / 1000.0) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');

  v_state := v_state || jsonb_build_object(
    'account', v_account,
    'lastSyncedUid', v_last_uid,
    'uidValidity', v_uid_validity,
    'transitionEpochAt', v_epoch,
    'inFlightUntil', v_new_lease_iso,
    'ownerToken', p_owner_token,
    'leaseAcquiredAt', v_now_iso
  );

  UPDATE public.app_settings
  SET value = v_state::text, updated_at = now()
  WHERE key = p_key;

  RETURN jsonb_build_object(
    'acquired', true,
    'state', v_state
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.update_hostinger_sync_progress(
  p_key text,
  p_owner_token text,
  p_account text,
  p_uid_validity bigint,
  p_new_uid bigint,
  p_ingested_delta integer,
  p_last_run_iso text,
  p_release boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_raw text;
  v_state jsonb;
  v_cur_owner text;
  v_cur_account text;
  v_cur_validity bigint;
  v_cur_uid bigint;
  v_cur_total bigint;
  v_next_uid bigint;
  v_reset_cursor boolean := false;
BEGIN
  SELECT value INTO v_raw
  FROM public.app_settings
  WHERE key = p_key
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('updated', false, 'reason', 'state_missing');
  END IF;

  BEGIN
    v_state := COALESCE(v_raw, '{}')::jsonb;
  EXCEPTION WHEN OTHERS THEN
    v_state := '{}'::jsonb;
  END;

  v_cur_owner := NULLIF(v_state->>'ownerToken', '');
  -- Never let a stale Lambda overwrite or release after a lease changed or was released
  IF p_owner_token IS NULL OR v_cur_owner IS DISTINCT FROM p_owner_token THEN
    RETURN jsonb_build_object('updated', false, 'reason', 'owner_mismatch', 'state', v_state);
  END IF;

  v_cur_account := NULLIF(v_state->>'account', '');
  v_cur_uid := CASE
    WHEN NULLIF(v_state->>'lastSyncedUid', '') ~ '^\d+$' THEN (v_state->>'lastSyncedUid')::bigint
    ELSE 0
  END;
  v_cur_total := CASE
    WHEN NULLIF(v_state->>'totalIngested', '') ~ '^\d+$' THEN (v_state->>'totalIngested')::bigint
    ELSE 0
  END;
  v_cur_validity := CASE
    WHEN NULLIF(v_state->>'uidValidity', '') ~ '^\d+$' THEN (v_state->>'uidValidity')::bigint
    ELSE NULL
  END;

  IF (p_account IS NOT NULL AND v_cur_account IS NOT NULL AND lower(p_account) <> lower(v_cur_account))
     OR (p_uid_validity IS NOT NULL AND v_cur_validity IS NOT NULL AND p_uid_validity <> v_cur_validity) THEN
    v_reset_cursor := true;
  END IF;

  IF v_reset_cursor THEN
    v_next_uid := GREATEST(0, COALESCE(p_new_uid, 0));
  ELSE
    v_next_uid := GREATEST(v_cur_uid, COALESCE(p_new_uid, 0));
  END IF;

  v_state := v_state || jsonb_build_object(
    'account', COALESCE(NULLIF(p_account, ''), v_cur_account),
    'uidValidity', COALESCE(p_uid_validity, v_cur_validity),
    'lastSyncedUid', v_next_uid,
    'totalIngested', v_cur_total + GREATEST(0, COALESCE(p_ingested_delta, 0)),
    'lastRunAt', COALESCE(NULLIF(p_last_run_iso, ''), v_state->>'lastRunAt')
  );

  IF COALESCE(p_release, false) THEN
    v_state := v_state || jsonb_build_object('inFlightUntil', NULL, 'ownerToken', NULL);
  END IF;

  UPDATE public.app_settings
  SET value = v_state::text, updated_at = now()
  WHERE key = p_key;

  RETURN jsonb_build_object('updated', true, 'state', v_state);
END;
$$;

REVOKE ALL ON FUNCTION public.acquire_hostinger_sync_lease(text, text, bigint, bigint, bigint, boolean, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.acquire_hostinger_sync_lease(text, text, bigint, bigint, bigint, boolean, text, text) TO service_role;

REVOKE ALL ON FUNCTION public.update_hostinger_sync_progress(text, text, text, bigint, bigint, integer, text, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.update_hostinger_sync_progress(text, text, text, bigint, bigint, integer, text, boolean) TO service_role;
