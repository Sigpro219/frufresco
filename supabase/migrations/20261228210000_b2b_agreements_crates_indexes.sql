CREATE INDEX IF NOT EXISTS idx_quotes_client_agreement_created
  ON public.quotes (client_id, created_at DESC)
  WHERE status = 'agreement' AND client_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_quote_items_quote_id
  ON public.quote_items (quote_id);

CREATE INDEX IF NOT EXISTS idx_asset_movements_profile_created_desc
  ON public.asset_movements (profile_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_customer_service_pqrs_client_created
  ON public.customer_service_pqrs (client_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_special_agreement_models_master_quote
  ON public.special_agreement_models (master_quote_id)
  WHERE master_quote_id IS NOT NULL;
