-- Escenario 521 F15: Vínculo determinista billing_returns <-> customer_service_pqrs (Expand-Only)
ALTER TABLE public.billing_returns
    ADD COLUMN IF NOT EXISTS pqr_id UUID REFERENCES public.customer_service_pqrs(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_billing_returns_pqr_id
    ON public.billing_returns(pqr_id)
    WHERE pqr_id IS NOT NULL;
