import { normalizeDemandToKg } from '@/lib/procurement/procurementNettingEngine';
import { computeLineWeightKg } from '@/lib/orders/unitConversionEngine';

export interface TargetMassProduct {
  parent_id?: string | null;
  unit_of_measure?: string | null;
  parent_unit_of_measure?: string | null;
  weight_kg?: number | null;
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
