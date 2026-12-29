import * as webpush from 'web-push';
import { verifySessionAndRole } from '@/lib/auth';
import { createAdminClient } from '@/lib/supabase';
import type { OpsAndonModule } from '@/lib/ops/truckRiskEngine';

export const OPS_DISPATCHER_ROLES = new Set([
    'admin',
    'ceo',
    'gerencia',
    'supervisor',
    'sys_admin',
    'operations',
    'coordinador de operaciones',
]);

export interface OperationalProfileForPerm {
    id?: string;
    role?: string | null;
    custom_permissions?: unknown;
}

export interface SystemRoleConfig {
    value: string;
    permissions?: string[];
}

function isRuleExpired(rule: string): boolean {
    const match = rule.match(/(?:#until:|#exp:|@until:|#expires:)([\w\-:.]+)/i);
    if (match && match[1]) {
        const expDate = new Date(match[1]).getTime();
        if (!Number.isNaN(expDate) && Date.now() > expDate) {
            return true;
        }
    }
    return false;
}

function cleanRuleString(rule: string): string {
    return rule.replace(/(?:#until:|#exp:|@until:|#expires:)[\w\-:.]+/gi, '').replace(/^[-+]/, '');
}

function matchesPermRule(rule: string, target: string): boolean {
    if (isRuleExpired(rule)) return false;
    const cleanRule = cleanRuleString(rule).trim();
    const isTargetHr = target === 'admin.hr' || target.startsWith('admin.hr.');
    if (isTargetHr) {
        if (cleanRule === target) return true;
        if (cleanRule.startsWith('admin.hr.') && (target.startsWith(cleanRule + '.') || target.startsWith(cleanRule + ':'))) {
            return true;
        }
        return false;
    }
    if (cleanRule === '*' || cleanRule === target) return true;
    if (cleanRule.endsWith('*') && target.startsWith(cleanRule.slice(0, -1))) return true;
    if (target.startsWith(cleanRule + '.') || target.startsWith(cleanRule + ':')) return true;
    if (
        (cleanRule === 'admin.commercial.clients' || cleanRule.startsWith('admin.commercial.clients.')) &&
        target.startsWith('admin.clients')
    ) {
        return true;
    }
    if (
        (cleanRule === 'admin.clients' || cleanRule.startsWith('admin.clients.')) &&
        target.startsWith('admin.commercial.clients')
    ) {
        return true;
    }
    return false;
}

function matchesDenyPermRule(rule: string, target: string): boolean {
    if (isRuleExpired(rule)) return false;
    const cleanRule = cleanRuleString(rule).trim();
    if (cleanRule === '*' || cleanRule === target) return true;
    if (cleanRule.endsWith('*') && target.startsWith(cleanRule.slice(0, -1))) return true;
    if ((target.startsWith(cleanRule + '.') || target.startsWith(cleanRule + ':')) && cleanRule !== 'admin.hr') {
        return true;
    }
    return false;
}

/**
 * Evaluador puro server-side de permisos operacionales (replica authContext.tsx:387-474
 * sin `'use client'`, incluyendo negaciones `-ops.*`, `system_roles` case-insensitive y roles operativos).
 */
export function evaluateOperationalPermission(
    profile: OperationalProfileForPerm | null | undefined,
    requiredPerm: string,
    rolesConfig?: SystemRoleConfig[]
): boolean {
    if (!profile) return false;
    const normRole = String(profile.role || '').trim().toLowerCase();
    if (normRole === 'admin' || normRole === 'sys_admin') return true;
    if (normRole === 'b2b_client' || normRole === 'b2c_client') return false;

    const userPerms = Array.isArray(profile.custom_permissions)
        ? profile.custom_permissions.map((p) => String(p))
        : [];

    const normTarget = requiredPerm;
    const isOpsOrderPerm =
        normTarget === 'ops.compras' || normTarget === 'ops.recogida' || normTarget === 'ops.picking';

    const matchesWithAdminOrders = (rule: string, target: string): boolean => {
        if (matchesPermRule(rule, target)) return true;
        if (isOpsOrderPerm && cleanRuleString(rule) === 'admin.orders') return true;
        return false;
    };

    // 1. Negaciones explícitas primero ('-')
    const hasDeny = userPerms.some((p) => p.startsWith('-') && matchesDenyPermRule(p, requiredPerm));
    if (hasDeny) return false;

    // 2. Permisos explícitos del perfil
    const hasAllow = userPerms.some((p) => {
        if (p.startsWith('-') || isRuleExpired(p)) return false;
        const cleanP = cleanRuleString(p);
        if (matchesWithAdminOrders(p, requiredPerm)) return true;
        if (cleanP.startsWith(requiredPerm + '.') || cleanP.startsWith(requiredPerm + ':')) return true;
        return false;
    });
    if (hasAllow) return true;

    // 3. Fallback a `system_roles` (case-insensitive)
    if (rolesConfig && rolesConfig.length > 0) {
        const upperRole = String(profile.role || '').trim().toUpperCase();
        const userRole = rolesConfig.find(
            (r) => String(r.value || '').trim().toUpperCase() === upperRole
        );
        if (userRole) {
            const rolePerms = Array.isArray(userRole.permissions) ? userRole.permissions : [];
            const hasRoleAllow = rolePerms.some((p) => {
                if (isRuleExpired(p)) return false;
                if (matchesWithAdminOrders(p, requiredPerm)) return true;
                const cleanP = cleanRuleString(p);
                if (cleanP.startsWith(requiredPerm + '.') || cleanP.startsWith(requiredPerm + ':')) return true;
                return false;
            });
            if (hasRoleAllow) return true;
        }
    }

    // 4. Acceso operacional por defecto para roles de campo
    const upperOpRole = String(profile.role || '').trim().toUpperCase();
    if (
        requiredPerm === 'ops.compras' &&
        ['COMPRADOR', 'COORDINADOR DE OPERACIONES', 'COMPRADOR ESPECIALISTA', 'LIDER DE LISTA'].includes(upperOpRole)
    ) {
        return true;
    }
    if (
        requiredPerm === 'ops.recogida' &&
        ['CONDUCTOR', 'AUX DE BODEGA', 'AUX DE RUTA', 'COORDINADOR DE OPERACIONES'].includes(upperOpRole)
    ) {
        return true;
    }

    return false;
}

const ANDON_PERMS = [
    'ops.compras',
    'ops.recogida',
    'ops.recepcion',
    'ops.picking',
    'ops.picking.terminal',
    'ops.picking.dashboard',
    'admin.orders',
];

/**
 * Guard compuesto RBAC para todos los endpoints `/api/ops/andon/*`.
 * Bloquea explícitamente clientes B2B/B2C y valida permisos granulares + roles operativos.
 */
export async function verifyOpsAndonAccess(request: Request): Promise<{
    authorized: boolean;
    userId?: string;
    error?: string;
    status?: number;
}> {
    const sessionAuth = await verifySessionAndRole(request);
    if (!sessionAuth.authorized || !sessionAuth.user?.id) {
        return {
            authorized: false,
            error: sessionAuth.error || 'No autorizado',
            status: 401,
        };
    }

    const admin = createAdminClient();
    const [{ data: profile }, { data: rolesSetting }] = await Promise.all([
        admin
            .from('profiles')
            .select('id, role, custom_permissions')
            .eq('id', sessionAuth.user.id)
            .maybeSingle(),
        admin.from('app_settings').select('value').eq('key', 'system_roles').maybeSingle(),
    ]);

    const role = String(profile?.role || '').trim().toLowerCase();
    if (!profile || role === 'b2b_client' || role === 'b2c_client') {
        return { authorized: false, error: 'Acceso restringido a personal operativo', status: 403 };
    }

    let rolesConfig: SystemRoleConfig[] = [];
    if (rolesSetting?.value) {
        try {
            const parsed = typeof rolesSetting.value === 'string'
                ? JSON.parse(rolesSetting.value)
                : rolesSetting.value;
            if (Array.isArray(parsed)) rolesConfig = parsed as SystemRoleConfig[];
        } catch {}
    }

    const allowed =
        OPS_DISPATCHER_ROLES.has(role) ||
        ANDON_PERMS.some((perm) => evaluateOperationalPermission(profile, perm, rolesConfig));

    if (!allowed) {
        return {
            authorized: false,
            error: 'Sin permisos operativos para Torre de Control Andon',
            status: 403,
        };
    }

    return { authorized: true, userId: sessionAuth.user.id };
}

export async function sendWebPushToUsers(params: {
    userIds: string[];
    payload: {
        title: string;
        body: string;
        url?: string;
        tag?: string;
        dispatchId?: string;
    };
}): Promise<{ sent: number; skippedReason?: string }> {
    const publicKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;
    const privateKey = process.env.VAPID_PRIVATE_KEY;
    if (!publicKey || !privateKey) {
        return { sent: 0, skippedReason: 'vapid_keys_not_configured' };
    }

    const uniqueUserIds = Array.from(new Set(params.userIds.filter(Boolean)));
    if (uniqueUserIds.length === 0) {
        return { sent: 0, skippedReason: 'no_target_users' };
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
            .in('user_id', uniqueUserIds);

        if (!subs || subs.length === 0) {
            return { sent: 0, skippedReason: 'no_subscriptions' };
        }

        const serialized = JSON.stringify(params.payload);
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
                        serialized,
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

/**
 * Wrapper compatible para despacho de recogidas en `/ops/recogida`.
 */
export async function sendPickupDispatchPush(params: {
    targetUserId: string;
    dispatchId: string;
    dispatchCode: string;
    totalKg: number;
    itemCount: number;
}): Promise<{ sent: number; skippedReason?: string }> {
    return sendWebPushToUsers({
        userIds: [params.targetUserId],
        payload: {
            title: `Nuevo paquete ${params.dispatchCode}`,
            body: `${params.itemCount} ítem(s) · ${params.totalKg} kg listos para recoger. Toca para aceptar.`,
            dispatchId: params.dispatchId,
            url: `/ops/recogida?dispatch=${encodeURIComponent(params.dispatchId)}`,
        },
    });
}

/**
 * Envía Web Push Andon al responsable exacto; si `targetUserId` es null o no tiene suscripciones,
 * resuelve destinatarios por módulo (`ops.<targetModule>`) + roles supervisores con suscripción activa.
 */
export async function sendAndonPushAlert(params: {
    targetModule: OpsAndonModule;
    targetUserId?: string | null;
    routeId: string;
    productId: string;
    stage: string;
    title: string;
    body: string;
}): Promise<{ sent: number; skippedReason?: string }> {
    const payload = {
        title: params.title,
        body: params.body,
        url: `/ops/${params.targetModule}`,
        tag: `andon-${params.routeId}-${params.productId}-${params.stage}`,
    };

    if (params.targetUserId) {
        const directRes = await sendWebPushToUsers({
            userIds: [params.targetUserId],
            payload,
        });
        if (directRes.sent > 0) {
            return directRes;
        }
    }

    const admin = createAdminClient();
    const [{ data: allSubs }, { data: rolesSetting }] = await Promise.all([
        admin.from('push_subscriptions').select('user_id'),
        admin.from('app_settings').select('value').eq('key', 'system_roles').maybeSingle(),
    ]);

    const subUserIds = Array.from(
        new Set(((allSubs || []) as { user_id?: string }[]).map((s) => s.user_id).filter(Boolean) as string[])
    );
    if (subUserIds.length === 0) {
        return { sent: 0, skippedReason: 'no_subscriptions' };
    }

    const { data: profiles } = await admin
        .from('profiles')
        .select('id, role, custom_permissions')
        .in('id', subUserIds);

    let rolesConfig: SystemRoleConfig[] = [];
    if (rolesSetting?.value) {
        try {
            const parsed = typeof rolesSetting.value === 'string'
                ? JSON.parse(rolesSetting.value)
                : rolesSetting.value;
            if (Array.isArray(parsed)) rolesConfig = parsed as SystemRoleConfig[];
        } catch {}
    }
    const requiredPerm = `ops.${params.targetModule}`;

    const eligibleIds = ((profiles || []) as OperationalProfileForPerm[])
        .filter((p) => {
            const role = String(p.role || '').trim().toLowerCase();
            if (OPS_DISPATCHER_ROLES.has(role)) return true;
            return evaluateOperationalPermission(p, requiredPerm, rolesConfig);
        })
        .map((p) => p.id!)
        .filter(Boolean);

    return sendWebPushToUsers({
        userIds: eligibleIds,
        payload,
    });
}
