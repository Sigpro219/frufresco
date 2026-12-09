/**
 * Resumen determinístico puro de asignaciones de optimización TMS (Escenario 574/585).
 */
export interface OptimizeAssignmentSummaryInput {
  assignments: Record<string, string[]>;
  unassignedOrderIds: string[];
  vehiclePlatesById?: Record<string, string>;
}

export interface OptimizeAssignmentSummary {
  totalVehiclesUsed: number;
  totalAssignedOrders: number;
  totalUnassignedOrders: number;
  platesSummary: string[];
}

export function summarizeOptimizeAssignments(
  input: OptimizeAssignmentSummaryInput
): OptimizeAssignmentSummary {
  const entries = Object.entries(input.assignments || {}).filter(
    ([, orderIds]) => Array.isArray(orderIds) && orderIds.length > 0
  );
  const totalAssignedOrders = entries.reduce((sum, [, ids]) => sum + ids.length, 0);
  const platesSummary = entries.map(([vid, ids]) => {
    const label = input.vehiclePlatesById?.[vid] || vid;
    return `${label}: ${ids.length}`;
  });

  return {
    totalVehiclesUsed: entries.length,
    totalAssignedOrders,
    totalUnassignedOrders: Array.isArray(input.unassignedOrderIds)
      ? input.unassignedOrderIds.length
      : 0,
    platesSummary,
  };
}
