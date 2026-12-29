/**
 * Evaluador puro RBAC compartido entre Cliente y Servidor (Escenario 645).
 * No debe importar React ni directivas 'use client'.
 */

export interface PermissionProfileLike {
    role?: string | null;
    custom_permissions?: string[] | null;
}

export interface RoleConfigLike {
    value: string;
    permissions?: string[];
}

export function checkUserPermission(
    profile: PermissionProfileLike | null,
    requiredPerm: string,
    rolesConfig?: RoleConfigLike[]
): boolean {
    if (!profile) return false;

    // Super admins always have full access (case-insensitive)
    const normalizedProfileRole = String(profile.role || '').trim().toLowerCase();
    if (normalizedProfileRole === 'admin' || normalizedProfileRole === 'sys_admin') return true;

    const userPerms = profile.custom_permissions || [];
    const isReqHr = requiredPerm === 'admin.hr' || requiredPerm.startsWith('admin.hr.');

    const isRuleExpired = (rule: string): boolean => {
        const match = rule.match(/(?:#until:|#exp:|@until:|#expires:)([\w\-:.]+)/i);
        if (match && match[1]) {
            const expDate = new Date(match[1]).getTime();
            if (!isNaN(expDate) && Date.now() > expDate) {
                return true;
            }
        }
        return false;
    };

    const cleanRuleString = (rule: string): string => {
        return rule.replace(/(?:#until:|#exp:|@until:|#expires:)[\w\-:.]+/gi, '').replace(/^[-+]/, '').trim();
    };

    const matches = (rule: string, target: string): boolean => {
        if (isRuleExpired(rule)) return false;
        const cleanRule = cleanRuleString(rule);
        const isTargetHr = target === 'admin.hr' || target.startsWith('admin.hr.');
        // Prohibido bypass '*' / 'a*' / 'admin*' / 'admin.*' / 'admin.hr*' y literal 'admin' / 'admin.hr' sobre admin.hr.*
        if (isTargetHr) {
            if (cleanRule === target) return true;
            if (cleanRule.startsWith('admin.hr.') && (target.startsWith(cleanRule + '.') || target.startsWith(cleanRule + ':'))) {
                return true;
            }
            return false;
        }
        if (cleanRule === '*') return true;
        if (cleanRule === target) return true;
        if (cleanRule.endsWith('*') && target.startsWith(cleanRule.slice(0, -1))) {
            return true;
        }
        if (target.startsWith(cleanRule + '.') || target.startsWith(cleanRule + ':')) {
            return true;
        }
        if ((cleanRule === 'admin.commercial.clients' || cleanRule.startsWith('admin.commercial.clients.')) && target.startsWith('admin.clients')) {
            if (cleanRule.endsWith('.view') && !target.endsWith('.view')) return false;
            return true;
        }
        if ((cleanRule === 'admin.clients' || cleanRule.startsWith('admin.clients.')) && target.startsWith('admin.commercial.clients')) {
            if (cleanRule.endsWith('.view') && !target.endsWith('.view')) return false;
            return true;
        }
        return false;
    };

    const matchesDeny = (rule: string, target: string): boolean => {
        if (isRuleExpired(rule)) return false;
        const cleanRule = cleanRuleString(rule);
        if (cleanRule === '*' || cleanRule === target) return true;
        if (cleanRule.endsWith('*') && target.startsWith(cleanRule.slice(0, -1))) return true;
        if ((target.startsWith(cleanRule + '.') || target.startsWith(cleanRule + ':')) && cleanRule !== 'admin.hr') {
            return true;
        }
        return false;
    };

    // 1. Check explicit denies first (prefix '-')
    const hasDeny = userPerms.some((p) => p.startsWith('-') && matchesDeny(p, requiredPerm));
    if (hasDeny) return false;

    // 2. Check custom profile-level explicit allows (prefix '+' or no prefix)
    const hasAllow = userPerms.some((p) => {
        if (!p || p.startsWith('-') || isRuleExpired(p)) return false;
        const cleanP = cleanRuleString(p);
        if (matches(p, requiredPerm)) return true;
        if (
            (cleanP.startsWith(requiredPerm + '.') || cleanP.startsWith(requiredPerm + ':')) &&
            !((requiredPerm === 'admin' || requiredPerm === 'admin.hr') && cleanP.startsWith('admin.hr.'))
        ) {
            return true;
        }
        return false;
    });
    if (hasAllow) return true;

    // 3. Fallback to role-level base permissions
    if (rolesConfig && rolesConfig.length > 0) {
        const normRole = String(profile.role || '').trim().toUpperCase();
        const userRole = rolesConfig.find((r) => String(r.value || '').trim().toUpperCase() === normRole);
        if (userRole) {
            const rolePerms = userRole.permissions || [];
            const hasRoleAllow = rolePerms.some((p) => {
                if (!p || p.startsWith('-') || isRuleExpired(p)) return false;
                if (matches(p, requiredPerm)) return true;
                const cleanP = cleanRuleString(p);
                if (
                    (cleanP.startsWith(requiredPerm + '.') || cleanP.startsWith(requiredPerm + ':')) &&
                    !((requiredPerm === 'admin' || requiredPerm === 'admin.hr') && cleanP.startsWith('admin.hr.'))
                ) {
                    return true;
                }
                return false;
            });
            if (hasRoleAllow) return true;
        }
    }
    void isReqHr;

    // 4. Default operational access for active buyer & pickup operator roles
    const normOperationalRole = String(profile.role || '').trim().toUpperCase();
    if (
        requiredPerm === 'ops.compras' &&
        ['COMPRADOR', 'COORDINADOR DE OPERACIONES', 'COMPRADOR ESPECIALISTA', 'LIDER DE LISTA'].includes(normOperationalRole)
    ) {
        return true;
    }
    if (
        requiredPerm === 'ops.gastos' &&
        ['COMPRADOR', 'COORDINADOR DE OPERACIONES', 'COMPRADOR ESPECIALISTA', 'TESORERO', 'LIDER DE CARTERA', 'OPERATIONS'].includes(normOperationalRole)
    ) {
        return true;
    }
    if (
        requiredPerm === 'ops.recogida' &&
        ['CONDUCTOR', 'AUX DE BODEGA', 'AUX DE RUTA', 'COORDINADOR DE OPERACIONES'].includes(normOperationalRole)
    ) {
        return true;
    }

    return false;
}
