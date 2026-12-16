import type { SupabaseClient } from '@supabase/supabase-js';
import { checkUserPermission } from '@/lib/authContext';
import { verifyStaffBearer } from '@/lib/auth/verifyStaffBearer';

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
    permissions?: string[];
}

export type GovernanceActorResult =
    | {
          ok: true;
          userId: string;
          actorName: string;
          actorEmail: string | null;
          role: string;
          canViewAudit: boolean;
          canManageGovernance: boolean;
          profile: GovernanceProfileLike;
          systemRoles: SystemRoleConfig[];
          status?: undefined;
          error?: undefined;
      }
    | {
          ok: false;
          status: 401 | 403;
          error: string;
      };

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

function cleanPermRule(rule: string): string {
    return String(rule || '')
        .replace(/(?:#until:|#exp:|@until:|#expires:)[\w\-:.]+/gi, '')
        .trim();
}

function isPermRuleExpired(rule: string): boolean {
    const match = String(rule || '').match(/(?:#until:|#exp:|@until:|#expires:)([\w\-:.]+)/i);
    if (!match?.[1]) return false;
    const expMs = new Date(match[1]).getTime();
    return !Number.isNaN(expMs) && Date.now() > expMs;
}

function hasExactGovernancePermission(rules: string[] | null | undefined): boolean {
    if (!Array.isArray(rules) || rules.length === 0) return false;

    const hasExplicitDeny = rules.some((rule) => {
        if (!rule || !rule.startsWith('-') || isPermRuleExpired(rule)) return false;
        const clean = cleanPermRule(rule).replace(/^[-+]/, '');
        return clean === GOVERNANCE_PERMISSION_KEY;
    });
    if (hasExplicitDeny) return false;

    return rules.some((rule) => {
        if (!rule || rule.startsWith('-') || isPermRuleExpired(rule)) return false;
        const clean = cleanPermRule(rule).replace(/^[+]/, '');
        return clean === GOVERNANCE_PERMISSION_KEY;
    });
}

export function isJulissaAllowlisted(profile: GovernanceProfileLike | null | undefined): boolean {
    if (!profile?.id || !profile?.email) return false;
    return (
        String(profile.id).trim() === JULISSA_GOVERNANCE_ALLOWLIST.id &&
        String(profile.email).trim().toLowerCase() === JULISSA_GOVERNANCE_ALLOWLIST.email
    );
}

/**
 * Exact governance authority evaluation:
 * - NO checkUserPermission() (avoids prefix inheritance and role === 'admin' bypass)
 * - Returns true ONLY for sys_admin, exact 'admin.dashboard.governance', or Julissa allowlist.
 */
export function canManageSystemGovernance(
    profile: GovernanceProfileLike | null | undefined,
    systemRoles?: SystemRoleConfig[]
): boolean {
    if (!profile) return false;

    const normalizedRole = String(profile.role || '').trim().toLowerCase();
    if (normalizedRole === 'sys_admin') {
        return true;
    }

    if (isJulissaAllowlisted(profile)) {
        return true;
    }

    const customPerms = Array.isArray(profile.custom_permissions) ? profile.custom_permissions : [];
    const hasCustomDeny = customPerms.some((rule) => {
        if (!rule || !rule.startsWith('-') || isPermRuleExpired(rule)) return false;
        return cleanPermRule(rule).replace(/^[-+]/, '') === GOVERNANCE_PERMISSION_KEY;
    });
    if (hasCustomDeny) return false;

    if (hasExactGovernancePermission(customPerms)) {
        return true;
    }

    const roles = Array.isArray(systemRoles) ? systemRoles : [];
    const roleMatch = roles.find(
        (r) => String(r?.value || '').trim().toLowerCase() === normalizedRole
    );
    if (roleMatch && hasExactGovernancePermission(roleMatch.permissions)) {
        return true;
    }

    return false;
}

/**
 * Read-only access to Centro de Control (Tabs 1 and 3).
 */
export function canViewAuditCenter(
    profile: GovernanceProfileLike | null | undefined,
    systemRoles?: SystemRoleConfig[]
): boolean {
    if (!profile) return false;
    if (canManageSystemGovernance(profile, systemRoles)) return true;
    return checkUserPermission(profile as any, AUDIT_VIEW_PERMISSION_KEY, systemRoles);
}

/**
 * Server-side actor resolver using Bearer token + profiles + app_settings.system_roles.
 */
export async function resolveGovernanceActor(
    req: Request,
    supabaseAdmin: SupabaseClient
): Promise<GovernanceActorResult> {
    const staffAuth = await verifyStaffBearer(req, supabaseAdmin);
    if (!staffAuth.ok) {
        const denied = staffAuth as { ok: false; status: 401 | 403; error: string };
        return { ok: false, status: denied.status, error: denied.error };
    }

    const [profileRes, rolesRes] = await Promise.all([
        supabaseAdmin
            .from('profiles')
            .select('id, email, role, custom_permissions, contact_name, company_name')
            .eq('id', staffAuth.userId)
            .maybeSingle(),
        supabaseAdmin
            .from('app_settings')
            .select('value')
            .eq('key', 'system_roles')
            .maybeSingle(),
    ]);

    const profile: GovernanceProfileLike = profileRes.data || {
        id: staffAuth.userId,
        email: staffAuth.actorEmail,
        role: staffAuth.role,
        custom_permissions: [],
        contact_name: staffAuth.actorName,
    };

    const systemRoles = parseSystemRolesSetting(rolesRes.data?.value);
    const canManageGovernance = canManageSystemGovernance(profile, systemRoles);
    const canViewAudit = canViewAuditCenter(profile, systemRoles);

    return {
        ok: true,
        userId: staffAuth.userId,
        actorName: staffAuth.actorName,
        actorEmail: staffAuth.actorEmail,
        role: staffAuth.role,
        canViewAudit,
        canManageGovernance,
        profile,
        systemRoles,
    };
}
