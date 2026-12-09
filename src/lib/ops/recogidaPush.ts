import { verifySessionAndPermission, verifySessionAndRole } from '@/lib/auth';
import { createAdminClient } from '@/lib/supabase';
import { OPS_DISPATCHER_ROLES, sendPickupDispatchPush } from '@/lib/ops/opsPush';

export { sendPickupDispatchPush };

const DISPATCHER_ROLES = OPS_DISPATCHER_ROLES;

/**
 * Valida que el solicitante tenga sesión activa y rol/permiso exclusivo de despacho para asignar o reasignar paquetes de recogida.
 */
export async function verifyRecogidaDispatcher(request: Request): Promise<{
  authorized: boolean;
  userId?: string;
  error?: string;
  status?: number;
}> {
  const permAuth = await verifySessionAndPermission(request, 'ops.recogida.dispatch');
  if (permAuth.authorized && permAuth.user?.id) {
    return { authorized: true, userId: permAuth.user.id };
  }

  const sessionAuth = await verifySessionAndRole(request);
  if (!sessionAuth.authorized || !sessionAuth.user?.id) {
    return {
      authorized: false,
      error: sessionAuth.error || 'No autorizado',
      status: 401,
    };
  }

  const admin = createAdminClient();
  const { data: profile } = await admin
    .from('profiles')
    .select('id, role, custom_permissions')
    .eq('id', sessionAuth.user.id)
    .maybeSingle();

  const role = String(profile?.role || '').trim().toLowerCase();
  const perms = Array.isArray(profile?.custom_permissions)
    ? profile.custom_permissions.map((p: unknown) => String(p).toLowerCase())
    : [];

  const allowed =
    DISPATCHER_ROLES.has(role) ||
    perms.includes('*') ||
    perms.includes('ops.recogida.*') ||
    perms.includes('ops.recogida.dispatch') ||
    perms.includes('ops.recogida.settings');

  if (!allowed) {
    return {
      authorized: false,
      error: 'Sin permiso para despachar recogidas',
      status: 403,
    };
  }

  return { authorized: true, userId: sessionAuth.user.id };
}
