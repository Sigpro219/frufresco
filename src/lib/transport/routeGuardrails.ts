import { BODEGA_CENTRAL, resolveOrderDisplayWindow } from '@/lib/transport/gpsHygiene';

export interface GuardrailOrderLike {
  id: string;
  total_weight_kg?: number | null;
  latitude?: number | null;
  longitude?: number | null;
  delivery_window?: string | null;
  delivery_slot?: string | null;
  profiles?: {
    latitude?: number | null;
    longitude?: number | null;
  } | null;
  logistics_data?: Record<string, unknown> | null;
}

export interface GuardrailVehicleLike {
  id: string;
  plate?: string;
  capacity_kg: number;
  max_crates_capacity?: number | null;
}

export interface DropFitResult {
  fit: 'ok' | 'warn' | 'blocked';
  reason: string | null;
  detourKm: number;
  nextKg: number;
  nextCrates: number;
}

const EARTH_RADIUS_KM = 6371;
const DEFAULT_AVG_KG_PER_CRATE = 12.5;
const DETOUR_WARN_KM = 12;

export function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(EARTH_RADIUS_KM * c * 100) / 100;
}

export function resolveOrderCoords(order: GuardrailOrderLike): { lat: number; lng: number } {
  const lat = Number(order.latitude ?? order.profiles?.latitude ?? 0);
  const lng = Number(order.longitude ?? order.profiles?.longitude ?? 0);
  if (Number.isFinite(lat) && Number.isFinite(lng) && lat !== 0 && lng !== 0) {
    return { lat, lng };
  }
  return { lat: BODEGA_CENTRAL.lat, lng: BODEGA_CENTRAL.lng };
}

export function computeOrderCrates(
  order: Pick<GuardrailOrderLike, 'total_weight_kg'>,
  avgKgPerCrate = DEFAULT_AVG_KG_PER_CRATE
): number {
  const safeAvg = avgKgPerCrate > 0 ? avgKgPerCrate : DEFAULT_AVG_KG_PER_CRATE;
  return Math.max(1, Math.ceil((Number(order?.total_weight_kg) || 0) / safeAvg));
}

function parseWindowStartMinutes(order: GuardrailOrderLike): number | null {
  const win = resolveOrderDisplayWindow(order);
  const m = String(win || '').match(/(\d{1,2}):(\d{2})/);
  if (!m) return null;
  return Number(m[1]) * 60 + Number(m[2]);
}

export function evaluateDropFit(params: {
  order: GuardrailOrderLike;
  vehicle: GuardrailVehicleLike;
  currentVehicleOrderIds: string[];
  ordersById: Map<string, GuardrailOrderLike>;
  avgKgPerCrate?: number;
}): DropFitResult {
  const { order, vehicle, currentVehicleOrderIds, ordersById, avgKgPerCrate = DEFAULT_AVG_KG_PER_CRATE } = params;
  const orderId = String(order.id);
  const withoutSelf = currentVehicleOrderIds.filter((id) => id !== orderId);

  let baseKg = 0;
  let baseCrates = 0;
  let sumLat = 0;
  let sumLng = 0;
  let coordCount = 0;

  for (const id of withoutSelf) {
    const existing = ordersById.get(id);
    if (!existing) continue;
    baseKg += Number(existing.total_weight_kg) || 0;
    baseCrates += computeOrderCrates(existing, avgKgPerCrate);
    const c = resolveOrderCoords(existing);
    sumLat += c.lat;
    sumLng += c.lng;
    coordCount += 1;
  }

  const nextKg = Math.round((baseKg + (Number(order.total_weight_kg) || 0)) * 10) / 10;
  const nextCrates = baseCrates + computeOrderCrates(order, avgKgPerCrate);
  const maxKg = Number(vehicle.capacity_kg) || 0;
  const maxCrates = Number(vehicle.max_crates_capacity) || 0;

  let detourKm = 0;
  if (coordCount > 0) {
    const orderCoords = resolveOrderCoords(order);
    detourKm = haversineKm(sumLat / coordCount, sumLng / coordCount, orderCoords.lat, orderCoords.lng);
  }

  if (maxKg > 0 && nextKg > maxKg) {
    return {
      fit: 'blocked',
      reason: `Excede peso (${nextKg} / ${maxKg} kg)`,
      detourKm,
      nextKg,
      nextCrates,
    };
  }

  if (maxCrates > 0 && nextCrates > maxCrates) {
    return {
      fit: 'blocked',
      reason: `Excede canastillas (${nextCrates} / ${maxCrates} can.)`,
      detourKm,
      nextKg,
      nextCrates,
    };
  }

  if (detourKm > DETOUR_WARN_KM) {
    return {
      fit: 'warn',
      reason: `Desvío +${detourKm} km respecto a la ruta`,
      detourKm,
      nextKg,
      nextCrates,
    };
  }

  return {
    fit: 'ok',
    reason: null,
    detourKm,
    nextKg,
    nextCrates,
  };
}

/**
 * Calcula el índice óptimo (0..N) en el arreglo canónico `delivery` para insertar un pedido
 * minimizando desvío Haversine y respetando ventanas horarias.
 */
export function findOptimalInsertionIndex(params: {
  order: GuardrailOrderLike;
  currentVehicleOrderIds: string[];
  ordersById: Map<string, GuardrailOrderLike>;
  depotCoords?: { lat: number; lng: number };
}): number {
  const { order, currentVehicleOrderIds, ordersById, depotCoords = BODEGA_CENTRAL } = params;
  const cleanList = currentVehicleOrderIds.filter((id) => id !== String(order.id));
  if (cleanList.length === 0) return 0;

  const newCoords = resolveOrderCoords(order);
  const newWinMin = parseWindowStartMinutes(order);

  let bestIndex = cleanList.length;
  let bestCost = Number.POSITIVE_INFINITY;

  for (let idx = 0; idx <= cleanList.length; idx++) {
    const prevOrder = idx > 0 ? ordersById.get(cleanList[idx - 1]) : undefined;
    const nextOrder = idx < cleanList.length ? ordersById.get(cleanList[idx]) : undefined;

    const prevCoords = prevOrder ? resolveOrderCoords(prevOrder) : depotCoords;
    const nextCoords = nextOrder ? resolveOrderCoords(nextOrder) : null;

    let distDelta = haversineKm(prevCoords.lat, prevCoords.lng, newCoords.lat, newCoords.lng);
    if (nextCoords) {
      distDelta += haversineKm(newCoords.lat, newCoords.lng, nextCoords.lat, nextCoords.lng);
      distDelta -= haversineKm(prevCoords.lat, prevCoords.lng, nextCoords.lat, nextCoords.lng);
    }

    let timePenalty = 0;
    if (newWinMin !== null) {
      const prevWin = prevOrder ? parseWindowStartMinutes(prevOrder) : null;
      const nextWin = nextOrder ? parseWindowStartMinutes(nextOrder) : null;
      if (prevWin !== null && newWinMin < prevWin - 30) timePenalty += 25;
      if (nextWin !== null && newWinMin > nextWin + 30) timePenalty += 25;
    }

    const totalCost = distDelta + timePenalty;
    if (totalCost < bestCost) {
      bestCost = totalCost;
      bestIndex = idx;
    }
  }

  return bestIndex;
}
