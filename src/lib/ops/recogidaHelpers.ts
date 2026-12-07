/**
 * Helpers puros de negocio para el riel de Recogidas (Escenario 562).
 * Compartidos entre UI, API y Banco de Pruebas automatizado.
 */

export const WAREHOUSE_COLLABORATOR_ROLES = new Set([
  'AUX DE BODEGA',
  'CONDUCTOR',
  'COORDINADOR DE OPERACIONES',
  'LIDER DE INVENTARIO',
  'BODEGA',
  'ALISTADOR',
  'OPERADOR',
  'RECOGIDA',
]);

export function isWarehouseCollaboratorRole(
  role?: string | null,
  customPermissions?: string[] | null
): boolean {
  const normRole = String(role || '').trim().toUpperCase();
  if (WAREHOUSE_COLLABORATOR_ROLES.has(normRole)) {
    return true;
  }
  const perms = Array.isArray(customPermissions)
    ? customPermissions.map((p) => String(p).trim().toLowerCase())
    : [];
  return perms.includes('ops.recogida') || perms.includes('ops.recogida.*');
}

export function canReassignDispatchStatus(status?: string | null): boolean {
  return status === 'assigned' || status === 'accepted';
}

export function buildRejectedAllDispatchClose(nowIso: string) {
  return {
    status: 'cancelled' as const,
    delivered_at: nowIso,
    received_closed_at: nowIso,
    notes: 'closed_by: rejected_all',
  };
}

export function hasUnresolvedTripItems(
  items: Array<{ pickup_loaded_at?: string | null }>
): boolean {
  return items.some((item) => !item.pickup_loaded_at);
}

export function formatSlaDuration(startIso: string, endMs: number): string {
  const startMs = new Date(startIso).getTime();
  if (!Number.isFinite(startMs)) return '00:00';
  const totalSec = Math.max(0, Math.floor((endMs - startMs) / 1000));
  const hrs = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  const mm = String(mins).padStart(2, '0');
  const ss = String(secs).padStart(2, '0');
  return hrs > 0 ? `${hrs}:${mm}:${ss}` : `${mm}:${ss}`;
}
