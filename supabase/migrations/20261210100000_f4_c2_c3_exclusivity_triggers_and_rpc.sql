-- ============================================================================
-- Escenario 521 (F4): Exclusividad Mutua Camino 2 XOR Camino 3 por client_id,
-- Excepción Independiente por Sede, Triggers Físicos y RPC sin Expansión Ciega
-- ============================================================================

-- 1. Saneamiento previo de las 5 Casas Matrices en colisión directa
--    (Conserva LAO KAO S.A. en Camino 2 y sus sedes #195 / #228 en Camino 3)
DELETE FROM public.special_agreement_model_clients
WHERE client_id IN (
    'da168bbb-69a4-4c8e-a0db-ab13348cad08', -- SERVICIOS ALIMENTICIOS ALDIMARK SAS
    '1a175cf0-1afc-4b2e-8a30-3df8a6ba8d77', -- CORPORACION CLUB PUERTO PENALISA
    '5935230e-b912-42c8-bac0-6d6bd5a8a64f', -- COLEGIO SAN JORGE DE INGLATERRA
    'b4ec7cf7-210d-4e91-8be6-ef1a03f2ffe0', -- INVERLEOKA S A
    '1bb2300c-b8a7-4cd1-947d-1527bc100303'  -- HOTEL ARTISAN CALLE 72 S.A.S
);

-- 2. Sincronizar valid_until de special_agreement_models desde su master_quote_id
UPDATE public.special_agreement_models m
SET valid_until = q.valid_until,
    updated_at = now()
FROM public.quotes q
WHERE m.master_quote_id = q.id
  AND q.valid_until IS NOT NULL
  AND (m.valid_until IS NULL OR q.valid_until > m.valid_until);

-- 3. Capa 1: Trigger en Camino 2 (special_agreement_model_clients)
CREATE OR REPLACE FUNCTION public.fn_prevent_c2_when_c3_active()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
    IF NEW.client_id IS NOT NULL AND EXISTS (
        SELECT 1
        FROM public.quotes q
        WHERE q.client_id = NEW.client_id
          AND q.status = 'agreement'
          AND NOT EXISTS (
              SELECT 1
              FROM public.special_agreement_models m
              WHERE m.master_quote_id = q.id
          )
    ) THEN
        RAISE EXCEPTION 'CONFLICTO_EXCLUSIVIDAD_C2_C3: El cliente % ya tiene un acuerdo individual activo en Camino 3', NEW.client_id
            USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_prevent_c2_when_c3_active ON public.special_agreement_model_clients;
CREATE TRIGGER trg_prevent_c2_when_c3_active
    BEFORE INSERT OR UPDATE OF client_id, model_id
    ON public.special_agreement_model_clients
    FOR EACH ROW
    EXECUTE FUNCTION public.fn_prevent_c2_when_c3_active();

-- 4. Capa 1: Trigger en Camino 3 (quotes)
CREATE OR REPLACE FUNCTION public.fn_prevent_c3_when_c2_active()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
    IF NEW.status = 'agreement'
       AND NEW.client_id IS NOT NULL
       AND NOT EXISTS (
           SELECT 1
           FROM public.special_agreement_models m
           WHERE m.master_quote_id = NEW.id
       )
       AND EXISTS (
           SELECT 1
           FROM public.special_agreement_model_clients samc
           WHERE samc.client_id = NEW.client_id
       ) THEN
        RAISE EXCEPTION 'CONFLICTO_EXCLUSIVIDAD_C2_C3: El cliente % ya pertenece a una Lista Maestra en Camino 2', NEW.client_id
            USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_prevent_c3_when_c2_active ON public.quotes;
CREATE TRIGGER trg_prevent_c3_when_c2_active
    BEFORE INSERT OR UPDATE OF status, client_id
    ON public.quotes
    FOR EACH ROW
    EXECUTE FUNCTION public.fn_prevent_c3_when_c2_active();

-- 5. RPC actualizado sin expansión ciega y con limpieza previa al INSERT
CREATE OR REPLACE FUNCTION public.apply_special_agreement_to_clients(
    p_model_id text,
    p_start_date date,
    p_valid_until date,
    p_selected_client_ids uuid[]
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
    v_master_quote_id uuid;
    v_target_ids uuid[];
    v_client_id uuid;
    v_applied_count integer := 0;
BEGIN
    SELECT master_quote_id INTO v_master_quote_id
    FROM public.special_agreement_models
    WHERE id = p_model_id;

    -- Opera estrictamente sobre los client_id explícitos (sin expansión ciega a parent_id ni sedes hijas)
    SELECT COALESCE(array_agg(DISTINCT x), ARRAY[]::uuid[])
    INTO v_target_ids
    FROM unnest(COALESCE(p_selected_client_ids, ARRAY[]::uuid[])) AS x
    WHERE x IS NOT NULL;

    UPDATE public.special_agreement_models
    SET start_date = p_start_date,
        valid_until = p_valid_until,
        updated_at = now()
    WHERE id = p_model_id;

    IF v_master_quote_id IS NOT NULL THEN
        UPDATE public.quotes
        SET start_date = p_start_date,
            valid_until = p_valid_until,
            updated_at = now()
        WHERE id = v_master_quote_id;

        INSERT INTO public.app_settings (key, value, description, updated_at)
        VALUES (
            'agreement_clients:' || v_master_quote_id::text,
            to_jsonb(v_target_ids)::text,
            'Clientes vinculados al modelo especial ' || p_model_id,
            now()
        )
        ON CONFLICT (key) DO UPDATE SET
            value = EXCLUDED.value,
            updated_at = now();
    END IF;

    -- Limpiar llaves legacy en profiles.logistics_data de clientes desvinculados
    UPDATE public.profiles pr
    SET logistics_data = (COALESCE(pr.logistics_data, '{}'::jsonb) - 'active_master_agreement_id') - 'special_agreement_model_id'
    WHERE pr.id IN (
        SELECT samc.client_id
        FROM public.special_agreement_model_clients samc
        WHERE samc.model_id = p_model_id
          AND NOT (samc.client_id = ANY(v_target_ids))
    );

    -- Depurar clientes desmarcados del padrón del modelo
    DELETE FROM public.special_agreement_model_clients
    WHERE model_id = p_model_id
      AND NOT (client_id = ANY(v_target_ids));

    IF array_length(v_target_ids, 1) > 0 THEN
        -- Degradar acuerdos individuales conflictivos ANTES del INSERT para cumplir trg_prevent_c2_when_c3_active
        UPDATE public.quotes q
        SET status = 'superseded',
            updated_at = now()
        WHERE q.client_id = ANY(v_target_ids)
          AND q.status = 'agreement'
          AND (v_master_quote_id IS NULL OR q.id <> v_master_quote_id)
          AND NOT EXISTS (
              SELECT 1
              FROM public.special_agreement_models m
              WHERE m.master_quote_id = q.id
          );

        FOREACH v_client_id IN ARRAY v_target_ids LOOP
            INSERT INTO public.special_agreement_model_clients (
                model_id,
                client_id,
                is_default_selected,
                last_applied_at,
                last_applied_quote_id
            )
            VALUES (p_model_id, v_client_id, true, now(), v_master_quote_id)
            ON CONFLICT (model_id, client_id) DO UPDATE SET
                is_default_selected = true,
                last_applied_at = now(),
                last_applied_quote_id = COALESCE(v_master_quote_id, public.special_agreement_model_clients.last_applied_quote_id);

            v_applied_count := v_applied_count + 1;
        END LOOP;
    END IF;

    RETURN jsonb_build_object(
        'success', true,
        'model_id', p_model_id,
        'master_quote_id', v_master_quote_id,
        'applied_clients_count', v_applied_count,
        'start_date', p_start_date,
        'valid_until', p_valid_until
    );
END;
$$;
