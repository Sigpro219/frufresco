CREATE INDEX IF NOT EXISTS idx_orders_profile_delivery_active
  ON public.orders (profile_id, delivery_date)
  WHERE status NOT IN ('draft', 'cancelled');

CREATE INDEX IF NOT EXISTS idx_profiles_parent_id_active
  ON public.profiles (parent_id)
  WHERE is_active IS NOT FALSE;
