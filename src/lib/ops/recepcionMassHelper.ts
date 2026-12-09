import { normalizeDemandToKg } from '@/lib/procurement/procurementNettingEngine';
import { computeLineWeightKg } from '@/lib/orders/unitConversionEngine';
import { checkUserPermission } from '@/lib/authContext';

export interface TargetMassProduct {
  parent_id?: string | null;
  unit_of_measure?: string | null;
  parent_unit_of_measure?: string | null;
  weight_kg?: number | null;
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
  if (!product?.parent_id) return qty;
  const childUom = (product.unit_of_measure || '').trim();
  const parentUom = (product.parent_unit_of_measure || '').trim();
  if (parentUom && childUom.toLowerCase() !== parentUom.toLowerCase()) {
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
