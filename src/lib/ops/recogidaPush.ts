import * as webpush from 'web-push';
import { verifySessionAndPermission, verifySessionAndRole } from '@/lib/auth';
import { createAdminClient } from '@/lib/supabase';

const DISPATCHER_ROLES = new Set([
  'admin',
  'ceo',
  'gerencia',
  'supervisor',
  'sys_admin',
  'operations',
  'coordinador de operaciones',
  'comprador',
]);

/**
 * Valida que el solicitante tenga sesión activa y rol/permiso para asignar o reasignar paquetes de recogida.
 */
export async function verifyRecogidaDispatcher(request: Request): Promise<{
  authorized: boolean;
  userId?: string;
  error?: string;
  status?: number;
}> {
  const permAuth = await verifySessionAndPermission(request, 'ops.recogida');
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
    perms.includes('ops.recogida') ||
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

/**
 * Envía Web Push (VAPID) best-effort a todas las suscripciones activas del operador destino.
 * Si faltan llaves VAPID en el entorno, omite el envío sin fallar la operación principal.
 */
export async function sendPickupDispatchPush(params: {
  targetUserId: string;
  dispatchId: string;
  dispatchCode: string;
  totalKg: number;
  itemCount: number;
}): Promise<{ sent: number; skippedReason?: string }> {
  const publicKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;
  const privateKey = process.env.VAPID_PRIVATE_KEY;
  if (!publicKey || !privateKey) {
    return { sent: 0, skippedReason: 'vapid_keys_not_configured' };
  }

  try {
    webpush.setVapidDetails(
      process.env.VAPID_SUBJECT || 'mailto:operaciones@frufresco.co',
      publicKey,
      privateKey
    );

    const admin = createAdminClient();
    const { data: subs } = await admin
      .from('push_subscriptions')
      .select('id, endpoint, p256dh, auth')
      .eq('user_id', params.targetUserId);

    if (!subs || subs.length === 0) {
      return { sent: 0, skippedReason: 'no_subscriptions' };
    }

    const payload = JSON.stringify({
      title: `Nuevo paquete ${params.dispatchCode}`,
      body: `${params.itemCount} ítem(s) · ${params.totalKg} kg listos para recoger. Toca para aceptar.`,
      dispatchId: params.dispatchId,
      url: `/ops/recogida?dispatch=${encodeURIComponent(params.dispatchId)}`,
    });

    let sent = 0;
    const expiredIds: string[] = [];

    await Promise.all(
      subs.map(async (sub) => {
        try {
          await webpush.sendNotification(
            {
              endpoint: sub.endpoint,
              keys: { p256dh: sub.p256dh, auth: sub.auth },
            },
            payload,
            { urgency: 'high', TTL: 120 }
          );
          sent += 1;
        } catch (err: unknown) {
          const statusCode = (err as { statusCode?: number })?.statusCode;
          if (statusCode === 404 || statusCode === 410) {
            expiredIds.push(sub.id);
          } else {
            console.warn('[WebPush] Error enviando notificación:', err);
          }
        }
      })
    );

    if (expiredIds.length > 0) {
      await admin.from('push_subscriptions').delete().in('id', expiredIds);
    }

    return { sent };
  } catch (err) {
    console.warn('[WebPush] Fallo general no bloqueante:', err);
    return { sent: 0, skippedReason: 'push_exception' };
  }
}
