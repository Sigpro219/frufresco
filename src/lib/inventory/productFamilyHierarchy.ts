/**
 * Escenario 612: Motor Determinístico Único de Familia Padre-Hijo y Conversión UOM ($0).
 * Compartido entre Compras, Recepción, Picking (Cockpit + Tablero TV) e Impresiones.
 * Paridad 1:1 con normalize_family_uom() y handle_picking_inventory_deduction() en SQL.
 */

export type FamilyUomBucket = 'KG' | 'LB' | 'G' | 'UN';

export interface FamilyHierarchyProduct {
  id: string;
  name?: string | null;
  accounting_id?: number | string | null;
  parent_id?: string | null;
  unit_of_measure?: string | null;
  weight_kg?: number | null;
  web_conversion_factor?: number | null;
}

export interface ResolvedFamilyRoot {
  rootId: string;
  rootProduct: FamilyHierarchyProduct | null;
  isSelfParent: boolean;
  isChild: boolean;
  depth: number;
}

export interface RootUnitFactorResult {
  factor: number | null;
  blocked: boolean;
  reason?: 'SIN_FACTOR_CROSS_UOM';
}

export interface ConvertToRootResult {
  qty: number;
  factor: number | null;
  blocked: boolean;
  targetProductId: string;
}

/**
 * Normaliza cualquier UOM del catálogo a uno de los 4 cubos cerrados ('KG' | 'LB' | 'G' | 'UN').
 * Espejo exacto de public.normalize_family_uom(TEXT) en PostgreSQL.
 */
export function normalizeFamilyUom(rawUnit?: string | null): FamilyUomBucket {
  const u = (rawUnit || '').trim().toLowerCase();
  if (u === 'kg' || u === 'kilo' || u === 'kilos' || u === 'kilogramo' || u === 'kilogramos') {
    return 'KG';
  }
  if (u === 'lb' || u === 'libra' || u === 'libras') {
    return 'LB';
  }
  if (u === 'g' || u === 'gr' || u === 'gramo' || u === 'gramos') {
    return 'G';
  }
  return 'UN';
}

function getCatalogProduct(
  catalogById: Map<string, FamilyHierarchyProduct> | Record<string, FamilyHierarchyProduct>,
  id: string
): FamilyHierarchyProduct | undefined {
  if (catalogById instanceof Map) return catalogById.get(id);
  return catalogById[id];
}

/**
 * Resuelve la raíz efectiva de la familia siguiendo `parent_id` hasta `maxDepth` (default 5).
 * Inmune a auto-referencias (`parent_id === id`), ciclos y padres inexistentes en catálogo.
 */
export function resolveFamilyRoot(
  productId: string,
  catalogById: Map<string, FamilyHierarchyProduct> | Record<string, FamilyHierarchyProduct>,
  maxDepth = 5
): ResolvedFamilyRoot {
  const initial = getCatalogProduct(catalogById, productId) ?? null;
  const isSelfParent = Boolean(initial?.parent_id && initial.parent_id === initial.id);

  let currentId = productId;
  let depth = 0;
  const visited = new Set<string>([productId]);

  while (depth < maxDepth) {
    const curr = getCatalogProduct(catalogById, currentId);
    if (!curr || !curr.parent_id) break;
    if (curr.parent_id === currentId) break;
    if (visited.has(curr.parent_id)) break;

    const parent = getCatalogProduct(catalogById, curr.parent_id);
    if (!parent) break;

    visited.add(parent.id);
    currentId = parent.id;
    depth += 1;
  }

  return {
    rootId: currentId,
    rootProduct: getCatalogProduct(catalogById, currentId) ?? null,
    isSelfParent,
    isChild: currentId !== productId,
    depth,
  };
}

/**
 * Calcula el factor multiplicativo para llevar cantidades desde `child` hasta la UOM de `root`.
 * - Misma UOM normalizada o raíz/self-parent -> 1 (ignora web_conversion_factor sucio).
 * - Pares métricos estándar (KG/LB/G) -> equivalencia exacta (Lb = 0.5 Kg).
 * - UN -> KG -> precedencia weight_kg > web_conversion_factor > paquete 250/500g > 1.0.
 * - Raíz no-KG con UOM distinta -> blocked: true (SIN_FACTOR_CROSS_UOM).
 */
export function resolveToRootUnitFactor(
  child: FamilyHierarchyProduct,
  root: FamilyHierarchyProduct | null
): RootUnitFactorResult {
  if (!root || child.id === root.id) {
    return { factor: 1, blocked: false };
  }

  const childBucket = normalizeFamilyUom(child.unit_of_measure);
  const rootBucket = normalizeFamilyUom(root.unit_of_measure);

  if (childBucket === rootBucket) {
    return { factor: 1, blocked: false };
  }

  if (childBucket === 'LB' && rootBucket === 'KG') return { factor: 0.5, blocked: false };
  if (childBucket === 'KG' && rootBucket === 'LB') return { factor: 2, blocked: false };
  if (childBucket === 'G' && rootBucket === 'KG') return { factor: 0.001, blocked: false };
  if (childBucket === 'KG' && rootBucket === 'G') return { factor: 1000, blocked: false };
  if (childBucket === 'G' && rootBucket === 'LB') return { factor: 0.002, blocked: false };
  if (childBucket === 'LB' && rootBucket === 'G') return { factor: 500, blocked: false };

  if (childBucket === 'UN' && rootBucket === 'KG') {
    const weightKg = Number(child.weight_kg);
    if (Number.isFinite(weightKg) && weightKg > 0) {
      return { factor: weightKg, blocked: false };
    }
    const wf = Number(child.web_conversion_factor);
    if (Number.isFinite(wf) && wf > 0) {
      return { factor: wf, blocked: false };
    }
    const rawUom = (child.unit_of_measure || '').trim().toLowerCase();
    if (rawUom === 'paquete 250 gramos') return { factor: 0.25, blocked: false };
    if (rawUom === 'paquete 500 gramos') return { factor: 0.5, blocked: false };
    return { factor: 1, blocked: false };
  }

  return { factor: null, blocked: true, reason: 'SIN_FACTOR_CROSS_UOM' };
}

/**
 * Convierte una cantidad del SKU `child` hacia la UOM del `root`.
 * Si está bloqueado (cross-UOM no-KG), retorna la cantidad redondeada y `targetProductId = child.id`.
 */
export function convertQtyToFamilyRoot(
  qty: number,
  child: FamilyHierarchyProduct,
  root: FamilyHierarchyProduct | null
): ConvertToRootResult {
  const { factor, blocked } = resolveToRootUnitFactor(child, root);
  if (blocked || factor === null) {
    return {
      qty: Math.round(qty * 100) / 100,
      factor: null,
      blocked: true,
      targetProductId: child.id,
    };
  }
  return {
    qty: Math.round(qty * factor * 100) / 100,
    factor,
    blocked: false,
    targetProductId: root?.id || child.id,
  };
}
