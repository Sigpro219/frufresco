/**
 * Fuente única compartida Cliente/Servidor para permisos granulares de Facturación y Cartera (Escenario 720).
 * No debe importar React ni directivas 'use client'.
 */

import {
    checkUserPermission,
    type PermissionProfileLike,
    type RoleConfigLike,
} from '@/lib/auth/permissionUtils';

export const BILLING_LEGACY_TOKENS = [
    'billing',
    'billing_invoicing_access',
    'billing_portfolio_access',
    'billing_config_access',
] as const;

export const BILLING_SUBPROCESS_KEYS = {
    operations: 'admin.commercial.billing.invoicing.operations',
    radian: 'admin.commercial.billing.invoicing.radian',
    overweight: 'admin.commercial.billing.invoicing.overweight',
    config: 'admin.commercial.billing.config',
} as const;

export const PORTFOLIO_SUBPROCESS_KEYS = {
    ledger: 'admin.commercial.billing.portfolio.ledger',
    dossiers: 'admin.commercial.billing.portfolio.dossiers',
    creditPolicy: 'admin.commercial.billing.portfolio.credit_policy',
} as const;

export const BILLING_VIEW_KEYS = [
    `${BILLING_SUBPROCESS_KEYS.operations}.view`,
    `${BILLING_SUBPROCESS_KEYS.radian}.view`,
    `${BILLING_SUBPROCESS_KEYS.overweight}.view`,
    `${BILLING_SUBPROCESS_KEYS.config}.view`,
] as const;

export const PORTFOLIO_VIEW_KEYS = [
    `${PORTFOLIO_SUBPROCESS_KEYS.ledger}.view`,
    `${PORTFOLIO_SUBPROCESS_KEYS.dossiers}.view`,
    `${PORTFOLIO_SUBPROCESS_KEYS.creditPolicy}.view`,
] as const;

export function isBillingRuleActive(
    rule: string,
    isDeny: boolean,
    nowMs: number = Date.now()
): boolean {
    const expMatch = rule.match(/(?:#until:|#exp:|@until:|#expires:)([^\s]*)/i);
    if (expMatch) {
        const rawVal = expMatch[1] || '';
        const calMatch = rawVal.match(/^(\d{4})-(\d{2})-(\d{2})(?:$|T|\s)/);
        if (calMatch) {
            const y = Number(calMatch[1]);
            const m = Number(calMatch[2]);
            const d = Number(calMatch[3]);
            const check = new Date(Date.UTC(y, m - 1, d));
            if (
                check.getUTCFullYear() !== y ||
                check.getUTCMonth() !== m - 1 ||
                check.getUTCDate() !== d
            ) {
                return isDeny; // fecha calendario imposible -> fail-closed
            }
        }
        const ts = rawVal ? Date.parse(rawVal) : Number.NaN;
        if (Number.isNaN(ts)) {
            return isDeny; // fail-closed: DENY malformado/vacío sigue denegando; ALLOW se descarta
        }
        if (nowMs > ts) return false;
    }
    return true;
}

export function resolveBillingLegacyAliases(requiredPerm: string): string[] {
    const clean = String(requiredPerm || '').trim();
    if (clean.startsWith('admin.commercial.billing.invoicing')) {
        return ['billing_invoicing_access', 'billing'];
    }
    if (clean.startsWith('admin.commercial.billing.portfolio')) {
        return ['billing_portfolio_access', 'billing'];
    }
    if (clean.startsWith('admin.commercial.billing.config')) {
        return ['billing_config_access', 'billing'];
    }
    if (clean === 'admin.commercial.agreements' || clean.startsWith('admin.commercial.agreements.')) {
        return ['agreements'];
    }
    if (clean === 'admin.commercial.cost-matrix' || clean.startsWith('admin.commercial.cost-matrix.')) {
        return ['cost_matrix'];
    }
    return [];
}

function stripRuleMeta(rule: string, isDeny: boolean): string {
    return (isDeny ? rule.slice(1) : rule)
        .replace(/(?:#until:|#exp:|@until:|#expires:).*$/i, '')
        .replace(/^\+/, '')
        .trim();
}

export function checkBillingPermission(
    profile: PermissionProfileLike | null,
    requiredPerm: string,
    rolesConfig?: RoleConfigLike[]
): boolean {
    const req = String(requiredPerm || '').trim();
    if (!profile || !req) return false;

    const normRole = String(profile.role || '').trim().toLowerCase();
    if (normRole === 'admin' || normRole === 'sys_admin') return true;

    const customPerms = Array.isArray(profile.custom_permissions) ? profile.custom_permissions : [];
    const legacyAliases = resolveBillingLegacyAliases(req);
    const viewSibling = req.endsWith('.edit') && req.length > 5 ? `${req.slice(0, -5)}.view` : null;

    // 1. Evaluar denegaciones explícitas activas ('-') en custom_permissions
    for (const raw of customPerms) {
        const trimmed = String(raw || '').trim();
        if (!trimmed.startsWith('-')) continue;
        if (!isBillingRuleActive(trimmed, true)) continue;

        const clean = stripRuleMeta(trimmed, true);
        if (
            clean === req ||
            req.startsWith(`${clean}.`) ||
            (viewSibling !== null && clean === viewSibling) ||
            legacyAliases.includes(clean) ||
            clean === 'admin.commercial.billing' ||
            clean === 'admin.commercial' ||
            clean === 'admin' ||
            clean === '*'
        ) {
            return false;
        }
    }

    // 2. Evaluar jerarquía canónica (.edit -> .view y ancestros en custom_permissions / rolesConfig)
    // Aislamiento Comercial vs Facturación/Cartera: el token literal 'admin.commercial' pertenece a Comercial
    // y no debe otorgar acceso implícito a subprocesos 'admin.commercial.billing.*'.
    const stripCommercialLiteral = (perms: string[] | null | undefined): string[] =>
        Array.isArray(perms)
            ? perms.filter((p) => stripRuleMeta(String(p || '').trim(), String(p || '').trim().startsWith('-')) !== 'admin.commercial')
            : [];

    const scopedProfile: PermissionProfileLike = req.startsWith('admin.commercial.billing.')
        ? { ...profile, custom_permissions: stripCommercialLiteral(profile.custom_permissions) }
        : profile;
    const scopedRoles: RoleConfigLike[] | undefined =
        req.startsWith('admin.commercial.billing.') && Array.isArray(rolesConfig)
            ? rolesConfig.map((r) => ({ ...r, permissions: stripCommercialLiteral(r.permissions) }))
            : rolesConfig;

    if (checkUserPermission(scopedProfile, req, scopedRoles)) {
        return true;
    }

    // 3. Puente transitorio anti-lockout para tokens legacy en custom_permissions y rolesConfig
    if (legacyAliases.length > 0) {
        const roleUpper = String(profile.role || '').trim().toUpperCase();
        const roleEntry = Array.isArray(rolesConfig)
            ? rolesConfig.find((r) => String(r.value || '').trim().toUpperCase() === roleUpper)
            : undefined;
        const rolePerms = Array.isArray(roleEntry?.permissions) ? roleEntry.permissions : [];
        const combined = [...customPerms, ...rolePerms];

        for (const raw of combined) {
            const trimmed = String(raw || '').trim();
            if (!trimmed || trimmed.startsWith('-')) continue;
            if (!isBillingRuleActive(trimmed, false)) continue;
            const clean = stripRuleMeta(trimmed, false);
            if (legacyAliases.includes(clean)) {
                return true;
            }
        }
    }

    return false;
}
