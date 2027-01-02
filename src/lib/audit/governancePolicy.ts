export const GOVERNANCE_PERMISSION_KEY = 'admin.dashboard.governance';
export const AUDIT_VIEW_PERMISSION_KEY = 'admin.dashboard.audit';

export const JULISSA_GOVERNANCE_ALLOWLIST = {
    id: '900c3fc2-1d9d-40b4-9506-d879a7a4147e',
    email: 'e.julissaa@gmail.com',
} as const;

export interface GovernanceProfileLike {
    id?: string | null;
    email?: string | null;
    role?: string | null;
    custom_permissions?: string[] | null;
    contact_name?: string | null;
    company_name?: string | null;
}

export interface SystemRoleConfig {
    value: string;
    label?: string;
    color?: string;
    permissions?: string[];
}

/**
 * Parses app_settings.system_roles safely whether stored as JSON string or parsed array.
 */
export function parseSystemRolesSetting(raw: unknown): SystemRoleConfig[] {
    if (!raw) return [];
    if (Array.isArray(raw)) return raw as SystemRoleConfig[];
    if (typeof raw === 'string') {
        try {
            const parsed = JSON.parse(raw);
            return Array.isArray(parsed) ? (parsed as SystemRoleConfig[]) : [];
        } catch {
            return [];
        }
    }
    return [];
}

export function isJulissaAllowlisted(profile: GovernanceProfileLike | null | undefined): boolean {
    if (!profile?.id || !profile?.email) return false;
    return (
        String(profile.id).trim() === JULISSA_GOVERNANCE_ALLOWLIST.id &&
        String(profile.email).trim().toLowerCase() === JULISSA_GOVERNANCE_ALLOWLIST.email
    );
}

/**
 * Exact governance authority evaluation (Escenario 650):
 * - Restricted strictly to role === 'admin' || role === 'sys_admin'.
 */
export function canManageSystemGovernance(
    profile: GovernanceProfileLike | null | undefined,
    _systemRoles?: SystemRoleConfig[]
): boolean {
    if (!profile) return false;
    const normalizedRole = String(profile.role || '').trim().toLowerCase();
    return normalizedRole === 'admin' || normalizedRole === 'sys_admin';
}

/**
 * Access to Centro de Control y Gobernanza (/admin/audit) — strict admin / sys_admin only.
 */
export function canViewAuditCenter(
    profile: GovernanceProfileLike | null | undefined,
    _systemRoles?: SystemRoleConfig[]
): boolean {
    return canManageSystemGovernance(profile);
}
