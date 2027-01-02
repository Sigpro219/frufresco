import type { RoleConfigLike } from '@/lib/auth/permissionUtils';

export interface CanonicalSystemRole extends RoleConfigLike {
    value: string;
    label: string;
    color: string;
    permissions: string[];
}

/**
 * 9 plantillas operativas canónicas de menor privilegio (Escenario 716).
 */
export const CANONICAL_OPERATIONAL_ROLES: CanonicalSystemRole[] = [
    {
        value: 'COMPRADOR',
        label: 'Comprador de Plaza',
        color: '#0F766E',
        permissions: ['ops.compras', 'ops.gastos'],
    },
    {
        value: 'CONDUCTOR',
        label: 'Conductor de Ruta',
        color: '#1D4ED8',
        permissions: ['ops.driver', 'ops.recogida'],
    },
    {
        value: 'AUX DE RUTA',
        label: 'Auxiliar de Ruta',
        color: '#2563EB',
        permissions: ['ops.driver', 'ops.recogida'],
    },
    {
        value: 'AUX DE BODEGA',
        label: 'Auxiliar de Bodega',
        color: '#047857',
        permissions: ['ops.picking.terminal', 'ops.recepcion', 'ops.procesados'],
    },
    {
        value: 'LIDER DE LISTA',
        label: 'Líder de Lista',
        color: '#0D9488',
        permissions: ['ops.picking', 'ops.picking.dashboard', 'ops.recepcion', 'ops.compras'],
    },
    {
        value: 'LIDER DE INVENTARIO',
        label: 'Líder de Inventario',
        color: '#0369A1',
        permissions: [
            'admin.commercial.inventory',
            'ops.inventory',
            'ops.recepcion',
            'ops.recepcion.supervisor',
            'ops.picking.dashboard',
        ],
    },
    {
        value: 'COORDINADOR DE OPERACIONES',
        label: 'Coordinador de Operaciones',
        color: '#B45309',
        permissions: [
            'admin.transport.approve',
            'admin.logistics.staging-spaces.edit',
            'ops.rectificacion.approve',
            'ops.control-caja.approve',
            'ops.picking.dashboard',
            'ops.compras',
            'ops.recogida',
            'ops.recepcion.supervisor',
            'ops.roles.delegate',
        ],
    },
    {
        value: 'GESTION DE PEDIDOS',
        label: 'Gestión de Pedidos',
        color: '#4338CA',
        permissions: [
            'admin.orders',
            'admin.orders.history',
            'admin.orders.create',
            'admin.orders.loading',
            'admin.orders.contingency',
            'admin.clients.view',
        ],
    },
    {
        value: 'ANALISTA DE CALIDAD',
        label: 'Analista de Calidad y PQR',
        color: '#7C3AED',
        permissions: [
            'admin.customer-service',
            'admin.customer-service.novedades',
            'admin.customer-service.rca',
            'admin.customer-service.rnc',
            'ops.devoluciones',
            'ops.recepcion',
        ],
    },
];

export const FORBIDDEN_RBAC_EXACT_TOKENS = new Set([
    '*',
    '+*',
    'admin',
    'admin.dashboard',
    'sys_admin',
    'superadmin',
    'super_admin',
    'admin.dashboard.audit',
    'admin.dashboard.governance',
    'admin.hr',
    'admin.hr.manager',
]);

