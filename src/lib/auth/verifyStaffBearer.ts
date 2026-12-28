import type { SupabaseClient } from '@supabase/supabase-js';
import { createServerSideClient } from '@/lib/supabase/server';

export interface StaffAuthResult {
    ok: boolean;
    status?: 401 | 403;
    error?: string;
    userId?: string;
    actorName?: string;
    actorEmail?: string | null;
    role?: string;
}

export interface AuthenticatedUserResult {
    ok: boolean;
    status?: 401 | 403;
    error?: string;
    userId?: string;
    role?: string;
    isStaff?: boolean;
}

export interface StaffOrCronResult {
    ok: boolean;
    status?: 401 | 403;
    error?: string;
    source?: 'cron' | 'staff';
    actorName?: string;
}

export const NON_STAFF_ROLES = new Set(['', 'b2b_client', 'b2c_client', 'client']);

function extractBearerToken(req: Request): string {
    const authHeader = req.headers.get('authorization') || '';
    return authHeader.toLowerCase().startsWith('bearer ')
        ? authHeader.slice(7).trim()
        : '';
}

async function resolveAuthUser(req: Request, supabaseAdmin: SupabaseClient) {
    const token = extractBearerToken(req);
    if (token) {
        const { data: userData, error: userErr } = await supabaseAdmin.auth.getUser(token);
        if (userErr || !userData?.user) {
            return { user: null, status: 401 as const, error: 'Sesión inválida o expirada' };
        }
        return { user: userData.user, status: null, error: null };
    }

    try {
        const serverClient = await createServerSideClient();
        const { data: userData, error: userErr } = await serverClient.auth.getUser();
        if (userErr || !userData?.user) {
            return { user: null, status: 401 as const, error: 'Token de sesión requerido' };
        }
        return { user: userData.user, status: null, error: null };
    } catch {
        return { user: null, status: 401 as const, error: 'Token de sesión requerido' };
    }
}

/**
 * Verifies Authorization: Bearer <access_token> against Supabase Auth and ensures
 * the caller is an active internal staff user (rejecting anonymous or client roles).
 */
export async function verifyStaffBearer(
    req: Request,
    supabaseAdmin: SupabaseClient
): Promise<StaffAuthResult> {
    const authHeader = req.headers.get('authorization') || '';
    const token = authHeader.toLowerCase().startsWith('bearer ')
        ? authHeader.slice(7).trim()
        : '';

    if (!token) {
        return { ok: false, status: 401, error: 'Token de sesión requerido' };
    }

    const { data: userData, error: userErr } = await supabaseAdmin.auth.getUser(token);
    const authUser = userData?.user;
    if (userErr || !authUser) {
        return { ok: false, status: 401, error: 'Sesión inválida o expirada' };
    }

    const { data: actorProfile } = await supabaseAdmin
        .from('profiles')
        .select('id, role, contact_name, company_name, email, is_active')
        .eq('id', authUser.id)
        .maybeSingle();

    const normalizedRole = String(actorProfile?.role || '').trim().toLowerCase();
    if (!actorProfile || actorProfile.is_active === false || NON_STAFF_ROLES.has(normalizedRole)) {
        return { ok: false, status: 403, error: 'Acceso denegado: requiere rol administrativo activo' };
    }

    const actorName =
        actorProfile.contact_name ||
        actorProfile.company_name ||
        authUser.email ||
        actorProfile.email ||
        'Staff FruFresco';

    return {
        ok: true,
        userId: authUser.id,
        actorName,
        actorEmail: authUser.email || actorProfile.email || null,
        role: normalizedRole,
    };
}

/**
 * Inserts an audit_logs entry safely handling the collaborators(id) FK (code 23503).
 */
