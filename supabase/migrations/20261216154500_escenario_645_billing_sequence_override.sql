-- ============================================================================
-- Escenario 645: Sincronización Controlada de Consecutivos DIAN con World Office
-- RPC transaccional atómico bajo pg_advisory_xact_lock compartido con Escenario 629
-- ============================================================================

CREATE OR REPLACE FUNCTION public.override_billing_sequence_number(
    p_is_credit_note boolean,
    p_new_next_number bigint,
    p_reason text,
    p_confirm_large_jump boolean DEFAULT false,
    p_actor_user_id uuid DEFAULT NULL,
    p_actor_name text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_setting_key text;
    v_prefix_key text;
    v_prefix text;
    v_max_raw bigint := 0;
    v_min_allowed bigint := 1;
    v_current_next bigint := 1;
    v_skipped_from_emitted bigint := 0;
    v_delta_from_current bigint := 0;
    v_clean_reason text;
    v_actor_name text;
    v_candidate_collab_id uuid := NULL;
    v_collab_id uuid := NULL;
BEGIN
    v_clean_reason := TRIM(COALESCE(p_reason, ''));
    IF LENGTH(v_clean_reason) < 10 THEN
        RAISE EXCEPTION 'El motivo es obligatorio (mínimo 10 caracteres).';
    END IF;

    IF p_new_next_number IS NULL OR p_new_next_number < 1 THEN
        RAISE EXCEPTION 'El nuevo consecutivo debe ser un entero positivo (>= 1).';
    END IF;

    v_setting_key := CASE WHEN COALESCE(p_is_credit_note, false) THEN 'billing_nc_next_number' ELSE 'billing_invoice_next_number' END;
    v_prefix_key := CASE WHEN COALESCE(p_is_credit_note, false) THEN 'billing_nc_prefix' ELSE 'billing_invoice_prefix' END;

    -- Lock exclusivo compartido con emit_billing_invoices_batch y rewind_billing_sequence_on_cut_delete
    PERFORM pg_advisory_xact_lock(hashtext('billing_seq_' || v_setting_key));

    SELECT COALESCE(
        (SELECT NULLIF(UPPER(TRIM(value)), '') FROM public.app_settings WHERE key = v_prefix_key),
        CASE WHEN COALESCE(p_is_credit_note, false) THEN 'DMC' ELSE 'FV' END
    ) INTO v_prefix;

    SELECT COALESCE(MAX(invoice_number_raw), 0)
    INTO v_max_raw
    FROM public.billing_invoices
    WHERE invoice_prefix = v_prefix
      AND invoice_number_raw IS NOT NULL;

    v_min_allowed := v_max_raw + 1;

    SELECT COALESCE(
        (SELECT NULLIF(TRIM(value), '')::bigint FROM public.app_settings WHERE key = v_setting_key),
        v_min_allowed
    ) INTO v_current_next;

    IF p_new_next_number < v_min_allowed THEN
        RAISE EXCEPTION 'El consecutivo %-% no puede ser menor al mínimo disponible (%-%) porque ya existen documentos emitidos hasta %-%.',
            v_prefix, p_new_next_number, v_prefix, v_min_allowed, v_prefix, v_max_raw;
    END IF;

    IF p_new_next_number = v_current_next THEN
        RAISE EXCEPTION 'El nuevo consecutivo (%-%) es igual al próximo consecutivo vigente.', v_prefix, p_new_next_number;
    END IF;

    v_skipped_from_emitted := p_new_next_number - v_min_allowed;
    v_delta_from_current := p_new_next_number - v_current_next;

    IF v_skipped_from_emitted > 5 AND NOT COALESCE(p_confirm_large_jump, false) THEN
        RAISE EXCEPTION 'El ajuste salta % consecutivos respecto al último emitido (%-%). Requiere confirmación explícita.',
            v_skipped_from_emitted, v_prefix, v_max_raw;
    END IF;

    INSERT INTO public.app_settings (key, value, description, updated_at)
    VALUES (
        v_setting_key,
        p_new_next_number::text,
        CASE WHEN COALESCE(p_is_credit_note, false)
            THEN 'Próximo consecutivo Nota Crédito (Sincronizado WO)'
            ELSE 'Próximo consecutivo Factura de Venta (Sincronizado WO)'
        END,
        NOW()
    )
    ON CONFLICT (key) DO UPDATE
    SET value = EXCLUDED.value,
        updated_at = NOW();

    -- Resolución segura de collaborator_id vía profiles.collaborator_id -> public.collaborators(id)
    IF p_actor_user_id IS NOT NULL THEN
        SELECT p.collaborator_id
        INTO v_candidate_collab_id
        FROM public.profiles p
        WHERE p.id = p_actor_user_id
        LIMIT 1;

        IF v_candidate_collab_id IS NOT NULL THEN
            SELECT c.id
            INTO v_collab_id
            FROM public.collaborators c
            WHERE c.id = v_candidate_collab_id
            LIMIT 1;
        END IF;
    END IF;

    v_actor_name := COALESCE(NULLIF(TRIM(p_actor_name), ''), 'Staff FruFresco');

    INSERT INTO public.audit_logs (
        action,
        module,
        collaborator_id,
        collaborator_name,
        details
    ) VALUES (
        'MANUAL_SEQUENCE_OVERRIDE',
        'BILLING',
        v_collab_id,
        v_actor_name,
        jsonb_build_object(
            'setting_key', v_setting_key,
            'prefix', v_prefix,
            'is_credit_note', COALESCE(p_is_credit_note, false),
            'previous_next_number', v_current_next,
            'new_next_number', p_new_next_number,
            'max_emitted_raw', v_max_raw,
            'min_allowed', v_min_allowed,
            'skipped_from_emitted', v_skipped_from_emitted,
            'delta_from_current', v_delta_from_current,
            'reason', v_clean_reason,
            'actor_user_id', p_actor_user_id
        )
    );

    RETURN jsonb_build_object(
        'setting_key', v_setting_key,
        'prefix', v_prefix,
        'is_credit_note', COALESCE(p_is_credit_note, false),
        'previous_next_number', v_current_next,
        'new_next_number', p_new_next_number,
        'max_emitted_raw', v_max_raw,
        'min_allowed', v_min_allowed,
        'skipped_from_emitted', v_skipped_from_emitted,
        'delta_from_current', v_delta_from_current,
        'reason', v_clean_reason
    );
END;
$$;

REVOKE ALL ON FUNCTION public.override_billing_sequence_number(boolean, bigint, text, boolean, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.override_billing_sequence_number(boolean, bigint, text, boolean, uuid, text) TO service_role;
