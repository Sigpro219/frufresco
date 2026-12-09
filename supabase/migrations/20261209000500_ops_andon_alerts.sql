-- Migración Aditiva (Expand-Only) — Escenario 583: Torre de Control Andon Inter-Módulos
CREATE TABLE IF NOT EXISTS public.ops_andon_alerts (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    operational_date DATE NOT NULL,
    route_id UUID NOT NULL REFERENCES public.routes(id) ON DELETE CASCADE,
    product_id UUID NOT NULL REFERENCES public.products(id) ON DELETE CASCADE,
    stage TEXT NOT NULL CHECK (
        stage IN (
            'ESCASO_EN_PLAZA',
            'EN_MUELLE',
            'EN_RUTA',
            'SIN_RECOGER',
            'SIN_COMPRAR',
            'MANUAL_ANDON'
        )
    ),
    target_module TEXT NOT NULL CHECK (
        target_module IN ('compras', 'recogida', 'recepcion', 'picking')
    ),
    target_user_id UUID NULL REFERENCES public.profiles(id) ON DELETE SET NULL,
    severity TEXT NOT NULL CHECK (severity IN ('amber', 'red')),
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'resolved')),
    is_manual BOOLEAN NOT NULL DEFAULT FALSE,
    triggered_by UUID NULL REFERENCES public.profiles(id) ON DELETE SET NULL,
    reason TEXT NULL,
    last_notified_at TIMESTAMPTZ NULL,
    resolved_at TIMESTAMPTZ NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_ops_andon_active_unique
    ON public.ops_andon_alerts (operational_date, route_id, product_id, stage)
    WHERE status = 'active';

CREATE INDEX IF NOT EXISTS idx_ops_andon_alerts_lookup
    ON public.ops_andon_alerts (operational_date, status, target_module);

ALTER TABLE public.ops_andon_alerts ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "ops_andon_alerts_select_staff" ON public.ops_andon_alerts;
CREATE POLICY "ops_andon_alerts_select_staff"
    ON public.ops_andon_alerts
    FOR SELECT
    TO authenticated
    USING (
        EXISTS (
            SELECT 1
            FROM public.profiles p
            WHERE p.id = auth.uid()
              AND LOWER(COALESCE(p.role, '')) NOT IN ('b2b_client', 'b2c_client')
        )
    );

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
        ALTER PUBLICATION supabase_realtime ADD TABLE public.ops_andon_alerts;
    END IF;
EXCEPTION
    WHEN duplicate_object THEN NULL;
END $$;
