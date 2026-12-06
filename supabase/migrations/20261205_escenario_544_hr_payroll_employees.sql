-- Escenario 544: Arquitectura Integral de Ventas a Empleados, Tienda Interna/Segundas,
-- Tope Mensual de Nómina y Desprendible Quincenal Golden Print (INVESTMENTS CORTES SAS)
-- Migración 100% idempotente.

-- 1. Gobernanza de listas manuales en pricing_models (anti-sobrescritura)
ALTER TABLE public.pricing_models
  ADD COLUMN IF NOT EXISTS pricing_mode TEXT NOT NULL DEFAULT 'margin_formula'
  CHECK (pricing_mode IN ('margin_formula', 'manual_fixed'));

INSERT INTO public.pricing_models (name, base_margin_percent, pricing_mode)
SELECT 'Lista Colaboradores & Segundas', 0, 'manual_fixed'
WHERE NOT EXISTS (
  SELECT 1 FROM public.pricing_models WHERE name = 'Lista Colaboradores & Segundas'
);

UPDATE public.pricing_models
SET pricing_mode = 'manual_fixed'
WHERE name = 'Lista Colaboradores & Segundas';

-- Reactivar los 4 hijos históricos "segundas" ocultos de la web y con stock mínimo 0
UPDATE public.products
SET is_active = true,
    show_on_web = false,
    min_inventory_level = 0
WHERE accounting_id IN (1063, 1064, 1065, 1066);

-- 2. Campos salariales en collaborators
ALTER TABLE public.collaborators
  ADD COLUMN IF NOT EXISTS base_salary NUMERIC(12,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS has_transport_allowance BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS bank_name TEXT,
  ADD COLUMN IF NOT EXISTS bank_account TEXT;

-- 3. Modalidad de entrega y flete explícito en orders
ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS fulfillment_mode TEXT NOT NULL DEFAULT 'delivery'
  CHECK (fulfillment_mode IN ('delivery', 'warehouse_pickup')),
  ADD COLUMN IF NOT EXISTS delivery_fee NUMERIC(12,2) NOT NULL DEFAULT 0;

-- 4. Valorización estructurada e identidad de colaborador en inventory_movements
ALTER TABLE public.inventory_movements
  ADD COLUMN IF NOT EXISTS payroll_amount_cop NUMERIC(12,2),
  ADD COLUMN IF NOT EXISTS collaborator_id UUID REFERENCES public.collaborators(id);

CREATE INDEX IF NOT EXISTS idx_inv_movements_employee_sale_created
  ON public.inventory_movements (reference_type, created_at)
  WHERE reference_type = 'employee_sale';

-- 5. Tablas de liquidación quincenal (1Q / 2Q) e inmutabilidad
CREATE TABLE IF NOT EXISTS public.payroll_periods (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  period_start DATE NOT NULL,
  period_end DATE NOT NULL,
  half_label TEXT NOT NULL CHECK (half_label IN ('1Q', '2Q')),
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'closed')),
  smlv_snapshot NUMERIC(12,2) NOT NULL,
  transport_allowance_snapshot NUMERIC(12,2) NOT NULL,
  health_pct_snapshot NUMERIC(5,2) NOT NULL,
  pension_pct_snapshot NUMERIC(5,2) NOT NULL,
  closed_at TIMESTAMPTZ,
  closed_by UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (period_start, period_end)
);

CREATE TABLE IF NOT EXISTS public.payroll_payslips (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  period_id UUID NOT NULL REFERENCES public.payroll_periods(id) ON DELETE CASCADE,
  collaborator_id UUID NOT NULL REFERENCES public.collaborators(id),
  collaborator_name TEXT NOT NULL,
  document_id TEXT,
  salary_month NUMERIC(12,2) NOT NULL DEFAULT 0,
  days_worked NUMERIC(5,2) NOT NULL DEFAULT 15,
  salary_period NUMERIC(12,2) NOT NULL DEFAULT 0,
  incapacity_amount NUMERIC(12,2) NOT NULL DEFAULT 0,
  overtime_ordinary_amount NUMERIC(12,2) NOT NULL DEFAULT 0,
  transport_allowance_amount NUMERIC(12,2) NOT NULL DEFAULT 0,
  salary_bonuses_amount NUMERIC(12,2) NOT NULL DEFAULT 0,
  other_earnings_amount NUMERIC(12,2) NOT NULL DEFAULT 0,
  total_earnings NUMERIC(12,2) NOT NULL DEFAULT 0,
  ibc_base NUMERIC(12,2) NOT NULL DEFAULT 0,
  health_deduction NUMERIC(12,2) NOT NULL DEFAULT 0,
  pension_deduction NUMERIC(12,2) NOT NULL DEFAULT 0,
  ordinary_deductions_amount NUMERIC(12,2) NOT NULL DEFAULT 0,
  crates_deduction_amount NUMERIC(12,2) NOT NULL DEFAULT 0,
  payroll_advances_amount NUMERIC(12,2) NOT NULL DEFAULT 0,
  loan_deductions_amount NUMERIC(12,2) NOT NULL DEFAULT 0,
  total_deductions NUMERIC(12,2) NOT NULL DEFAULT 0,
  net_pay NUMERIC(12,2) NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'closed')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (period_id, collaborator_id)
);

-- 6. Parámetros globales por defecto en app_settings
INSERT INTO public.app_settings (key, value, description) VALUES
  ('employee_free_shipping_min', '100000', 'Monto mínimo de pedido (COP) para domicilio gratis a colaboradores'),
  ('employee_delivery_fee', '5000', 'Valor del domicilio (COP) para colaboradores cuando no superan el mínimo'),
  ('hr_payroll_smlv', '1750905', 'Salario Mínimo Legal Vigente (COP) para cálculo de nómina y tope de auxilio'),
  ('hr_payroll_transport_allowance', '249095', 'Auxilio de Transporte legal mensual (COP)'),
  ('hr_payroll_health_employee_pct', '4', 'Porcentaje de aporte a Salud a cargo del empleado (%)'),
  ('hr_payroll_pension_employee_pct', '4', 'Porcentaje de aporte a Pensión a cargo del empleado (%)'),
  ('hr_payroll_purchase_cap_pct', '30', 'Tope máximo mensual de compras por nómina (% del salario mensual)')
ON CONFLICT (key) DO NOTHING;
