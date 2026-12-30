import { NextResponse } from 'next/server';
import { z } from 'zod';
import { verifyHrPermission, verifyStaffRequest, insertAuditLogSafe } from '@/lib/auth/verifyStaffBearer';
import { checkUserPermission, type RoleConfigLike } from '@/lib/auth/permissionUtils';
import { createAdminClient } from '@/lib/supabase';
import { captureApiFailure } from '@/lib/telemetry/serverBlackBox';

export const dynamic = 'force-dynamic';

const GrantOperationalRoleSchema = z.object({
    collaboratorId: z.string().uuid(),
    roleKey: z.string().trim().min(3).max(120),
    source: z.enum(['hr', 'ops_backup']),
    expiresAt: z.string().datetime().optional().nullable(),
    reason: z.string().trim().max(300).optional().nullable(),
});

async function verifyRoleDelegateAccess(req: Request, supabaseAdmin: ReturnType<typeof createAdminClient>) {
    const staff = await verifyStaffRequest(req, supabaseAdmin);
    if (!staff.ok) return { ok: false as const, status: staff.status || 401, error: staff.error };

    const { data: settingData } = await supabaseAdmin
        .from('app_settings')
        .select('value')
        .eq('key', 'system_roles')
        .maybeSingle();

    let rolesConfig: RoleConfigLike[] = [];
    if (settingData?.value) {
        try {
            const parsed = typeof settingData.value === 'string' ? JSON.parse(settingData.value) : settingData.value;
            if (Array.isArray(parsed)) rolesConfig = parsed as RoleConfigLike[];
        } catch {}
    }

    const permProfile = { role: staff.role || null, custom_permissions: staff.customPermissions || [] };
    const isAdmin = staff.role === 'admin' || staff.role === 'sys_admin';
    const allowed =
        isAdmin ||
        checkUserPermission(permProfile, 'admin.hr.manager', rolesConfig) ||
        checkUserPermission(permProfile, 'ops.roles.delegate', rolesConfig);

    if (!allowed) {
        return { ok: false as const, status: 403 as const, error: 'Requiere admin.hr.manager o ops.roles.delegate' };
    }
    return { ok: true as const, staff };
}

const ALLOWED_OPS_ROLE_KEY_REGEX = /^ops\.[a-z0-9_.\-:, ÁÉÍÓÚÑáéíóúñ]+$/i;

