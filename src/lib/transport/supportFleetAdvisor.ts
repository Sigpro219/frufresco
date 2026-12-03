export type SupportVehicleTierId = 'moto' | 'van' | 'nhr' | 'npr' | 'furgon';

export interface SupportVehicleTier {
  id: SupportVehicleTierId;
  label: string;
  capacity_kg: number;
  max_crates_capacity: number;
  platePrefix: string;
  supportFixedCost: number;
  is_refrigerated: boolean;
}

export interface SupportFleetRecommendation {
  tierId: SupportVehicleTierId | null;
  tier: SupportVehicleTier | null;
  quantity: number;
  reason: 'none' | 'single_fit' | 'multi_unit_overflow';
}

export interface VirtualSupportVehicle {
  id: string;
  plate: string;
  vehicle_type: 'Tercero';
  capacity_kg: number;
  max_crates_capacity: number;
  driver_id: null;
  driver_name: string;
  is_refrigerated: boolean;
  is_virtual_support: true;
  support_fixed_cost: number;
  support_tier_label: string;
}

/**
 * Catálogo escalonado de apoyo externo ordenado de menor a mayor costo en Bogotá (Escenario 523).
 */
export const SUPPORT_VEHICLE_CATALOG: readonly SupportVehicleTier[] = [
  {
    id: 'moto',
    label: 'Moto / Mensajería',
    capacity_kg: 40,
    max_crates_capacity: 4,
    platePrefix: 'APOYO-MOTO',
    supportFixedCost: 90000,
    is_refrigerated: false,
  },
  {
    id: 'van',
    label: 'Van / Carry',
    capacity_kg: 750,
    max_crates_capacity: 60,
    platePrefix: 'APOYO-VAN',
    supportFixedCost: 110000,
    is_refrigerated: false,
  },
  {
    id: 'nhr',
    label: 'Turbo / NHR (1.5T)',
    capacity_kg: 1500,
    max_crates_capacity: 130,
    platePrefix: 'APOYO-NHR',
    supportFixedCost: 135000,
    is_refrigerated: false,
  },
  {
    id: 'npr',
    label: 'NPR (2.5T)',
    capacity_kg: 2500,
    max_crates_capacity: 215,
    platePrefix: 'APOYO-NPR',
    supportFixedCost: 165000,
    is_refrigerated: false,
  },
  {
    id: 'furgon',
    label: 'NQR / Furgón (4.5T)',
    capacity_kg: 4500,
    max_crates_capacity: 380,
    platePrefix: 'APOYO-FURGON',
    supportFixedCost: 200000,
    is_refrigerated: false,
  },
] as const;

/**
 * Selecciona el vehículo de apoyo más económico capaz de absorber los pedidos omitidos en Tirada 1.
 */
export function recommendSupportFleet(params: {
  skippedKg: number;
  skippedCrates: number;
  needsRefrigerated?: boolean;
}): SupportFleetRecommendation {
  const skippedKg = Math.max(0, Number(params.skippedKg) || 0);
  const skippedCrates = Math.max(0, Number(params.skippedCrates) || 0);

  if (skippedKg <= 0 && skippedCrates <= 0) {
    return { tierId: null, tier: null, quantity: 0, reason: 'none' };
  }

  const eligible = params.needsRefrigerated
    ? SUPPORT_VEHICLE_CATALOG.filter((t) => t.is_refrigerated)
    : [...SUPPORT_VEHICLE_CATALOG];

  const pool = eligible.length > 0 ? eligible : [...SUPPORT_VEHICLE_CATALOG];
  const singleFit = pool.find(
    (t) => t.capacity_kg >= skippedKg && t.max_crates_capacity >= skippedCrates
  );

  if (singleFit) {
    return {
      tierId: singleFit.id,
      tier: singleFit,
      quantity: 1,
      reason: 'single_fit',
    };
  }

  const largest = pool[pool.length - 1];
  const byKg = Math.ceil(skippedKg / largest.capacity_kg);
  const byCrates = Math.ceil(skippedCrates / largest.max_crates_capacity);
  const quantity = Math.max(1, byKg, byCrates);

  return {
    tierId: largest.id,
    tier: largest,
    quantity,
    reason: 'multi_unit_overflow',
  };
}

/**
 * Construye vehículos virtuales temporales compatibles con RoutePlanner, /api/transport/optimize y /api/transport/confirm.
 */
