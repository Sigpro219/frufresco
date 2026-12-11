import { normalizeDemandToKg } from '@/lib/procurement/procurementNettingEngine';
import { computeLineWeightKg } from '@/lib/orders/unitConversionEngine';
import { checkUserPermission } from '@/lib/authContext';
import { normalizeFamilyUom, resolveToRootUnitFactor } from '@/lib/inventory/productFamilyHierarchy';

export interface TargetMassProduct {
  id?: string | null;
  parent_id?: string | null;
  unit_of_measure?: string | null;
  parent_unit_of_measure?: string | null;
  weight_kg?: number | null;
  web_conversion_factor?: number | null;
}

const SUPERVISOR_ALLOWED_ROLES = new Set([
  'admin',
  'sys_admin',
  'super_admin',
  'web_admin',
  'director',
  'operations',
  'supervisor',
  'plant_supervisor',
  'ops_supervisor',
  'inventory_manager',
  'coordinador de operaciones',
  'lider de inventario',
]);

/**
 * Guardia RBAC unificada para /ops/recepcion/supervisor y submódulo de Donaciones (Escenario 579).
 */
export function canAccessRecepcionSupervisor(profile: any, roles: any[] = []): boolean {
  if (!profile) return false;
  const normalizedRole = String(profile.role || '').trim().toLowerCase();
  if (['b2b_client', 'b2c_client', 'client'].includes(normalizedRole)) return false;

  const customPerms: string[] = Array.isArray(profile.custom_permissions) ? profile.custom_permissions : [];
  if (customPerms.some((rule) => String(rule).trim().toLowerCase() === '-ops.recepcion.supervisor')) {
    return false;
  }

  if (
    checkUserPermission(profile, 'ops.recepcion.supervisor', roles) ||
    checkUserPermission(profile, 'admin.orders', roles)
  ) {
    return true;
  }

  return SUPERVISOR_ALLOWED_ROLES.has(normalizedRole);
}

/**
 * Sanitiza entradas decimales bajo Estándar 5B (coma a punto, un solo separador decimal).
 */
export function sanitizeDecimalInput(raw: string): string {
  const normalized = String(raw || '').replace(/,/g, '.').replace(/[^0-9.]/g, '');
  const firstDot = normalized.indexOf('.');
  if (firstDot === -1) return normalized;
  return normalized.slice(0, firstDot + 1) + normalized.slice(firstDot + 1).replace(/\./g, '');
}

/**
 * Convierte una cantidad en UOM hijo a masa/UOM del producto padre (cuando existe parent_id).
 * Si el producto no tiene parent_id, devuelve la cantidad original sin alterar.
 */
export function computeTargetMass(
  qty: number,
  product?: TargetMassProduct | null,
  variantLabel?: string | null
): number {
  if (!product?.parent_id || (product.id && product.parent_id === product.id)) return qty;
  const childUom = (product.unit_of_measure || '').trim();
  const parentUom = (product.parent_unit_of_measure || '').trim();
  const childBucket = normalizeFamilyUom(childUom);
  const parentBucket = normalizeFamilyUom(parentUom);

  if (parentUom && childBucket !== parentBucket) {
    const res = resolveToRootUnitFactor(
      {
        id: product.id || 'child',
        parent_id: product.parent_id,
        unit_of_measure: childUom,
        weight_kg: product.weight_kg,
        web_conversion_factor: product.web_conversion_factor,
      },
      {
        id: product.parent_id,
        unit_of_measure: parentUom,
      }
    );
    if (!res.blocked && res.factor !== null) {
      return Math.round(qty * res.factor * 100) / 100;
    }
    const massKg = computeLineWeightKg({
      quantity: qty,
      billingUnit: childUom,
      productUnitOfMeasure: childUom,
      productWeightKg: product.weight_kg,
    });
    return Math.round(massKg * 100) / 100;
  }
  const norm = normalizeDemandToKg({
    quantity: qty,
    rawUnit: childUom,
    productUom: childUom,
    variantLabel,
    productWeightKg: product.weight_kg,
  });
  return Math.round(norm.effectiveQty * 100) / 100;
}

export type ScaleAttemptOutcome =
  | 'exact'
  | 'reweigh_deficit'
  | 'reweigh_excess'
  | 'deficit_confirmed'
  | 'excess_confirmed';

export interface ScaleAttemptEvaluation {
  outcome: ScaleAttemptOutcome;
  attemptStatus: 'valid' | 'invalid';
  nextAttemptCount: number;
  shouldClearInput: boolean;
  message: string;
}

/**
 * Evalúa un pesaje ciego en báscula exigiendo doble pesaje simétrico tanto en déficit como en excedente (Escenario 609).
 */
export function evaluateScaleAttempt(
  measured: number,
  expected: number,
  attemptCount: number
): ScaleAttemptEvaluation {
  const tolerance = 0.05;
  if (Math.abs(measured - expected) < tolerance) {
    return {
      outcome: 'exact',
      attemptStatus: 'valid',
      nextAttemptCount: 0,
      shouldClearInput: false,
      message: 'Cantidad Correcta. Verifique Calidad.',
    };
  }

  const isExcess = measured >= expected + tolerance;
  if (attemptCount === 0) {
    return {
      outcome: isExcess ? 'reweigh_excess' : 'reweigh_deficit',
      attemptStatus: 'invalid',
      nextAttemptCount: 1,
      shouldClearInput: true,
      message: 'Diferencia detectada. Por favor, pese nuevamente.',
    };
  }

  if (isExcess) {
    return {
      outcome: 'excess_confirmed',
      attemptStatus: 'valid',
      nextAttemptCount: attemptCount + 1,
      shouldClearInput: false,
      message: 'Peso confirmado (Excedente). Verifique Calidad.',
    };
  }

  return {
    outcome: 'deficit_confirmed',
    attemptStatus: 'invalid',
    nextAttemptCount: attemptCount + 1,
    shouldClearInput: false,
    message: 'Diferencia confirmada. Proceda con validación de excepción.',
  };
}

/**
 * Impide marcar una compra como received_partial si la cantidad ingresada no corresponde a un déficit real.
 */
export function isPartialSubmitBlockedByExcess(receivedQty: number, expected: number): boolean {
  return receivedQty >= expected - 0.05;
}

export interface RecepcionSearchableItem {
  product?: {
    name?: string | null;
    accounting_id?: number | string | null;
  } | null;
  provider?: {
    name?: string | null;
  } | null;
  pickup_dispatch?: {
    dispatch_code?: string | null;
  } | null;
}

/**
 * Filtra tarjetas de recepción por #ID contable, nombre de producto, proveedor o código REC-XXXX.
 */
export function matchesRecepcionSearch(item: RecepcionSearchableItem, rawQuery: string): boolean {
  const query = String(rawQuery || '').trim().toLowerCase();
  if (!query) return true;
  const cleanIdQuery = query.startsWith('#') ? query.slice(1).trim() : query;
  const accountingId = item.product?.accounting_id != null ? String(item.product.accounting_id).toLowerCase() : '';
  const productName = String(item.product?.name || '').toLowerCase();
  const providerName = String(item.provider?.name || '').toLowerCase();
  const dispatchCode = String(item.pickup_dispatch?.dispatch_code || '').toLowerCase();

  return (
    (cleanIdQuery.length > 0 && accountingId.includes(cleanIdQuery)) ||
    productName.includes(query) ||
    providerName.includes(query) ||
    dispatchCode.includes(query)
  );
}