function isAllowedOperationalRoleKey(roleKey: string): boolean {
    if (!roleKey || /[*#@\r\n]/.test(roleKey)) return false;
    if (roleKey === 'admin.hr.overtime.approve') return true;
    return ALLOWED_OPS_ROLE_KEY_REGEX.test(roleKey);
}

async function isActorHrManager(
    staff: { role?: string | null; customPermissions?: string[] },
    supabaseAdmin: ReturnType<typeof createAdminClient>
): Promise<boolean> {
    if (staff.role === 'admin' || staff.role === 'sys_admin') return true;
    const { data: sysRolesRow } = await supabaseAdmin
        .from('app_settings')
        .select('value')
        .eq('key', 'system_roles')
        .maybeSingle();
    let rolesConfig: RoleConfigLike[] = [];
    if (sysRolesRow?.value) {
        try {
            const p = typeof sysRolesRow.value === 'string' ? JSON.parse(sysRolesRow.value) : sysRolesRow.value;
            if (Array.isArray(p)) rolesConfig = p as RoleConfigLike[];
        } catch {}
    }
    return checkUserPermission(
        { role: staff.role || null, custom_permissions: staff.customPermissions || [] },
        'admin.hr.manager',
        rolesConfig
    );
}

export async function GET(req: Request) {
    try {
        const supabaseAdmin = createAdminClient();
        const hrAuth = await verifyHrPermission(req, supabaseAdmin, 'read');
        if (!hrAuth.ok) {
            const gate = await verifyRoleDelegateAccess(req, supabaseAdmin);
            if (!gate.ok) {
                return NextResponse.json({ success: false, error: gate.error }, { status: gate.status });
            }
        }

        const { searchParams } = new URL(req.url);
        const collaboratorId = String(searchParams.get('collaboratorId') || '').trim();
        let query = supabaseAdmin
            .from('collaborator_operational_roles')
            .select('*')
            .is('revoked_at', null)
            .order('granted_at', { ascending: false });

        if (collaboratorId) {
            query = query.eq('collaborator_id', collaboratorId);
        }

        const { data, error } = await query;
        if (error) return NextResponse.json({ success: false, error: error.message }, { status: 500 });
        return NextResponse.json({ success: true, roles: data || [] });
    } catch (err) {
        return captureApiFailure(err, '/api/hr/operational-roles', { module: 'hr/operational-roles' });
    }
}

export async function POST(req: Request) {
    try {
        const supabaseAdmin = createAdminClient();
        const gate = await verifyRoleDelegateAccess(req, supabaseAdmin);
        if (!gate.ok) {
            return NextResponse.json({ success: false, error: gate.error }, { status: gate.status });
        }

        const body = await req.json();
        const parsed = GrantOperationalRoleSchema.safeParse(body);
        if (!parsed.success) {
            return NextResponse.json({ success: false, error: parsed.error.issues[0]?.message || 'Datos inválidos' }, { status: 400 });
        }

        const { collaboratorId, roleKey, source, expiresAt, reason } = parsed.data;

        if (!isAllowedOperationalRoleKey(roleKey)) {
            return NextResponse.json(
                {
                    success: false,
                    error: 'roleKey no permitido. Solo se pueden delegar claves operacionales (ops.*) o admin.hr.overtime.approve.',
                },
                { status: 403 }
            );
        }

        // Validar aislamiento: admin.hr.overtime.approve solo delegable por admin/sys_admin/manager a quien tenga admin.hr.assistant
        const { data: profile, error: pErr } = await supabaseAdmin
            .from('profiles')
            .select('id, custom_permissions, role, is_active')
            .eq('collaborator_id', collaboratorId)
            .maybeSingle();

        if (pErr || !profile) {
            return NextResponse.json(
                { success: false, error: 'El colaborador no tiene un perfil de sistema vinculado para recibir roles.' },
                { status: 422 }
            );
        }

        if (profile.id === gate.staff.userId) {
            return NextResponse.json(
                { success: false, error: 'No puedes auto-delegarte roles operacionales.' },
                { status: 403 }
            );
        }

        if (roleKey === 'admin.hr.overtime.approve') {
            const { data: sysRolesRow } = await supabaseAdmin
                .from('app_settings')
                .select('value')
                .eq('key', 'system_roles')
                .maybeSingle();
            let rolesConfig: RoleConfigLike[] = [];
            if (sysRolesRow?.value) {
                try {
                    const p = typeof sysRolesRow.value === 'string' ? JSON.parse(sysRolesRow.value) : sysRolesRow.value;
                    if (Array.isArray(p)) rolesConfig = p as RoleConfigLike[];
                } catch {}
            }

            const isActorManager =
                gate.staff.role === 'admin' ||
                gate.staff.role === 'sys_admin' ||
                checkUserPermission(
                    { role: gate.staff.role || null, custom_permissions: gate.staff.customPermissions || [] },
                    'admin.hr.manager',
                    rolesConfig
                );
            if (!isActorManager) {
                return NextResponse.json(
                    { success: false, error: 'Solo admin.hr.manager o admin/sys_admin pueden delegar admin.hr.overtime.approve.' },
                    { status: 403 }
                );
            }

            const targetHasAssistant = checkUserPermission(
                { role: profile.role, custom_permissions: Array.isArray(profile.custom_permissions) ? profile.custom_permissions : [] },
                'admin.hr.assistant',
                rolesConfig
            );
            if (!targetHasAssistant) {
                return NextResponse.json(
                    { success: false, error: 'admin.hr.overtime.approve solo es delegable a perfiles con admin.hr.assistant.' },
                    { status: 422 }
                );
            }
            if (!expiresAt) {
                return NextResponse.json(
                    { success: false, error: 'admin.hr.overtime.approve exige fecha de expiración temporal (#until).' },
                    { status: 400 }
                );
            }
        }

        const { data: created, error: insErr } = await supabaseAdmin
            .from('collaborator_operational_roles')
            .insert({
                collaborator_id: collaboratorId,
                profile_id: profile.id,
                role_key: roleKey,
                source,
                granted_by: gate.staff.userId,
                expires_at: expiresAt || null,
                reason: reason || null,
            })
            .select()
            .single();

        if (insErr) {
            return NextResponse.json({ success: false, error: insErr.message }, { status: 500 });
        }

        // Sincronizar profiles.custom_permissions con formato temporal nativo +perm#until:<ISO> (delimitado exacto)
        const currentPerms: string[] = Array.isArray(profile.custom_permissions) ? profile.custom_permissions : [];
        const isExactToken = (perm: string, key: string) =>
            perm === `+${key}` || perm.startsWith(`+${key}#`) || perm.startsWith(`+${key}@`);
        const filtered = currentPerms.filter((p) => !isExactToken(String(p), roleKey));
        const nextToken = expiresAt ? `+${roleKey}#until:${expiresAt}` : `+${roleKey}`;
        const nextPerms = [...filtered, nextToken];

        await supabaseAdmin
            .from('profiles')
            .update({ custom_permissions: nextPerms })
            .eq('id', profile.id);

        await insertAuditLogSafe(supabaseAdmin, {
            action: 'HR_OPERATIONAL_ROLE_GRANTED',
            module: 'HR',
            collaboratorId: gate.staff.collaboratorId || null,
            collaboratorName: gate.staff.actorName || 'Staff FruFresco',
            details: {
                target_collaborator_id: collaboratorId,
                target_profile_id: profile.id,
                role_key: roleKey,
                source,
                expires_at: expiresAt || null,
                reason: reason || null,
            },
        });

        return NextResponse.json({ success: true, role: created }, { status: 201 });
    } catch (err) {
        return captureApiFailure(err, '/api/hr/operational-roles', { module: 'hr/operational-roles' });
    }
}

export async function DELETE(req: Request) {
    try {
        const supabaseAdmin = createAdminClient();
        const gate = await verifyRoleDelegateAccess(req, supabaseAdmin);
        if (!gate.ok) {
            return NextResponse.json({ success: false, error: gate.error }, { status: gate.status });
        }

        const { searchParams } = new URL(req.url);
        const id = String(searchParams.get('id') || '').trim();
        if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) {
            return NextResponse.json({ success: false, error: 'id inválido' }, { status: 400 });
        }

        const { data: roleRow, error: fErr } = await supabaseAdmin
            .from('collaborator_operational_roles')
            .select('*')
            .eq('id', id)
            .maybeSingle();

        if (fErr || !roleRow) {
            return NextResponse.json({ success: false, error: 'Rol operacional no encontrado' }, { status: 404 });
        }

        if (roleRow.profile_id === gate.staff.userId) {
            return NextResponse.json(
                { success: false, error: 'No puedes auto-revocarte roles operacionales.' },
                { status: 403 }
            );
        }

        if (roleRow.role_key === 'admin.hr.overtime.approve') {
            const isMgr = await isActorHrManager(gate.staff, supabaseAdmin);
            if (!isMgr) {
                return NextResponse.json(
                    { success: false, error: 'Solo admin.hr.manager o admin/sys_admin pueden revocar admin.hr.overtime.approve.' },
                    { status: 403 }
                );
            }
        }

        await supabaseAdmin
            .from('collaborator_operational_roles')
            .update({ revoked_at: new Date().toISOString() })
            .eq('id', id);

        const { data: profile } = await supabaseAdmin
            .from('profiles')
            .select('id, custom_permissions')
            .eq('id', roleRow.profile_id)
            .maybeSingle();

        if (profile) {
            const isExactToken = (perm: string, key: string) =>
                perm === `+${key}` || perm.startsWith(`+${key}#`) || perm.startsWith(`+${key}@`);
            const nextPerms = (Array.isArray(profile.custom_permissions) ? profile.custom_permissions : []).filter(
                (p) => !isExactToken(String(p), roleRow.role_key)
            );
            await supabaseAdmin
                .from('profiles')
                .update({ custom_permissions: nextPerms })
                .eq('id', profile.id);
        }

        await insertAuditLogSafe(supabaseAdmin, {
            action: 'HR_OPERATIONAL_ROLE_REVOKED',
            module: 'HR',
            collaboratorId: gate.staff.collaboratorId || null,
            collaboratorName: gate.staff.actorName || 'Staff FruFresco',
            details: {
                target_collaborator_id: roleRow.collaborator_id,
                role_key: roleRow.role_key,
            },
        });

        return NextResponse.json({ success: true });
    } catch (err) {
        return captureApiFailure(err, '/api/hr/operational-roles', { module: 'hr/operational-roles' });
    }
}
