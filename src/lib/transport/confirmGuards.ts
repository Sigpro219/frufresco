/**
 * Guardas puras de confirmación de rutas TMS (Escenario 574/585).
 */
export interface ConfirmAssignmentsValidationResult {
  valid: boolean;
  nonEmptyVehicleCount: number;
  totalOrderCount: number;
  duplicateOrderIds: string[];
  error?: string;
}

export function validateConfirmAssignments(
  assignments: Record<string, string[]>
): ConfirmAssignmentsValidationResult {
  const seen = new Set<string>();
  const duplicates = new Set<string>();
  let nonEmptyVehicleCount = 0;
  let totalOrderCount = 0;

  for (const [, orderIds] of Object.entries(assignments || {})) {
    if (!Array.isArray(orderIds) || orderIds.length === 0) continue;
    nonEmptyVehicleCount++;
    for (const rawId of orderIds) {
      const id = String(rawId || '').trim();
      if (!id) continue;
      totalOrderCount++;
      if (seen.has(id)) {
        duplicates.add(id);
      } else {
        seen.add(id);
      }
    }
  }

  if (nonEmptyVehicleCount === 0 || totalOrderCount === 0) {
    return {
      valid: false,
      nonEmptyVehicleCount,
      totalOrderCount,
      duplicateOrderIds: [],
      error: 'No hay pedidos asignados a ningún vehículo para confirmar.',
    };
  }

  if (duplicates.size > 0) {
    return {
      valid: false,
      nonEmptyVehicleCount,
      totalOrderCount,
      duplicateOrderIds: Array.from(duplicates),
      error: `Pedidos duplicados en múltiples vehículos: ${Array.from(duplicates).join(', ')}`,
    };
  }

  return {
    valid: true,
    nonEmptyVehicleCount,
    totalOrderCount,
    duplicateOrderIds: [],
  };
}
