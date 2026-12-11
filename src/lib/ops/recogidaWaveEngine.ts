export interface BodegaCoord {
  lat: number;
  lng: number;
  samples: number;
  updated_at: string;
}

export interface RecogidaConfig {
  cart_capacity_kg: number;
  ready_threshold_pct: number;
  small_lot_threshold_kg: number;
  max_cluster_radius_m: number;
  urgent_minutes_before: number;
  bodega_coords: Record<string, BodegaCoord>;
}

export interface RecogidaPurchase {
  id: string;
  product_id: string;
  task_id?: string | null;
  provider_id?: string | null;
  quantity: number;
  purchase_unit?: string | null;
  pickup_location?: string | null;
  estimated_pickup_time?: string | null;
  status: string;
  voucher_image_url?: string | null;
  picked_up_quantity?: number | null;
  quality_status?: string | null;
  quality_notes?: string | null;
  variant_label?: string | null;
  notes?: string | null;
  created_at?: string | null;
  voided_at?: string | null;
  pickup_dispatch_id?: string | null;
  pickup_trip_id?: string | null;
  pickup_claimed_by?: string | null;
  pickup_claimed_at?: string | null;
  pickup_loaded_at?: string | null;
  product?: {
    name?: string | null;
    accounting_id?: string | number | null;
    unit_of_measure?: string | null;
    weight_kg?: number | null;
    category?: string | null;
    image_url?: string | null;
  } | null;
  provider?: {
    name?: string | null;
    warehouse_location?: string | number | null;
    puesto?: string | number | null;
    contact_phone?: string | null;
  } | null;
}

export type WaveMaturity = 'urgent' | 'ready' | 'accumulating';

export interface PickupWave {
  waveId: string;
  label: string;
  isSmallLotRound: boolean;
  bodegaKeys: string[];
  bodegaLabels: string[];
  puestoRangeLabel: string;
  maturity: WaveMaturity;
  totalKg: number;
  fillPct: number;
  itemCount: number;
  urgentCount: number;
  earliestPickupTimeMs: number | null;
  items: RecogidaPurchase[];
}

export const DEFAULT_RECOGIDA_CONFIG: RecogidaConfig = {
  cart_capacity_kg: 200,
  ready_threshold_pct: 70,
  small_lot_threshold_kg: 25,
  max_cluster_radius_m: 250,
  urgent_minutes_before: 15,
  bodega_coords: {},
};

export function parseRecogidaConfig(rawValue: string | null | undefined): RecogidaConfig {
  if (!rawValue || !rawValue.trim()) return { ...DEFAULT_RECOGIDA_CONFIG, bodega_coords: {} };
  try {
    const parsed = JSON.parse(rawValue);
    return {
      cart_capacity_kg: Math.max(20, Number(parsed?.cart_capacity_kg) || DEFAULT_RECOGIDA_CONFIG.cart_capacity_kg),
      ready_threshold_pct: Math.min(100, Math.max(10, Number(parsed?.ready_threshold_pct) || DEFAULT_RECOGIDA_CONFIG.ready_threshold_pct)),
      small_lot_threshold_kg: Math.max(1, Number(parsed?.small_lot_threshold_kg) || DEFAULT_RECOGIDA_CONFIG.small_lot_threshold_kg),
      max_cluster_radius_m: Math.max(50, Number(parsed?.max_cluster_radius_m) || DEFAULT_RECOGIDA_CONFIG.max_cluster_radius_m),
      urgent_minutes_before: Math.max(0, Number(parsed?.urgent_minutes_before) || DEFAULT_RECOGIDA_CONFIG.urgent_minutes_before),
      bodega_coords: parsed?.bodega_coords && typeof parsed.bodega_coords === 'object' ? parsed.bodega_coords : {},
    };
  } catch {
    return { ...DEFAULT_RECOGIDA_CONFIG, bodega_coords: {} };
  }
}

