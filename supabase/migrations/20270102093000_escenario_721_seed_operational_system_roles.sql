-- Migration: Escenario 721 — Seed Idempotente, Expand-Only & Fail-Closed de las 9 Plantillas Operativas Canónicas en app_settings.system_roles
-- Compuerta 5: 14 dígitos, aditiva, sin alterar RLS de system_exceptions ni has_hierarchical_permission (alcance exclusivo del Escenario 716).

DO $$
DECLARE
    v_raw TEXT;
    v_existing JSONB := '[]'::jsonb;
    v_canon JSONB := '[
        {"value":"COMPRADOR","label":"Comprador de Plaza","color":"#0F766E","permissions":["ops.compras","ops.gastos"]},
        {"value":"CONDUCTOR","label":"Conductor de Ruta","color":"#1D4ED8","permissions":["ops.driver","ops.recogida"]},
        {"value":"AUX DE RUTA","label":"Auxiliar de Ruta","color":"#2563EB","permissions":["ops.driver","ops.recogida"]},
        {"value":"AUX DE BODEGA","label":"Auxiliar de Bodega","color":"#047857","permissions":["ops.picking.terminal","ops.recepcion","ops.procesados"]},
        {"value":"LIDER DE LISTA","label":"Líder de Lista","color":"#0D9488","permissions":["ops.picking","ops.picking.dashboard","ops.recepcion","ops.compras"]},
        {"value":"LIDER DE INVENTARIO","label":"Líder de Inventario","color":"#0369A1","permissions":["admin.commercial.inventory","ops.inventory","ops.recepcion","ops.recepcion.supervisor","ops.picking.dashboard"]},
        {"value":"COORDINADOR DE OPERACIONES","label":"Coordinador de Operaciones","color":"#B45309","permissions":["admin.transport.approve","admin.logistics.staging-spaces.edit","ops.rectificacion.approve","ops.control-caja.approve","ops.picking.dashboard","ops.compras","ops.recogida","ops.recepcion.supervisor","ops.roles.delegate"]},
        {"value":"GESTION DE PEDIDOS","label":"Gestión de Pedidos","color":"#4338CA","permissions":["admin.orders","admin.orders.history","admin.orders.create","admin.orders.loading","admin.orders.contingency","admin.clients.view"]},
        {"value":"ANALISTA DE CALIDAD","label":"Analista de Calidad y PQR","color":"#7C3AED","permissions":["admin.customer-service","admin.customer-service.novedades","admin.customer-service.rca","admin.customer-service.rnc","ops.devoluciones","ops.recepcion"]}
    ]'::jsonb;
    v_role JSONB;
    v_exists BOOLEAN;
BEGIN
    SELECT value INTO v_raw
    FROM public.app_settings
    WHERE key = 'system_roles'
    LIMIT 1;

    -- Regla Fail-Closed: jamás resetear silenciosamente a '[]' si system_roles contiene JSON corrupto
    IF v_raw IS NOT NULL AND pg_catalog.btrim(v_raw) <> '' THEN
        v_existing := v_raw::jsonb;
        IF pg_catalog.jsonb_typeof(v_existing) <> 'array' THEN
            RAISE EXCEPTION 'app_settings.system_roles no es un arreglo JSON válido; migración abortada.';
        END IF;
    END IF;

    FOR v_role IN SELECT * FROM pg_catalog.jsonb_array_elements(v_canon) LOOP
        SELECT EXISTS (
            SELECT 1
            FROM pg_catalog.jsonb_array_elements(v_existing) AS elem
            WHERE pg_catalog.upper(pg_catalog.btrim(COALESCE(elem->>'value', '')))
                = pg_catalog.upper(pg_catalog.btrim(COALESCE(v_role->>'value', '')))
        ) INTO v_exists;

        IF NOT v_exists THEN
            v_existing := v_existing || pg_catalog.jsonb_build_array(v_role);
        END IF;
    END LOOP;

    INSERT INTO public.app_settings (key, value, updated_at)
    VALUES ('system_roles', v_existing::text, pg_catalog.now())
    ON CONFLICT (key) DO UPDATE
    SET value = EXCLUDED.value,
        updated_at = EXCLUDED.updated_at;
END;
$$;
