export interface RectificationRcaResolution {
  categoryL1: string;
  subtypeL2: string;
  responsible: 'proveedor' | 'bodega' | 'picking' | 'transporte' | 'comercial' | 'cliente';
  label: string;
  responsibleLabel: string;
  pqrPrefix: string;
}

export interface RoutePickingOrderItemLike {
  quantity?: number | string | null;
  picked_quantity?: number | string | null;
  quality_status?: string | null;
}

export interface RoutePickingStopLike {
  orders?: {
    order_items?: RoutePickingOrderItemLike[] | null;
  } | null;
}

export interface RoutePickingProgressResult {
  totalQty: number;
  totalPicked: number;
  totalOrdersCount: number;
  readyOrdersCount: number;
  pickingPct: number;
  computedStatus: string;
}

const PRE_RECTIFICATION_STATUSES = new Set([
  'in_picking',
  'loading',
  'planning',
  'planned',
  'assigned',
]);

/**
 * Calcula avance real de alistamiento y estado operativo para /ops/rectificacion.
 * Paridad 1:1 con Picking: un ítem con quality_status === 'red' cuenta como resuelto al 100%.
 */
export function computeRoutePickingProgress(
  rawStatus: string | null | undefined,
  routeStops: RoutePickingStopLike[] | null | undefined
): RoutePickingProgressResult {
  let totalQty = 0;
  let totalPicked = 0;
  let totalOrdersCount = 0;
  let readyOrdersCount = 0;

  (routeStops || []).forEach((stop) => {
    if (!stop?.orders) return;
    totalOrdersCount += 1;
    const items = stop.orders.order_items || [];
    let orderAllResolved = items.length > 0;

    items.forEach((item) => {
      const q = Number(item.quantity || 0);
      const p = Number(item.picked_quantity || 0);
      const isRedRejected = item.quality_status === 'red';
      totalQty += q;
      totalPicked += isRedRejected ? q : Math.min(q, p);
      if (!isRedRejected && p < q) {
        orderAllResolved = false;
      }
    });

    if (orderAllResolved) readyOrdersCount += 1;
  });

  const normalizedRaw = (rawStatus || 'in_picking').trim();
  const pickingPct =
    totalQty > 0
      ? Math.floor((totalPicked / totalQty) * 100)
      : normalizedRaw === 'ready_for_rectification' ||
          normalizedRaw === 'rectified' ||
          normalizedRaw === 'in_transit' ||
          normalizedRaw === 'completed'
        ? 100
        : 0;

  let computedStatus = normalizedRaw;
  if (
    pickingPct < 100 &&
    computedStatus !== 'rectified' &&
    computedStatus !== 'rectifying' &&
    computedStatus !== 'in_transit' &&
    computedStatus !== 'completed'
  ) {
    computedStatus = 'in_picking';
  } else if (pickingPct >= 100 && PRE_RECTIFICATION_STATUSES.has(computedStatus)) {
    computedStatus = 'ready_for_rectification';
  }

  return {
    totalQty,
    totalPicked,
    totalOrdersCount,
    readyOrdersCount,
    pickingPct,
    computedStatus,
  };
}

/**
 * Resuelve la taxonomía RCA real a partir del motivo seleccionado en la compuerta Shift-Left.
 */
export function resolveRectificationShortageRca(
  reason: string | null | undefined
): RectificationRcaResolution {
  const normalized = (reason || '').toLowerCase();

  if (
    normalized.includes('rechazo en mesa') ||
    normalized.includes('no conformidad') ||
    normalized.includes('calidad') ||
    normalized.includes('merma')
  ) {
    return {
      categoryL1: 'fisiologia_maduracion',
      subtypeL2: 'sobremaduro_blando',
      responsible: 'bodega',
      label: 'Rechazo en mesa de selección por calidad / merma',
      responsibleLabel: 'Bodega / Calidad',
      pqrPrefix: '[Calidad Muelle] Rechazo por No Conformidad',
    };
  }

  if (
    normalized.includes('faltante de inventario') ||
    normalized.includes('bodega') ||
    normalized.includes('báscula') ||
    normalized.includes('bascula')
  ) {
    return {
      categoryL1: 'dano_mecanico',
      subtypeL2: 'faltante_pesaje_báscula',
      responsible: 'picking',
      label: 'Faltante físico en bodega de alistamiento',
      responsibleLabel: 'Alistamiento / Bodega',
      pqrPrefix: '[Faltante Muelle] Faltante en Bodega',
    };
  }

  return {
    categoryL1: 'comercial_cliente',
    subtypeL2: 'producto_agotado_plaza',
    responsible: 'proveedor',
    label: 'Desabastecimiento en Plaza',
    responsibleLabel: 'Compras / Proveedor',
    pqrPrefix: '[Escasez Muelle] Faltante por Agotado',
  };
}
