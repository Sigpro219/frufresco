-- Escenario 629: Motor de Asignación Contigua Cero-Vacíos de Facturación (FV + NC/DMC)
-- 1. Backfill idempotente de registros históricos en billing_invoices con invoice_number_raw NULL o prefijo residual 'SETT'
UPDATE public.billing_invoices bi
SET
    invoice_prefix = split_part(bi.invoice_number, '-', 1),
    invoice_number_raw = substring(bi.invoice_number FROM '-([0-9]+)$')::bigint,
    due_date = COALESCE(bi.due_date, (bi.created_at AT TIME ZONE 'America/Bogota')::date, (NOW() AT TIME ZONE 'America/Bogota')::date)
WHERE (bi.invoice_number_raw IS NULL OR bi.invoice_prefix = 'SETT')
  AND bi.invoice_number ~ '^[A-Za-z]+-[0-9]+$'
  AND NOT EXISTS (
      SELECT 1
      FROM public.billing_invoices existing
      WHERE existing.id <> bi.id
        AND existing.invoice_prefix = split_part(bi.invoice_number, '-', 1)
        AND existing.invoice_number_raw = substring(bi.invoice_number FROM '-([0-9]+)$')::bigint
  );

-- 2. Blindaje físico único por (invoice_prefix, invoice_number_raw)
CREATE UNIQUE INDEX IF NOT EXISTS idx_billing_invoices_prefix_raw_unique
    ON public.billing_invoices (invoice_prefix, invoice_number_raw)
    WHERE invoice_number_raw IS NOT NULL;