export function estimatePurchaseWeightKg(
  purchase: Pick<RecogidaPurchase, 'quantity' | 'picked_up_quantity' | 'purchase_unit' | 'product'>,
  usePickedUp = false
): number {
  const rawQty = usePickedUp
    ? Number(purchase.picked_up_quantity ?? purchase.quantity ?? 0)
    : Number(purchase.quantity ?? 0);
  if (!Number.isFinite(rawQty) || rawQty <= 0) return 0;

  const u = (purchase.purchase_unit || 'Kg').trim().toLowerCase();
  let factor = 1;
  if (u === 'kg' || u === 'kgs' || u === 'kilo' || u === 'kilos' || u === 'kilogramo' || u === 'kilogramos') {
    factor = 1;
  } else if (u === 'lb' || u === 'lbs' || u === 'libra' || u === 'libras') {
    factor = 0.5;
  } else if (u === 'arroba' || u === '@' || u === 'arr') {
    factor = 12.5;
  } else if (u === 'bulto' || u === 'bultos' || u === 'saco' || u === 'sacos' || u === 'blt') {
    factor = 50;
  } else if (u === 'caja' || u === 'cajas' || u === 'canastilla' || u === 'canastillas') {
    factor = 20;
  } else if (u === 'litro' || u === 'litros' || u === 'lt' || u === 'atado' || u === 'atados') {
    factor = 1;
  } else if (u.includes('500')) {
    factor = 0.5;
  } else if (u.includes('250')) {
    factor = 0.25;
  } else if (u === 'unidad' || u === 'unidades' || u === 'und' || u === 'un' || u === 'ud' || u === 'uds') {
    const productWeight = Number(purchase.product?.weight_kg ?? 0);
    factor = Number.isFinite(productWeight) && productWeight > 0 ? productWeight : 0.5;
  }

  return Math.round(rawQty * factor * 100) / 100;
}

export interface ResolvedLocation {
  bodegaKey: string;
  bodegaLabel: string;
  bodegaNum: number;
  puestoLabel: string;
  puestoNum: number;
}

