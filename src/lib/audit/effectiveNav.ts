import { checkUserPermission, type PermissionProfileLike, type RoleConfigLike } from '@/lib/auth/permissionUtils';
import {
    BILLING_VIEW_KEYS,
    PORTFOLIO_VIEW_KEYS,
    checkBillingPermission,
} from '@/lib/billing/billingPermissions';

export interface EffectiveNavItem {
    id: string;
    label: string;
    href: string;
    group: 'admin' | 'ops';
}

/**
 * Fuente única compartida entre Navbar.tsx y la tira "Navegación Efectiva"
 * de PermissionMatrixEditor.tsx (Escenario 716 §2 y §4).
 */
export function resolveEffectiveNavItems(
    profile: PermissionProfileLike | null,
    rolesConfig: RoleConfigLike[]
): EffectiveNavItem[] {
    if (!profile) return [];
    const has = (perm: string) => checkUserPermission(profile, perm, rolesConfig);

    const items: EffectiveNavItem[] = [];

    if (has('admin.orders')) items.push({ id: 'admin.orders', label: 'Pedidos', href: '/admin/orders/loading', group: 'admin' });
    if (has('admin.commercial')) items.push({ id: 'admin.commercial', label: 'Comercial', href: '/admin/commercial', group: 'admin' });
    if (BILLING_VIEW_KEYS.some((k) => checkBillingPermission(profile, k, rolesConfig))) {
        items.push({ id: 'admin.commercial.billing', label: 'Facturación', href: '/admin/commercial/billing', group: 'admin' });
    }
    if (PORTFOLIO_VIEW_KEYS.some((k) => checkBillingPermission(profile, k, rolesConfig))) {
        items.push({ id: 'admin.commercial.portfolio', label: 'Cartera', href: '/admin/commercial/portfolio', group: 'admin' });
    }
    if (has('admin.commercial.inventory')) items.push({ id: 'admin.commercial.inventory', label: 'Inventarios', href: '/admin/commercial/inventory', group: 'admin' });
    if (has('admin.procurement')) items.push({ id: 'admin.procurement', label: 'Tesorería', href: '/admin/procurement', group: 'admin' });
    if (has('admin.transport.view')) items.push({ id: 'admin.transport', label: 'Transporte', href: '/admin/transport', group: 'admin' });
    if (has('admin.logistics.staging-spaces.view')) items.push({ id: 'admin.logistics.staging-spaces', label: 'Bahías', href: '/admin/logistics/staging-spaces', group: 'admin' });
    if (has('admin.hr.manager') || has('admin.hr.assistant') || has('admin.hr.auditor')) {
        items.push({ id: 'admin.hr', label: 'Talento Humano', href: '/admin/hr', group: 'admin' });
    }
    if (has('admin.customer-service')) items.push({ id: 'admin.customer-service', label: 'PQR', href: '/admin/customer-service', group: 'admin' });
    if (has('admin.dashboard.audit')) items.push({ id: 'admin.dashboard.audit', label: 'Gobernanza', href: '/admin/audit', group: 'admin' });

    if (has('ops.compras')) items.push({ id: 'ops.compras', label: 'Compras', href: '/ops/compras', group: 'ops' });
    if (has('ops.control-caja.view')) items.push({ id: 'ops.control-caja', label: 'Control Caja', href: '/ops/control-caja', group: 'ops' });
    if (has('ops.gastos')) items.push({ id: 'ops.gastos', label: 'Gastos', href: '/ops/gastos', group: 'ops' });
    if (has('ops.recogida')) items.push({ id: 'ops.recogida', label: 'Recogida', href: '/ops/recogida', group: 'ops' });
    if (has('ops.recepcion')) items.push({ id: 'ops.recepcion', label: 'Recepción', href: '/ops/recepcion', group: 'ops' });
    if (has('ops.picking') || has('ops.picking.terminal')) items.push({ id: 'ops.picking', label: 'Picking', href: '/ops/picking', group: 'ops' });
    if (has('ops.picking.dashboard')) items.push({ id: 'ops.picking.dashboard', label: 'Tablero Picking', href: '/ops/picking/dashboard', group: 'ops' });
    if (has('ops.procesados')) items.push({ id: 'ops.procesados', label: 'Procesados', href: '/ops/procesados', group: 'ops' });
    if (has('ops.rectificacion.view')) items.push({ id: 'ops.rectificacion', label: 'Rectificación', href: '/ops/rectificacion', group: 'ops' });
    if (has('ops.driver')) items.push({ id: 'ops.driver', label: 'Conductor', href: '/ops/driver', group: 'ops' });
    if (has('ops.devoluciones')) items.push({ id: 'ops.devoluciones', label: 'Devoluciones', href: '/ops/devoluciones', group: 'ops' });
    if (has('ops.inventory')) items.push({ id: 'ops.inventory', label: 'Inv. OPS', href: '/ops/inventory', group: 'ops' });

    return items;
}
