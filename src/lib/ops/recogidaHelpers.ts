/**
 * Helpers puros de negocio para el riel de Recogidas (Escenario 562).
 * Compartidos entre UI, API y Banco de Pruebas automatizado.
 */

export const WAREHOUSE_COLLABORATOR_ROLES = new Set([
  'AUX DE BODEGA',
  'AUX DE RUTA',
  'CONDUCTOR',
  'COORDINADOR DE OPERACIONES',
  'LIDER DE INVENTARIO',
  'LIDER DE BODEGA',
  'LIDER DE LISTA',
  'SUPERVISOR',
  'OPERATIONS',
  'ADMIN',
  'SYS_ADMIN',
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

/**
 * Filtro OR compartido para continuidad operativa en el corte 17:00 COT (Enmienda Escenario 580):
 * mantiene visibles compras pending_pickup dentro de una ventana máxima de 48h e ítems de despachos activos.
 */
export function buildPickupContinuityOrFilter(
  shiftStartISO: string,
  activeDispatchIds: string[] = [],
  pendingCutoffISO?: string
): string {
  const effectiveCutoff =
    pendingCutoffISO ||
    (() => {
      const shiftMs = new Date(shiftStartISO).getTime();
      const baseMs = Number.isFinite(shiftMs) ? shiftMs : Date.now();
      return new Date(baseMs - 48 * 3600 * 1000).toISOString();
    })();
  const parts = [
    `created_at.gte.${shiftStartISO}`,
    `and(status.eq.pending_pickup,created_at.gte.${effectiveCutoff})`,
  ];
  const cleanIds = Array.from(new Set(activeDispatchIds.map((id) => id.trim()).filter(Boolean)));
  if (cleanIds.length > 0) {
    parts.push(`pickup_dispatch_id.in.(${cleanIds.join(',')})`);
  }
  return parts.join(',');
}

export interface PostponedMetadata {
  reason: string;
  at: string | null;
}

export function parsePostponedFromNotes(notes?: string | null): PostponedMetadata | null {
  if (!notes) return null;
  try {
    const parsed = JSON.parse(notes);
    if (parsed && typeof parsed === 'object' && typeof parsed.postponed_reason === 'string' && parsed.postponed_reason.trim()) {
      return {
        reason: parsed.postponed_reason.trim(),
        at: typeof parsed.postponed_at === 'string' ? parsed.postponed_at : null,
      };
    }
  } catch {
    // notes puede ser texto plano legado
  }
  return null;
}

export function mergePostponedNotes(
  existingNotes: string | null | undefined,
  reason: string | null,
  atIso?: string | null
): string | null {
  let base: Record<string, unknown> = {};
  if (existingNotes) {
    try {
      const parsed = JSON.parse(existingNotes);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        base = { ...parsed };
      } else {
        base = { raw_note: existingNotes };
      }
    } catch {
      base = { raw_note: existingNotes };
    }
  }
  if (reason && reason.trim()) {
    base.postponed_reason = reason.trim();
    base.postponed_at = atIso || new Date().toISOString();
  } else {
    delete base.postponed_reason;
    delete base.postponed_at;
  }
  return Object.keys(base).length > 0 ? JSON.stringify(base) : null;
}

/**
 * Calcula la actualización del despacho padre cuando Compras anula/rechaza un ítem.
 * Si el despacho ya está cerrado o cancelado retorna null.
 */
export function buildDispatchUpdateOnPurchaseVoid<T extends { quantity?: number | null; picked_up_quantity?: number | null; purchase_unit?: string | null }>(
  dispatchRow: { status?: string | null; delivered_at?: string | null },
  activeSiblings: T[],
  nowIso: string,
  estimateWeightKg: (item: T) => number
): Record<string, unknown> | null {
  if (dispatchRow.status === 'received_closed' || dispatchRow.status === 'cancelled') {
    return null;
  }
  if (activeSiblings.length === 0) {
    return {
      status: 'cancelled',
      delivered_at: dispatchRow.delivered_at || nowIso,
      received_closed_at: nowIso,
      notes: 'closed_by: purchase_voided_all',
    };
  }
  const totalKg =
    Math.round(activeSiblings.reduce((acc, item) => acc + estimateWeightKg(item), 0) * 10) / 10;
  return {
    item_count: activeSiblings.length,
    total_estimated_kg: totalKg,
  };
}

export interface CollaboratorDirectoryRow {
  id: string;
  contact_name?: string | null;
  full_name?: string | null;
  role?: string | null;
  email?: string | null;
  specialty?: string | null;
  is_active?: boolean | null;
}

export interface ProfileDirectoryRow {
  id: string;
  role?: string | null;
  contact_name?: string | null;
  company_name?: string | null;
  email?: string | null;
  custom_permissions?: string[] | null;
  collaborator_id?: string | null;
}

export interface WarehouseOperatorItem {
  id: string;
  display_name: string;
  role: string;
  disabled: boolean;
  linked: boolean;
}

/**
 * Cruza colaboradores activos de `specialty = 'BODEGA'` con `profiles` operativos
 * para exponer el universo completo en Recogidas sin violar FK `pickup_dispatches.assigned_to -> profiles(id)`.
 */
export function mergeWarehouseOperators(
  collaborators: CollaboratorDirectoryRow[],
  profiles: ProfileDirectoryRow[]
): WarehouseOperatorItem[] {
  const CLIENT_ROLES = new Set(['b2b_client', 'b2c_client', 'client']);
  const nonClientProfiles = profiles.filter(
    (p) => !CLIENT_ROLES.has(String(p.role || '').trim().toLowerCase())
  );

  const profileByCollabId = new Map<string, ProfileDirectoryRow>();
  const profileByEmail = new Map<string, ProfileDirectoryRow>();
  for (const p of nonClientProfiles) {
    if (p.collaborator_id) {
      profileByCollabId.set(p.collaborator_id, p);
    }
    const normEmail = String(p.email || '').trim().toLowerCase();
    if (normEmail && !profileByEmail.has(normEmail)) {
      profileByEmail.set(normEmail, p);
    }
  }

  const result = new Map<string, WarehouseOperatorItem>();
  const linkedProfileIds = new Set<string>();

  for (const col of collaborators) {
    if (col.is_active === false) continue;
    if (String(col.specialty || '').trim().toUpperCase() !== 'BODEGA') continue;

    const normEmail = String(col.email || '').trim().toLowerCase();
    const matchedProfile =
      profileByCollabId.get(col.id) || (normEmail ? profileByEmail.get(normEmail) : undefined);

    if (matchedProfile) {
      linkedProfileIds.add(matchedProfile.id);
      result.set(matchedProfile.id, {
        id: matchedProfile.id,
        display_name:
          String(col.contact_name || col.full_name || '').trim() ||
          String(matchedProfile.contact_name || '').trim() ||
          String(matchedProfile.company_name || '').trim() ||
          String(matchedProfile.email || '').trim() ||
          'Operador',
        role: String(col.role || matchedProfile.role || 'BODEGA').trim(),
        disabled: false,
        linked: true,
      });
    } else {
      const collabKey = `collab:${col.id}`;
      result.set(collabKey, {
        id: collabKey,
        display_name: String(col.contact_name || col.full_name || '').trim() || 'Colaborador Bodega',
        role: String(col.role || 'BODEGA').trim(),
        disabled: true,
        linked: false,
      });
    }
  }

  for (const p of nonClientProfiles) {
    if (linkedProfileIds.has(p.id) || result.has(p.id)) continue;
    if (!isWarehouseCollaboratorRole(p.role, p.custom_permissions)) continue;
    result.set(p.id, {
      id: p.id,
      display_name:
        String(p.contact_name || '').trim() ||
        String(p.company_name || '').trim() ||
        String(p.email || '').trim() ||
        'Operador',
      role: String(p.role || 'ops').trim(),
      disabled: false,
      linked: true,
    });
  }

  return Array.from(result.values()).sort((a, b) => {
    if (a.disabled !== b.disabled) return a.disabled ? 1 : -1;
    return a.display_name.localeCompare(b.display_name, 'es');
  });
}