export function buildVirtualSupportVehicles(
  tierId: SupportVehicleTierId,
  quantity: number,
  existingIds: string[] = []
): VirtualSupportVehicle[] {
  const tier = SUPPORT_VEHICLE_CATALOG.find((t) => t.id === tierId) || SUPPORT_VEHICLE_CATALOG[2];
  const safeQty = Math.max(1, Math.min(20, Math.floor(Number(quantity) || 1)));
  const usedIds = new Set(existingIds);
  const result: VirtualSupportVehicle[] = [];

  let seq = 1;
  while (result.length < safeQty && seq <= 100) {
    const id = `virtual-support-${tier.id}-${seq}`;
    if (!usedIds.has(id)) {
      usedIds.add(id);
      result.push({
        id,
        plate: `${tier.platePrefix}-${seq}`,
        vehicle_type: 'Tercero',
        capacity_kg: tier.capacity_kg,
        max_crates_capacity: tier.max_crates_capacity,
        driver_id: null,
        driver_name: 'Apoyo Externo (Por asignar)',
        is_refrigerated: tier.is_refrigerated,
        is_virtual_support: true,
        support_fixed_cost: tier.supportFixedCost,
        support_tier_label: tier.label,
      });
    }
    seq++;
  }

  return result;
}

export type SupportFleetMix = Record<SupportVehicleTierId, number>;

export function createInitialSupportMix(rec?: SupportFleetRecommendation): SupportFleetMix {
  const mix: SupportFleetMix = {
    moto: 0,
    van: 0,
    nhr: 0,
    npr: 0,
    furgon: 0,
  };
  if (rec?.tierId && rec.quantity > 0) {
    mix[rec.tierId] = Math.min(20, Math.max(0, Math.floor(rec.quantity)));
  }
  return mix;
}

export function buildVirtualSupportFleetFromMix(
  mix: Partial<SupportFleetMix>,
  existingIds: string[] = []
): VirtualSupportVehicle[] {
  const usedIds = new Set(existingIds);
  const combined: VirtualSupportVehicle[] = [];

  for (const tier of SUPPORT_VEHICLE_CATALOG) {
    const rawQty = Number(mix[tier.id] || 0);
    const qty = Math.min(20, Math.max(0, Math.floor(Number.isFinite(rawQty) ? rawQty : 0)));
    if (qty <= 0) continue;
    const built = buildVirtualSupportVehicles(tier.id, qty, Array.from(usedIds));
    for (const v of built) {
      usedIds.add(v.id);
      combined.push(v);
    }
  }

  return combined;
}

export function summarizeSupportMix(mix: Partial<SupportFleetMix>): {
  totalVehicles: number;
  totalKg: number;
  totalCrates: number;
} {
  let totalVehicles = 0;
  let totalKg = 0;
  let totalCrates = 0;

  for (const tier of SUPPORT_VEHICLE_CATALOG) {
    const rawQty = Number(mix[tier.id] || 0);
    const qty = Math.min(20, Math.max(0, Math.floor(Number.isFinite(rawQty) ? rawQty : 0)));
    if (qty <= 0) continue;
    totalVehicles += qty;
    totalKg += qty * tier.capacity_kg;
    totalCrates += qty * tier.max_crates_capacity;
  }

  return { totalVehicles, totalKg, totalCrates };
}

export const ELASTIC_SUPPORT_ID_PREFIX = 'virtual-support-elastic-';

const ELASTIC_POOL_TIERS: readonly SupportVehicleTierId[] = ['van', 'nhr', 'npr', 'furgon'] as const;

/**
 * Pool elástico pre-dimensionado de 8 vehículos virtuales (2 Van, 2 NHR, 2 NPR, 2 Furgón)
 * para resolver déficits de capacidad en 1 sola corrida de Auto-Asignar (Escenario 533).
 */
export function buildElasticSupportPool(existingIds: string[] = []): VirtualSupportVehicle[] {
  const usedIds = new Set(existingIds);
  const pool: VirtualSupportVehicle[] = [];

  for (const tierId of ELASTIC_POOL_TIERS) {
    const tier = SUPPORT_VEHICLE_CATALOG.find((t) => t.id === tierId);
    if (!tier) continue;

    let added = 0;
    let seq = 1;
    while (added < 2 && seq <= 100) {
      const id = `${ELASTIC_SUPPORT_ID_PREFIX}${tier.id}-${seq}`;
      if (!usedIds.has(id)) {
        usedIds.add(id);
        pool.push({
          id,
          plate: `${tier.platePrefix}-${seq}`,
          vehicle_type: 'Tercero',
          capacity_kg: tier.capacity_kg,
          max_crates_capacity: tier.max_crates_capacity,
          driver_id: null,
          driver_name: 'Apoyo Externo (Por asignar)',
          is_refrigerated: false,
          is_virtual_support: true,
          support_fixed_cost: tier.supportFixedCost,
          support_tier_label: tier.label,
        });
        added++;
      }
      seq++;
    }
  }

  return pool;
}
