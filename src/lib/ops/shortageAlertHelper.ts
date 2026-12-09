import type { SupabaseClient } from '@supabase/supabase-js';

export interface ActiveShortageInfo {
  qty: number;
  reason: string;
}

/**
 * Consulta productos declarados escasos en plaza (marked_as_shortage) para una fecha operativa.
 * Se usa en Picking para mostrar alerta visual ESCASO EN PLAZA sin eliminar order_items.
 */
export async function fetchActiveShortagesByDate(
  supabase: SupabaseClient,
  deliveryDate: string | null | undefined
): Promise<Record<string, ActiveShortageInfo>> {
  if (!deliveryDate) return {};
  try {
    const { data, error } = await supabase
      .from('provider_novelties')
      .select('product_id, quantity, reason, procurement_tasks!inner(delivery_date)')
      .eq('novelty_type', 'shortage')
      .eq('resolution_action', 'marked_as_shortage')
      .eq('procurement_tasks.delivery_date', deliveryDate);

    if (error || !data) return {};

    const map: Record<string, ActiveShortageInfo> = {};
    for (const row of data as any[]) {
      if (!row?.product_id) continue;
      const prev = map[row.product_id];
      map[row.product_id] = {
        qty: Number(((prev?.qty || 0) + Number(row.quantity || 0)).toFixed(2)),
        reason: row.reason || prev?.reason || 'Agotado en plaza',
      };
    }
    return map;
  } catch {
    return {};
  }
}