export const EXPIRY_DECORATOR_REGEX = /(?:#until:|#exp:|@until:|#expires:)([0-9T:\-\.Z\+]+)/i;
export const EXPIRY_DECORATOR_STRIP_REGEX = /(?:#until:|#exp:|@until:|#expires:)[^\s]+/gi;

export function stripRbacTokenDecorators(raw: string): string {
    return String(raw || '')
        .replace(EXPIRY_DECORATOR_STRIP_REGEX, '')
        .replace(/^[-+]/, '')
        .trim();
}

/**
 * Denylist exhaustiva anti-escalamiento y anti-wildcard (Escenario 716 §3 + Enmienda §7).
 * En solicitudes delegadas (Maker->Checker), bloquea también admin.hr y admin.hr.*.
 * En administración directa por admin/sys_admin (/api/provider/users), allowHrSubScopes: true
 * permite gestionar admin.hr.{manager,assistant,auditor,overtime.approve}.
 */
export function validateRbacTokensSafe(
    tokens: string[],
    options?: { allowHrSubScopes?: boolean }
): { ok: boolean; forbiddenToken?: string } {
    const allowHrSubScopes = options?.allowHrSubScopes === true;
    for (const raw of tokens) {
        const trimmed = String(raw || '').trim();
        if (!trimmed) continue;
        // Permitir negaciones explícitas ('-...') excepto wildcards negativos raros
        const isDeny = trimmed.startsWith('-');
        const clean = stripRbacTokenDecorators(trimmed).toLowerCase();
        if (!clean) continue;

        if (clean.includes('*')) {
            return { ok: false, forbiddenToken: trimmed };
        }
        if (!isDeny) {
            if (
                clean === 'admin' ||
                clean === 'sys_admin' ||
                clean === 'superadmin' ||
                clean === 'super_admin' ||
                clean === 'admin.dashboard' ||
                clean === 'admin.dashboard.audit' ||
                clean.startsWith('admin.dashboard.audit.') ||
                clean.startsWith('admin.dashboard.audit:') ||
                clean === 'admin.dashboard.governance' ||
                clean.startsWith('admin.dashboard.governance.') ||
                clean.startsWith('admin.dashboard.governance:')
            ) {
                return { ok: false, forbiddenToken: trimmed };
            }
            if (!allowHrSubScopes) {
                if (clean === 'admin.hr' || clean.startsWith('admin.hr.') || clean.startsWith('admin.hr:')) {
                    return { ok: false, forbiddenToken: trimmed };
                }
            }
        }
    }
    return { ok: true };
}

export const ROLE_ALIASES: Record<string, string> = {
    'COMPRADOR': 'COMPRADOR',
    'COMPRADOR ESPECIALISTA': 'COMPRADOR',
    'COMPRADOR DE PLAZA': 'COMPRADOR',
    'CONDUCTOR': 'CONDUCTOR',
    'CONDUCTOR LOGISTICO': 'CONDUCTOR',
    'AUX DE RUTA': 'AUX DE RUTA',
    'AUX. DE RUTA': 'AUX DE RUTA',
    'AUX. RUTA': 'AUX DE RUTA',
    'AUX RUTA': 'AUX DE RUTA',
    'AUXILIAR DE RUTA': 'AUX DE RUTA',
    'AUX DE BODEGA': 'AUX DE BODEGA',
    'AUX. DE BODEGA': 'AUX DE BODEGA',
    'AUX. BODEGA': 'AUX DE BODEGA',
    'AUX BODEGA': 'AUX DE BODEGA',
    'AUXILIAR DE BODEGA': 'AUX DE BODEGA',
    'OPERARIO': 'AUX DE BODEGA',
    'LIDER DE LISTA': 'LIDER DE LISTA',
    'LIDER DE INVENTARIO': 'LIDER DE INVENTARIO',
    'COORDINADOR DE OPERACIONES': 'COORDINADOR DE OPERACIONES',
    'COORDINADOR OPERATIVO': 'COORDINADOR DE OPERACIONES',
    'GESTION DE PEDIDOS': 'GESTION DE PEDIDOS',
    'ANALISTA DE CALIDAD': 'ANALISTA DE CALIDAD',
};

/**
 * Mapeo determinista de cargos libres de `collaborators.role` a plantillas canónicas.
 */
export function mapCollaboratorRoleToCanonical(
    rawRole: string | null | undefined,
    existingRoleValues: string[] = []
): string {
    const norm = String(rawRole || '').trim().toUpperCase();
    if (!norm) return 'AUX DE BODEGA';
    if (ROLE_ALIASES[norm]) return ROLE_ALIASES[norm];
    const matchedExisting = existingRoleValues.find((v) => String(v || '').trim().toUpperCase() === norm);
    if (matchedExisting) return matchedExisting;
    return 'AUX DE BODEGA';
}