export function resolveBodegaAndPuesto(purchase: Pick<RecogidaPurchase, 'pickup_location' | 'provider'>): ResolvedLocation {
  const loc = String(purchase.pickup_location ?? '').trim();
  const provBodega = String(purchase.provider?.warehouse_location ?? '').trim();
  const provPuesto = String(purchase.provider?.puesto ?? '').trim();

  let bodegaRaw = '';
  const bMatch =
    loc.match(/\[BODEGA\]\s*#?\s*([^|\],\u00b7]+)/i) ||
    loc.match(/bodega\s*#?:?\s*([^|\],\u00b7]+)/i);
  if (bMatch && bMatch[1]) {
    bodegaRaw = bMatch[1].trim();
  } else if (provBodega) {
    bodegaRaw = provBodega.replace(/^bodega\s*/i, '').trim();
  }

  let puestoRaw = '';
  const pMatch =
    loc.match(/\[PUESTO\]\s*#?\s*([^|\],\u00b7]+)/i) ||
    loc.match(/puesto\s*#?:?\s*([^|\],\u00b7]+)/i);
  if (pMatch && pMatch[1]) {
    puestoRaw = pMatch[1].trim();
  } else if (provPuesto) {
    puestoRaw = provPuesto.replace(/^puesto\s*/i, '').trim();
  }

  const cleanBodega = bodegaRaw.replace(/[:,\s]+$/g, '').trim();
  const cleanPuesto = puestoRaw.replace(/[:,\s]+$/g, '').trim();

  const bNumMatch = cleanBodega.match(/\d+/);
  const pNumMatch = cleanPuesto.match(/\d+/);
  const bodegaNum = bNumMatch ? parseInt(bNumMatch[0], 10) : 9999;
  const puestoNum = pNumMatch ? parseInt(pNumMatch[0], 10) : 9999;

  const bodegaKey = cleanBodega ? cleanBodega.toUpperCase() : 'SIN_BODEGA';
  const bodegaLabel = cleanBodega ? `Bodega ${cleanBodega}` : 'Sin Bodega';
  const puestoLabel = cleanPuesto ? `Puesto ${cleanPuesto}` : 'Sin puesto';

  return {
    bodegaKey,
    bodegaLabel,
    bodegaNum: Number.isFinite(bodegaNum) ? bodegaNum : 9999,
    puestoLabel,
    puestoNum: Number.isFinite(puestoNum) ? puestoNum : 9999,
  };
}

export function parseBuyerFromNotes(notes?: string | null): string | null {
  if (!notes) return null;
  try {
    const parsed = JSON.parse(notes);
    const name = parsed?.buyer_name || parsed?.buyerName || null;
    return typeof name === 'string' && name.trim() ? name.trim() : null;
  } catch {
    return null;
  }
}

export function haversineMeters(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const R = 6371000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const sinLat = Math.sin(dLat / 2);
  const sinLng = Math.sin(dLng / 2);
  const h = sinLat * sinLat + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * sinLng * sinLng;
  return 2 * R * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}

export function isPurchaseUrgent(
  purchase: Pick<RecogidaPurchase, 'product_id' | 'estimated_pickup_time'>,
  nowMs: number,
  urgentMinutesBefore: number,
  urgentProductIds?: Set<string>
): boolean {
  if (urgentProductIds && urgentProductIds.has(purchase.product_id)) {
    return true;
  }
  if (!purchase.estimated_pickup_time) {
    return false;
  }
  const targetMs = new Date(purchase.estimated_pickup_time).getTime();
  if (!Number.isFinite(targetMs) || targetMs <= 0) {
    return false;
  }
  return targetMs - nowMs <= urgentMinutesBefore * 60 * 1000;
}

function getBodegaDistanceScore(
  keyA: string,
  numA: number,
  keyB: string,
  numB: number,
  coords: Record<string, BodegaCoord>,
  maxRadiusMeters: number
): { withinRadius: boolean; distanceMeters: number } {
  if (keyA === keyB) return { withinRadius: true, distanceMeters: 0 };
  const cA = coords[keyA];
  const cB = coords[keyB];
  if (cA && cB && Number.isFinite(cA.lat) && Number.isFinite(cB.lat)) {
    const d = haversineMeters(cA, cB);
    return { withinRadius: d <= maxRadiusMeters, distanceMeters: d };
  }
  if (numA < 9999 && numB < 9999) {
    const diff = Math.abs(numA - numB);
    return { withinRadius: diff <= 3, distanceMeters: diff * 60 };
  }
  return { withinRadius: false, distanceMeters: 999999 };
}

export function sortPurchasesByPhysicalRoute(
  items: RecogidaPurchase[],
  bodegaCoords: Record<string, BodegaCoord> = {}
): RecogidaPurchase[] {
  const enriched = items.map((item) => ({
    item,
    loc: resolveBodegaAndPuesto(item),
  }));

  enriched.sort((a, b) => {
    if (a.loc.bodegaKey !== b.loc.bodegaKey) {
      const cA = bodegaCoords[a.loc.bodegaKey];
      const cB = bodegaCoords[b.loc.bodegaKey];
      if (a.loc.bodegaNum !== b.loc.bodegaNum) {
        return a.loc.bodegaNum - b.loc.bodegaNum;
      }
      if (cA && cB) return cA.lat - cB.lat || cA.lng - cB.lng;
      return a.loc.bodegaKey.localeCompare(b.loc.bodegaKey);
    }
    if (a.loc.puestoNum !== b.loc.puestoNum) {
      return a.loc.puestoNum - b.loc.puestoNum;
    }
    return (a.item.product?.name || '').localeCompare(b.item.product?.name || '');
  });

  return enriched.map((e) => e.item);
}

interface BodegaBucket {
  bodegaKey: string;
  bodegaLabel: string;
  bodegaNum: number;
  items: RecogidaPurchase[];
  totalKg: number;
  hasUrgent: boolean;
}

function finalizeWave(
  waveId: string,
  items: RecogidaPurchase[],
  isSmallLotRound: boolean,
  config: RecogidaConfig,
  nowMs: number,
  urgentProductIds?: Set<string>
): PickupWave {
  const ordered = sortPurchasesByPhysicalRoute(items, config.bodega_coords);
  const bodegaKeySet = new Set<string>();
  const bodegaLabelSet = new Set<string>();
  const puestoNums: number[] = [];
  let totalKg = 0;
  let urgentCount = 0;
  let earliestPickupTimeMs: number | null = null;

  ordered.forEach((p) => {
    const loc = resolveBodegaAndPuesto(p);
    bodegaKeySet.add(loc.bodegaKey);
    bodegaLabelSet.add(loc.bodegaLabel);
    if (loc.puestoNum < 9999) puestoNums.push(loc.puestoNum);
    totalKg += estimatePurchaseWeightKg(p, false);
    if (isPurchaseUrgent(p, nowMs, config.urgent_minutes_before, urgentProductIds)) {
      urgentCount += 1;
    }
    if (p.estimated_pickup_time) {
      const ms = new Date(p.estimated_pickup_time).getTime();
      if (Number.isFinite(ms) && ms > 0 && (earliestPickupTimeMs === null || ms < earliestPickupTimeMs)) {
        earliestPickupTimeMs = ms;
      }
    }
  });

  totalKg = Math.round(totalKg * 10) / 10;
  const fillPct = config.cart_capacity_kg > 0
    ? Math.min(100, Math.round((totalKg / config.cart_capacity_kg) * 100))
    : 0;

  let maturity: WaveMaturity = 'accumulating';
  if (urgentCount > 0) {
    maturity = 'urgent';
  } else if (fillPct >= config.ready_threshold_pct) {
    maturity = 'ready';
  }

  const bodegaKeys = Array.from(bodegaKeySet);
  const bodegaLabels = Array.from(bodegaLabelSet);
  const label = isSmallLotRound
    ? `Ronda de Menudeo (${bodegaLabels.join(' · ')})`
    : bodegaLabels.join(' + ');

  let puestoRangeLabel = 'Puestos varios';
  if (puestoNums.length > 0) {
    const minP = Math.min(...puestoNums);
    const maxP = Math.max(...puestoNums);
    puestoRangeLabel = minP === maxP ? `Puesto ${minP}` : `Puestos ${minP}–${maxP}`;
  }

  return {
    waveId,
    label,
    isSmallLotRound,
    bodegaKeys,
    bodegaLabels,
    puestoRangeLabel,
    maturity,
    totalKg,
    fillPct,
    itemCount: ordered.length,
    urgentCount,
    earliestPickupTimeMs,
    items: ordered,
  };
}

export function buildPickupWaves(
  purchases: RecogidaPurchase[],
  config: RecogidaConfig = DEFAULT_RECOGIDA_CONFIG,
  options: { nowMs?: number; urgentProductIds?: Set<string> } = {}
): PickupWave[] {
  const nowMs = options.nowMs ?? Date.now();
  const urgentProductIds = options.urgentProductIds;
  const capacity = Math.max(20, config.cart_capacity_kg || 200);

  const eligible = purchases.filter(
    (p) => !p.voided_at && p.status === 'pending_pickup' && !p.pickup_claimed_by
  );
  if (eligible.length === 0) return [];

  const bucketMap = new Map<string, BodegaBucket>();
  eligible.forEach((p) => {
    const loc = resolveBodegaAndPuesto(p);
    const kg = estimatePurchaseWeightKg(p, false);
    const urgent = isPurchaseUrgent(p, nowMs, config.urgent_minutes_before, urgentProductIds);
    const existing = bucketMap.get(loc.bodegaKey);
    if (existing) {
      existing.items.push(p);
      existing.totalKg = Math.round((existing.totalKg + kg) * 100) / 100;
      if (urgent) existing.hasUrgent = true;
    } else {
      bucketMap.set(loc.bodegaKey, {
        bodegaKey: loc.bodegaKey,
        bodegaLabel: loc.bodegaLabel,
        bodegaNum: loc.bodegaNum,
        items: [p],
        totalKg: kg,
        hasUrgent: urgent,
      });
    }
  });

  const waves: PickupWave[] = [];
  const mediumBuckets: BodegaBucket[] = [];
  const smallItems: RecogidaPurchase[] = [];
  let waveSeq = 1;

  const packChunks = (items: RecogidaPurchase[], isSmallRound: boolean) => {
    const ordered = sortPurchasesByPhysicalRoute(items, config.bodega_coords);
    let currentChunk: RecogidaPurchase[] = [];
    let currentKg = 0;

    ordered.forEach((item) => {
      const w = estimatePurchaseWeightKg(item, false);
      if (currentChunk.length > 0 && currentKg + w > capacity) {
        waves.push(finalizeWave(`wave-${waveSeq++}`, currentChunk, isSmallRound, config, nowMs, urgentProductIds));
        currentChunk = [item];
        currentKg = w;
      } else {
        currentChunk.push(item);
        currentKg = Math.round((currentKg + w) * 100) / 100;
      }
    });

    if (currentChunk.length > 0) {
      waves.push(finalizeWave(`wave-${waveSeq++}`, currentChunk, isSmallRound, config, nowMs, urgentProductIds));
    }
  };

  // 1. Heavy bodegas (>= capacity) split into capacity-bounded waves; small/medium separated
  Array.from(bucketMap.values()).forEach((bucket) => {
    if (bucket.totalKg >= capacity) {
      packChunks(bucket.items, false);
    } else if (bucket.totalKg < config.small_lot_threshold_kg) {
      smallItems.push(...bucket.items);
    } else {
      mediumBuckets.push(bucket);
    }
  });

  // 2. Medium bodegas: Seed + Nearest Neighbor within max_cluster_radius_m up to cart_capacity_kg
  mediumBuckets.sort((a, b) => {
    if (a.hasUrgent !== b.hasUrgent) return a.hasUrgent ? -1 : 1;
    return b.totalKg - a.totalKg;
  });

  const usedMedium = new Set<string>();
  for (let i = 0; i < mediumBuckets.length; i++) {
    const seed = mediumBuckets[i];
    if (usedMedium.has(seed.bodegaKey)) continue;
    usedMedium.add(seed.bodegaKey);

    const clusterItems: RecogidaPurchase[] = [...seed.items];
    let clusterKg = seed.totalKg;

    // Greedily attach nearest bodega within radius that fits
    while (clusterKg < capacity) {
      let bestIdx = -1;
      let bestDist = Infinity;
      for (let j = 0; j < mediumBuckets.length; j++) {
        const cand = mediumBuckets[j];
        if (usedMedium.has(cand.bodegaKey)) continue;
        if (clusterKg + cand.totalKg > capacity) continue;
        const { withinRadius, distanceMeters } = getBodegaDistanceScore(
          seed.bodegaKey,
          seed.bodegaNum,
          cand.bodegaKey,
          cand.bodegaNum,
          config.bodega_coords,
          config.max_cluster_radius_m
        );
        if (withinRadius && distanceMeters < bestDist) {
          bestDist = distanceMeters;
          bestIdx = j;
        }
      }
      if (bestIdx === -1) break;
      const chosen = mediumBuckets[bestIdx];
      usedMedium.add(chosen.bodegaKey);
      clusterItems.push(...chosen.items);
      clusterKg = Math.round((clusterKg + chosen.totalKg) * 100) / 100;
    }

    packChunks(clusterItems, false);
  }

  // 3. Small lots (< small_lot_threshold_kg): consolidate into Ronda de Menudeo
  if (smallItems.length > 0) {
    packChunks(smallItems, true);
  }

  const maturityOrder: Record<WaveMaturity, number> = { urgent: 0, ready: 1, accumulating: 2 };
  waves.sort((a, b) => {
    if (maturityOrder[a.maturity] !== maturityOrder[b.maturity]) {
      return maturityOrder[a.maturity] - maturityOrder[b.maturity];
    }
    if (b.totalKg !== a.totalKg) return b.totalKg - a.totalKg;
    return (a.earliestPickupTimeMs ?? Infinity) - (b.earliestPickupTimeMs ?? Infinity);
  });

  return waves;
}

export function findNearbyStepInPurchases(
  allPurchases: RecogidaPurchase[],
  activeTripPurchases: RecogidaPurchase[],
  config: RecogidaConfig,
  options: { nowMs?: number; urgentProductIds?: Set<string> } = {}
): RecogidaPurchase[] {
  if (activeTripPurchases.length === 0) return [];
  const nowMs = options.nowMs ?? Date.now();
  const capacity = Math.max(20, config.cart_capacity_kg || 200);
  const currentTripKg = activeTripPurchases.reduce((acc, p) => acc + estimatePurchaseWeightKg(p, false), 0);
  const remainingKg = Math.max(0, capacity - currentTripKg);
  if (remainingKg <= 0) return [];

  const activeBodegas = activeTripPurchases.map((p) => resolveBodegaAndPuesto(p));

  return allPurchases.filter((cand) => {
    if (cand.voided_at || cand.status !== 'pending_pickup' || cand.pickup_claimed_by) return false;
    const w = estimatePurchaseWeightKg(cand, false);
    if (w > remainingKg) return false;
    const candLoc = resolveBodegaAndPuesto(cand);
    const sameOrNear = activeBodegas.some((ab) => {
      const { withinRadius } = getBodegaDistanceScore(
        ab.bodegaKey,
        ab.bodegaNum,
        candLoc.bodegaKey,
        candLoc.bodegaNum,
        config.bodega_coords,
        config.max_cluster_radius_m
      );
      return withinRadius;
    });
    const urgent = isPurchaseUrgent(cand, nowMs, config.urgent_minutes_before, options.urgentProductIds);
    return sameOrNear || (urgent && w <= 25);
  });
}

export function captureBodegaGpsSampleSilent(
  supabaseClient: { rpc: (fn: string, args: Record<string, unknown>) => PromiseLike<unknown> },
  bodegaKey: string | null | undefined
): void {
  if (!bodegaKey || bodegaKey === 'SIN_BODEGA') return;
  if (typeof window === 'undefined' || !('geolocation' in navigator)) return;

  try {
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const { latitude, longitude, accuracy } = pos.coords;
        if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return;
        if (typeof accuracy === 'number' && accuracy > 35) return;
        Promise.resolve(
          supabaseClient.rpc('merge_recogida_bodega_gps', {
            p_bodega_key: bodegaKey,
            p_lat: latitude,
            p_lng: longitude,
          })
        ).catch(() => {
          // Silent background calibration
        });
      },
      () => {
        // Ignore denied or unavailable geolocation
      },
      { enableHighAccuracy: true, timeout: 4000, maximumAge: 60000 }
    );
  } catch {
    // Ignore browser geolocation errors
  }
}