-- 3. RPC Transaccional Único: emite lote contiguo bajo pg_advisory_xact_lock sin quemar consecutivos ante fallo
CREATE OR REPLACE FUNCTION public.emit_billing_invoices_batch(
    p_cut_id uuid,
    p_is_credit_note boolean,
    p_prefix text,
    p_items jsonb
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
    v_floor bigint;
    v_max_raw bigint;
    v_start_num bigint;
    v_next_num bigint;
    v_item record;
    v_raw_num bigint;
    v_inv_num text;
    v_ins record;
    v_created jsonb := '[]'::jsonb;
    v_count integer;
BEGIN
    IF p_cut_id IS NULL THEN
        RAISE EXCEPTION 'p_cut_id es obligatorio';
    END IF;

    IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
        RAISE EXCEPTION 'p_items debe ser un arreglo JSON no vacío';
    END IF;

    v_setting_key := CASE WHEN COALESCE(p_is_credit_note, false) THEN 'billing_nc_next_number' ELSE 'billing_invoice_next_number' END;
    v_prefix_key := CASE WHEN COALESCE(p_is_credit_note, false) THEN 'billing_nc_prefix' ELSE 'billing_invoice_prefix' END;

    -- Lock exclusivo por secuencia (FV o NC) durante toda la transacción
    PERFORM pg_advisory_xact_lock(hashtext('billing_seq_' || v_setting_key));

    SELECT COALESCE(
        NULLIF(UPPER(TRIM(p_prefix)), ''),
        (SELECT NULLIF(UPPER(TRIM(value)), '') FROM public.app_settings WHERE key = v_prefix_key),
        CASE WHEN COALESCE(p_is_credit_note, false) THEN 'DMC' ELSE 'FV' END
    ) INTO v_prefix;

    SELECT COALESCE(
        (SELECT NULLIF(TRIM(value), '')::bigint FROM public.app_settings WHERE key = v_setting_key),
        1
    ) INTO v_floor;

    SELECT COALESCE(MAX(invoice_number_raw), 0)
    INTO v_max_raw
    FROM public.billing_invoices
    WHERE invoice_prefix = v_prefix
      AND invoice_number_raw IS NOT NULL;

    v_start_num := GREATEST(v_max_raw + 1, v_floor);
    v_count := jsonb_array_length(p_items);

    FOR v_item IN
        SELECT
            elem,
            ord
        FROM jsonb_array_elements(p_items) WITH ORDINALITY AS t(elem, ord)
    LOOP
        v_raw_num := v_start_num + (v_item.ord - 1);
        v_inv_num := v_prefix || '-' || v_raw_num::text;

        INSERT INTO public.billing_invoices (
            order_id,
            cut_id,
            invoice_number,
            invoice_prefix,
            invoice_number_raw,
            is_credit_note,
            parent_invoice_id,
            total_base,
            total_tax,
            total_final,
            status,
            payment_status,
            due_date
        ) VALUES (
            (v_item.elem->>'order_id')::uuid,
            p_cut_id,
            v_inv_num,
            v_prefix,
            v_raw_num,
            COALESCE(p_is_credit_note, false),
            NULLIF(v_item.elem->>'parent_invoice_id', '')::uuid,
            COALESCE((v_item.elem->>'total_base')::numeric, 0),
            COALESCE((v_item.elem->>'total_tax')::numeric, 0),
            COALESCE((v_item.elem->>'total_final')::numeric, 0),
            'pending',
            COALESCE(NULLIF(v_item.elem->>'payment_status', ''), 'pending'),
            COALESCE(NULLIF(v_item.elem->>'due_date', '')::date, (NOW() AT TIME ZONE 'America/Bogota')::date)
        )
        RETURNING id, order_id, invoice_number, invoice_prefix, invoice_number_raw
        INTO v_ins;

        v_created := v_created || jsonb_build_object(
            'id', v_ins.id,
            'order_id', v_ins.order_id,
            'invoice_number', v_ins.invoice_number,
            'invoice_prefix', v_ins.invoice_prefix,
            'invoice_number_raw', v_ins.invoice_number_raw
        );
    END LOOP;

    v_next_num := v_start_num + v_count;

    INSERT INTO public.app_settings (key, value, updated_at)
    VALUES (v_setting_key, v_next_num::text, NOW())
    ON CONFLICT (key) DO UPDATE
    SET value = EXCLUDED.value,
        updated_at = NOW();

    RETURN jsonb_build_object(
        'start_num', v_start_num,
        'next_num', v_next_num,
        'prefix', v_prefix,
        'invoices', v_created
    );
END;
$$;

-- 4. RPC Rebobinado Seguro al Anular un Corte (protegido por el mismo lock transaccional)
CREATE OR REPLACE FUNCTION public.rewind_billing_sequence_on_cut_delete(
    p_is_credit_note boolean,
    p_min_raw bigint,
    p_max_raw bigint
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_setting_key text;
    v_current_next bigint;
BEGIN
    v_setting_key := CASE WHEN COALESCE(p_is_credit_note, false) THEN 'billing_nc_next_number' ELSE 'billing_invoice_next_number' END;
    PERFORM pg_advisory_xact_lock(hashtext('billing_seq_' || v_setting_key));

    SELECT COALESCE(NULLIF(TRIM(value), '')::bigint, 0)
    INTO v_current_next
    FROM public.app_settings
    WHERE key = v_setting_key;

    IF p_min_raw IS NOT NULL AND p_max_raw IS NOT NULL AND (p_max_raw + 1 = v_current_next) THEN
        INSERT INTO public.app_settings (key, value, updated_at)
        VALUES (v_setting_key, p_min_raw::text, NOW())
        ON CONFLICT (key) DO UPDATE
        SET value = EXCLUDED.value,
            updated_at = NOW();

        RETURN jsonb_build_object('rewound', true, 'next_num', p_min_raw);
    END IF;

    RETURN jsonb_build_object('rewound', false, 'next_num', v_current_next);
END;
$$;

GRANT EXECUTE ON FUNCTION public.emit_billing_invoices_batch(uuid, boolean, text, jsonb) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.rewind_billing_sequence_on_cut_delete(boolean, bigint, bigint) TO authenticated, service_role;
