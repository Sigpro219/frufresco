import type { SupabaseClient } from '@supabase/supabase-js';
import { verifyStaffBearer } from '@/lib/auth/verifyStaffBearer';
import {
    GOVERNANCE_PERMISSION_KEY,
    AUDIT_VIEW_PERMISSION_KEY,
    JULISSA_GOVERNANCE_ALLOWLIST,
    parseSystemRolesSetting,
    isJulissaAllowlisted,
    canManageSystemGovernance,
    canViewAuditCenter,
    type GovernanceProfileLike,
    type SystemRoleConfig,
} from '@/lib/audit/governancePolicy';

export {
    GOVERNANCE_PERMISSION_KEY,
    AUDIT_VIEW_PERMISSION_KEY,
    JULISSA_GOVERNANCE_ALLOWLIST,
    parseSystemRolesSetting,
    isJulissaAllowlisted,
    canManageSystemGovernance,
    canViewAuditCenter,
    type GovernanceProfileLike,
    type SystemRoleConfig,
};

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
