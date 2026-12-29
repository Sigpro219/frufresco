import { createClient as createSupabaseClient, SupabaseClient, User } from '@supabase/supabase-js';
import { createServerSideClient } from '@/lib/supabase/server';
import { NON_STAFF_ROLES } from '@/lib/auth/verifyStaffBearer';

export interface B2BCallerProfile {
    id?: string;
    role?: string | null;
    custom_permissions?: string[] | null;
    profile_type?: string | null;
    is_active?: boolean | null;
}

export type B2BRole = 'corporate_admin' | 'branch_buyer';
export type B2BScope = 'self' | 'parent_and_branches';

export interface B2BBranchSummary {
    id: string;
    company_name: string;
    nit: string | null;
}

export interface B2BMembershipView {
    id: string;
    profile_id: string;
    company_name: string;
    contact_name: string | null;
    nit: string | null;
    is_corporate_parent: boolean;
    parent_id: string | null;
    parent_company_name: string | null;
    b2b_role: B2BRole;
    can_order: boolean;
    scope: B2BScope;
    branches: B2BBranchSummary[];
}

export interface B2BAccessSuccess {
    ok: true;
    status?: number;
    error?: string;
    supabaseAdmin: SupabaseClient;
    user: User;
    isStaffInspector: boolean;
    canOrder: boolean;
    b2bRole?: B2BRole;
    scope: B2BScope;
    targetProfileIds: string[];
    effectiveProfileId: string;
}

export interface B2BAccessDenied {
    ok: false;
    status: 400 | 401 | 403 | 404;
    error: string;
}

export type B2BAccessResult = B2BAccessSuccess | B2BAccessDenied;

const STAFF_ROLES = new Set([
    'admin',
    'sys_admin',
    'lider de cartera',
    'coordinador administrativo',
]);

const STAFF_PERMISSIONS = [
    'admin.clients',
    'admin.commercial.clients',
    'admin.commercial.b2b_access',
    '*',
];

