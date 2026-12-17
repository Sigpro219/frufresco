-- Escenario 649 (Ola A): Índices aditivos Expand-Only para auditoría y trazabilidad rápida
CREATE INDEX IF NOT EXISTS idx_audit_logs_created_at_desc
  ON public.audit_logs (created_at DESC);

CREATE INDEX IF NOT EXISTS idx_audit_logs_module_created_at
  ON public.audit_logs (module, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_audit_logs_details_gin
  ON public.audit_logs USING GIN (details);

CREATE INDEX IF NOT EXISTS idx_order_audit_logs_order_created
  ON public.order_audit_logs (order_id, created_at);

CREATE INDEX IF NOT EXISTS idx_orders_sequence_id
  ON public.orders (sequence_id);

CREATE INDEX IF NOT EXISTS idx_billing_invoices_order_id
  ON public.billing_invoices (order_id);

CREATE INDEX IF NOT EXISTS idx_billing_invoices_cut_id
  ON public.billing_invoices (cut_id);