export async function insertAuditLogSafe(
    supabaseAdmin: SupabaseClient,
    params: {
        action: string;
        module: string;
        collaboratorName: string;
        collaboratorId?: string | null;
        details?: Record<string, any>;
    }
): Promise<{ data: any; error: any }> {
    let validCollabId: string | null = null;
    if (params.collaboratorId) {
        const { data: collab } = await supabaseAdmin
            .from('collaborators')
            .select('id')
            .eq('id', params.collaboratorId)
            .maybeSingle();
        if (collab) {
            validCollabId = collab.id;
        }
    }

    const baseRow = {
        action: params.action,
        module: params.module,
        collaborator_name: params.collaboratorName || 'Staff FruFresco',
        details: params.details || {},
    };

    let { data, error } = await supabaseAdmin
        .from('audit_logs')
        .insert([{ ...baseRow, collaborator_id: validCollabId }])
        .select();

    if (error && error.code === '23503') {
        const retry = await supabaseAdmin
            .from('audit_logs')
            .insert([{ ...baseRow, collaborator_id: null }])
            .select();
        data = retry.data;
        error = retry.error;
    }

    return { data, error };
}

/**
 * Verifies an active internal staff request via Authorization: Bearer <token>
 * or Next.js SSR session cookies.
 */
export async function verifyStaffRequest(
    req: Request,
    supabaseAdmin: SupabaseClient
): Promise<StaffAuthResult> {
    if (extractBearerToken(req)) {
        return verifyStaffBearer(req, supabaseAdmin);
    }

    const resolved = await resolveAuthUser(req, supabaseAdmin);
    if (!resolved.user) {
        return { ok: false, status: resolved.status, error: resolved.error };
    }

    const { data: actorProfile } = await supabaseAdmin
        .from('profiles')
        .select('id, role, contact_name, company_name, email, is_active')
        .eq('id', resolved.user.id)
        .maybeSingle();

    const normalizedRole = String(actorProfile?.role || '').trim().toLowerCase();
    if (!actorProfile || actorProfile.is_active === false || NON_STAFF_ROLES.has(normalizedRole)) {
        return { ok: false, status: 403, error: 'Acceso denegado: requiere rol administrativo activo' };
    }

    const actorName =
        actorProfile.contact_name ||
        actorProfile.company_name ||
        resolved.user.email ||
        actorProfile.email ||
        'Staff FruFresco';

    return {
        ok: true,
        userId: resolved.user.id,
        actorName,
        actorEmail: resolved.user.email || actorProfile.email || null,
        role: normalizedRole,
    };
}

/**
 * Verifies any active authenticated user (staff or B2B/B2C client) via Bearer or cookie.
 */
export async function verifyAuthenticatedRequest(
    req: Request,
    supabaseAdmin: SupabaseClient
): Promise<AuthenticatedUserResult> {
    const resolved = await resolveAuthUser(req, supabaseAdmin);
    if (!resolved.user) {
        return { ok: false, status: resolved.status, error: resolved.error };
    }

    const { data: actorProfile } = await supabaseAdmin
        .from('profiles')
        .select('id, role, is_active')
        .eq('id', resolved.user.id)
        .maybeSingle();

    if (actorProfile?.is_active === false) {
        return { ok: false, status: 403, error: 'Cuenta inactiva' };
    }

    const normalizedRole = String(actorProfile?.role || '').trim().toLowerCase();
    const isStaff = Boolean(actorProfile && !NON_STAFF_ROLES.has(normalizedRole));

    return {
        ok: true,
        userId: resolved.user.id,
        role: normalizedRole,
        isStaff,
    };
}

/**
 * Verifies either an authorized Vercel Cron (`CRON_SECRET` Bearer) OR an active internal staff session.
 */
export async function verifyStaffOrCronRequest(
    req: Request,
    supabaseAdmin: SupabaseClient
): Promise<StaffOrCronResult> {
    const headerToken = extractBearerToken(req);
    const cronSecret = (process.env.CRON_SECRET || '').trim();

    if (cronSecret && headerToken && headerToken === cronSecret) {
        return { ok: true, source: 'cron' };
    }

    const staff = await verifyStaffRequest(req, supabaseAdmin);
    if (!staff.ok) {
        return {
            ok: false,
            status: staff.status ?? 401,
            error: staff.error ?? 'No autorizado',
        };
    }
    return { ok: true, source: 'staff', actorName: staff.actorName };
}