const sanitize = (val?: string) => (val || '').trim().replace(/^["']|["']$/g, '');

let cachedB2BAdminClient: SupabaseClient | null = null;
let cachedB2BAdminKey = '';

export function getB2BSupabaseAdmin(): SupabaseClient {
    const url = sanitize(process.env.NEXT_PUBLIC_SUPABASE_URL);
    const key = sanitize(process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY);
    if (!url || !key) {
        throw new Error('Credenciales de Supabase no configuradas en el entorno');
    }
    const cacheKey = `${url}|${key}`;
    if (cachedB2BAdminClient && cachedB2BAdminKey === cacheKey) {
        return cachedB2BAdminClient;
    }
    cachedB2BAdminClient = createSupabaseClient(url, key, {
        auth: { autoRefreshToken: false, persistSession: false },
    });
    cachedB2BAdminKey = cacheKey;
    return cachedB2BAdminClient;
}

export function isStaffB2BAuthorized(callerProfile: B2BCallerProfile | null): boolean {
    if (!callerProfile || callerProfile.is_active === false) return false;
    const roleNorm = String(callerProfile.role || '').trim().toLowerCase();
    if (NON_STAFF_ROLES.has(roleNorm)) return false;
    if (STAFF_ROLES.has(roleNorm)) return true;

    const perms = Array.isArray(callerProfile.custom_permissions) ? callerProfile.custom_permissions : [];
    const denied = new Set(perms.filter(p => p.startsWith('-')).map(p => p.slice(1).trim().toLowerCase()));
    if (denied.has('admin.commercial.b2b_access') || denied.has('admin.clients')) return false;

    return perms.some(p => {
        if (p.startsWith('-')) return false;
        const norm = p.trim().toLowerCase();
        return STAFF_PERMISSIONS.some(sp => norm === sp || norm.includes(sp));
    });
}

export async function authenticateRequestUser(request: Request, supabaseAdmin: SupabaseClient): Promise<User | null> {
    const authHeader = request.headers.get('Authorization');
    const token = authHeader && authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : null;

    if (token) {
        try {
            const adminRes = await supabaseAdmin.auth.getUser(token);
            if (adminRes.data?.user) return adminRes.data.user;
        } catch {
            return null;
        }
        return null;
    }

    try {
        const supabaseServer = await createServerSideClient();
        const { data: { user } } = await supabaseServer.auth.getUser();
        return user || null;
    } catch {
        return null;
    }
}

export async function resolveUserB2BMemberships(supabaseAdmin: SupabaseClient, userId: string): Promise<B2BMembershipView[]> {
    const { data: rows, error } = await supabaseAdmin
        .from('b2b_client_memberships')
        .select('id, user_id, profile_id, b2b_role, can_order, scope, is_active')
        .eq('user_id', userId)
        .eq('is_active', true);

    const membershipsRaw = (!error && Array.isArray(rows)) ? rows : [];

    let effectiveRows: Array<{
        id: string;
        profile_id: string;
        b2b_role: B2BRole;
        can_order: boolean;
        scope: B2BScope;
    }> = membershipsRaw.map((r: any) => ({
        id: r.id,
        profile_id: r.profile_id,
        b2b_role: r.b2b_role as B2BRole,
        can_order: Boolean(r.can_order),
        scope: r.scope as B2BScope,
    }));

    // Compatibilidad retroactiva 1:1 cuando auth.users.id === profiles.id
    if (effectiveRows.length === 0) {
        const { data: legacyProfile } = await supabaseAdmin
            .from('profiles')
            .select('id, role, is_active')
            .eq('id', userId)
            .maybeSingle();

        if (legacyProfile && legacyProfile.role === 'b2b_client' && legacyProfile.is_active !== false) {
            effectiveRows = [{
                id: `legacy-${userId}`,
                profile_id: legacyProfile.id,
                b2b_role: 'branch_buyer',
                can_order: true,
                scope: 'self',
            }];
        }
    }

    if (effectiveRows.length === 0) return [];

    const profileIds = Array.from(new Set(effectiveRows.map(r => r.profile_id)));
    const { data: profilesData } = await supabaseAdmin
        .from('profiles')
        .select('id, company_name, contact_name, nit, is_corporate_parent, parent_id, is_active')
        .in('id', profileIds);

    const profileMap = new Map<string, any>();
    const parentIdsSet = new Set<string>();
    (profilesData || []).forEach((p: any) => {
        if (p.is_active !== false) {
            profileMap.set(p.id, p);
            if (p.parent_id && p.parent_id !== p.id) {
                parentIdsSet.add(p.parent_id);
            }
        }
    });

    const parentIdsToExpand = effectiveRows
        .filter(r => r.scope === 'parent_and_branches')
        .map(r => r.profile_id);

    const [parentProfilesRes, childrenRes] = await Promise.all([
        parentIdsSet.size > 0
            ? supabaseAdmin
                  .from('profiles')
                  .select('id, company_name, contact_name')
                  .in('id', Array.from(parentIdsSet))
            : Promise.resolve({ data: [] as any[] }),
        parentIdsToExpand.length > 0
            ? supabaseAdmin
                  .from('profiles')
                  .select('id, company_name, contact_name, nit, parent_id, is_active')
                  .in('parent_id', parentIdsToExpand)
                  .neq('is_active', false)
                  .order('company_name')
            : Promise.resolve({ data: [] as any[] }),
    ]);

    const parentNameMap = new Map<string, string | null>();
    (parentProfilesRes.data || []).forEach((pp: any) => {
        parentNameMap.set(pp.id, pp.company_name || pp.contact_name || null);
    });

    const branchesByParent = new Map<string, B2BBranchSummary[]>();
    (childrenRes.data || []).forEach((c: any) => {
        if (!c.parent_id) return;
        const list = branchesByParent.get(c.parent_id) || [];
        list.push({
            id: c.id,
            company_name: c.company_name || c.contact_name || 'Sucursal',
            nit: c.nit || null,
        });
        branchesByParent.set(c.parent_id, list);
    });

    const result: B2BMembershipView[] = [];
    for (const row of effectiveRows) {
        const prof = profileMap.get(row.profile_id);
        if (!prof) continue;
        const isCorporateAdmin = row.b2b_role === 'corporate_admin';
        result.push({
            id: row.id,
            profile_id: row.profile_id,
            company_name: prof.company_name || prof.contact_name || 'Cliente B2B',
            contact_name: prof.contact_name || null,
            nit: prof.nit || null,
            is_corporate_parent: Boolean(prof.is_corporate_parent),
            parent_id: prof.parent_id || null,
            parent_company_name: (prof.parent_id && prof.parent_id !== prof.id)
                ? (parentNameMap.get(prof.parent_id) || null)
                : null,
            b2b_role: row.b2b_role,
            can_order: isCorporateAdmin ? false : Boolean(row.can_order),
            scope: isCorporateAdmin ? 'parent_and_branches' : 'self',
            branches: row.scope === 'parent_and_branches' ? (branchesByParent.get(row.profile_id) || []) : [],
        });
    }

    return result;
}

export async function verifyB2BClientAccess(
    request: Request,
    requestedClientId: string | null,
    options?: {
        branchId?: string | null;
        requireOrderPermission?: boolean;
        preAuthenticated?: { user: User; callerProfile: B2BCallerProfile | null };
    }
): Promise<B2BAccessResult> {
    if (!requestedClientId) {
        return { ok: false, status: 400, error: 'clientId es obligatorio' };
    }

    const supabaseAdmin = getB2BSupabaseAdmin();
    const user = options?.preAuthenticated?.user || (await authenticateRequestUser(request, supabaseAdmin));
    if (!user) {
        return { ok: false, status: 401, error: 'Sesión no autenticada o expirada' };
    }

    let callerProfile: B2BCallerProfile | null;
    if (options?.preAuthenticated && options.preAuthenticated.callerProfile !== undefined) {
        callerProfile = options.preAuthenticated.callerProfile;
    } else {
        const { data } = await supabaseAdmin
            .from('profiles')
            .select('id, role, custom_permissions, profile_type, is_active')
            .eq('id', user.id)
            .maybeSingle();
        callerProfile = (data as B2BCallerProfile | null) ?? null;
    }

    if (callerProfile?.is_active === false) {
        return { ok: false, status: 403, error: 'Cuenta desactivada' };
    }

    // 1. Staff Comercial / Admin / Cartera -> Modo Inspector (Solo Lectura estricta)
    if (isStaffB2BAuthorized(callerProfile)) {
        if (options?.requireOrderPermission) {
            return {
                ok: false,
                status: 403,
                error: 'Modo Inspector Comercial: solo lectura, no autorizado para radicar pedidos',
            };
        }

        const { data: targetProfile } = await supabaseAdmin
            .from('profiles')
            .select('id, is_corporate_parent, parent_id')
            .eq('id', requestedClientId)
            .maybeSingle();

        if (!targetProfile) {
            return { ok: false, status: 404, error: 'Cliente B2B no encontrado' };
        }

        const requestedBranchId = options?.branchId || null;
        let targetProfileIds = [requestedClientId];
        let scope: B2BScope = targetProfile.is_corporate_parent ? 'parent_and_branches' : 'self';

        if (targetProfile.is_corporate_parent) {
            const { data: children } = await supabaseAdmin
                .from('profiles')
                .select('id')
                .eq('parent_id', requestedClientId)
                .neq('is_active', false);

            const childIds = (children || []).map((c: any) => c.id);
            if (requestedBranchId && (requestedBranchId === requestedClientId || childIds.includes(requestedBranchId))) {
                targetProfileIds = [requestedBranchId];
            } else {
                targetProfileIds = [requestedClientId, ...childIds];
            }
        }

        return {
            ok: true,
            supabaseAdmin,
            user,
            isStaffInspector: true,
            canOrder: false,
            scope,
            targetProfileIds,
            effectiveProfileId: requestedBranchId && targetProfileIds.includes(requestedBranchId)
                ? requestedBranchId
                : requestedClientId,
        };
    }

    // 2. Usuario Cliente B2B -> Validar membresía real o legacy 1:1
    const memberships = await resolveUserB2BMemberships(supabaseAdmin, user.id);
    if (memberships.length === 0) {
        return { ok: false, status: 403, error: 'No tienes membresías B2B activas' };
    }

    // Buscar coincidencia directa por profile_id o por sucursal hija bajo corporate_admin
    const matched = memberships.find(m =>
        m.profile_id === requestedClientId ||
        (m.scope === 'parent_and_branches' && m.branches.some(b => b.id === requestedClientId))
    );

    if (!matched) {
        return { ok: false, status: 403, error: 'No tienes acceso autorizado a este cliente B2B' };
    }

    if (options?.requireOrderPermission && !matched.can_order) {
        return {
            ok: false,
            status: 403,
            error: 'Tu rol Superadmin Corporativo es de solo lectura y no puede radicar pedidos',
        };
    }

    const requestedBranchId = options?.branchId || null;
    let targetProfileIds: string[];
    let effectiveProfileId: string;

    if (matched.scope === 'parent_and_branches') {
        const allAllowedIds = [matched.profile_id, ...matched.branches.map(b => b.id)];
        if (requestedClientId !== matched.profile_id && allAllowedIds.includes(requestedClientId)) {
            targetProfileIds = [requestedClientId];
            effectiveProfileId = requestedClientId;
        } else if (requestedBranchId && allAllowedIds.includes(requestedBranchId)) {
            targetProfileIds = [requestedBranchId];
            effectiveProfileId = requestedBranchId;
        } else {
            targetProfileIds = allAllowedIds;
            effectiveProfileId = matched.profile_id;
        }
    } else {
        // branch_buyer (scope === 'self'): ESTRICTAMENTE su propio profile_id, JAMÁS parent_id
        targetProfileIds = [matched.profile_id];
        effectiveProfileId = matched.profile_id;
    }

    return {
        ok: true,
        supabaseAdmin,
        user,
        isStaffInspector: false,
        canOrder: matched.can_order,
        b2bRole: matched.b2b_role,
        scope: matched.scope,
        targetProfileIds,
        effectiveProfileId,
    };
}
