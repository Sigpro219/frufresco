import { NextResponse } from 'next/server';
import { z } from 'zod';
import { verifyHrPermission, insertAuditLogSafe } from '@/lib/auth/verifyStaffBearer';
import { createAdminClient } from '@/lib/supabase';
import { parseSystemRolesSetting } from '@/lib/audit/governancePolicy';
import {
    buildAccessOnboardingMessage,
    canActorAssignRole,
    canActorManageTargetProfile,
    escapeIlikePattern,
    generateTemporaryPassword,
    isPrivilegedRole,
    resolveCanonicalRole,
    resolveRequestOrigin,
} from '@/lib/hr/hrAccessPolicy';
import { captureApiFailure } from '@/lib/telemetry/serverBlackBox';

export const dynamic = 'force-dynamic';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const CreateAccessSchema = z
    .object({
        email: z.string().trim().email().max(160),
        role: z.string().trim().min(2).max(80),
        password: z.string().min(8).max(72).optional(),
    })
    .strict();

const PatchAccessSchema = z.discriminatedUnion('action', [
    z
        .object({
            action: z.literal('update_role'),
            role: z.string().trim().min(2).max(80),
        })
        .strict(),
    z
        .object({
            action: z.literal('reset_password'),
            password: z.string().min(8).max(72).optional(),
        })
        .strict(),
    z
        .object({
            action: z.literal('set_active'),
            is_active: z.boolean(),
        })
        .strict(),
]);

async function loadSystemRoles(supabaseAdmin: ReturnType<typeof createAdminClient>) {
    const { data } = await supabaseAdmin
        .from('app_settings')
        .select('value')
        .eq('key', 'system_roles')
        .maybeSingle();
    return parseSystemRolesSetting(data?.value);
}

function isBlockedEmploymentStatus(status: string | null | undefined): boolean {
    return status === 'retirado' || status === 'retiro_en_proceso';
}

export async function POST(
    req: Request,
    context: { params: Promise<{ id: string }> }
) {
    try {
        const supabaseAdmin = createAdminClient();
        const auth = await verifyHrPermission(req, supabaseAdmin, 'manage_payroll');
        if (!auth.ok) {
            return NextResponse.json(
                { success: false, error: auth.error || 'No autorizado' },
                { status: auth.status || 401 }
            );
        }

        const { id } = await context.params;
        if (!UUID_REGEX.test(id)) {
            return NextResponse.json({ success: false, error: 'ID inválido' }, { status: 400 });
        }

        const body = await req.json().catch(() => null);
        const parsed = CreateAccessSchema.safeParse(body);
        if (!parsed.success) {
            return NextResponse.json(
                { success: false, error: 'Datos inválidos', details: parsed.error.flatten() },
                { status: 400 }
            );
        }

        const [collabRes, systemRoles, existingCollabProfileRes] = await Promise.all([
            supabaseAdmin
                .from('collaborators')
                .select('id, contact_name, phone, email, employment_status')
                .eq('id', id)
                .maybeSingle(),
            loadSystemRoles(supabaseAdmin),
            supabaseAdmin
                .from('profiles')
                .select('id')
                .eq('collaborator_id', id)
                .maybeSingle(),
        ]);

        if (collabRes.error) {
            return NextResponse.json({ success: false, error: collabRes.error.message }, { status: 500 });
        }
        if (!collabRes.data) {
            return NextResponse.json({ success: false, error: 'Colaborador no encontrado' }, { status: 404 });
        }

        if (isBlockedEmploymentStatus(collabRes.data.employment_status)) {
            return NextResponse.json(
                {
                    success: false,
                    error: 'No se puede crear acceso al sistema para un colaborador en estado retirado o retiro en proceso.',
                },
                { status: 422 }
            );
        }

        const resolvedRole = resolveCanonicalRole(parsed.data.role, systemRoles);
        const assignCheck = canActorAssignRole(auth.hrRole, resolvedRole, systemRoles);
        if ('error' in assignCheck) {
            return NextResponse.json({ success: false, error: assignCheck.error }, { status: assignCheck.status });
        }

        if (existingCollabProfileRes.data) {
            return NextResponse.json(
                { success: false, error: 'Este colaborador ya tiene un usuario del sistema vinculado.' },
                { status: 409 }
            );
        }

        const normalizedEmail = parsed.data.email.trim().toLowerCase();
        const escapedEmail = escapeIlikePattern(normalizedEmail);
        const { data: emailMatches, error: emailCheckErr } = await supabaseAdmin
            .from('profiles')
            .select('id, email')
            .ilike('email', escapedEmail);

        if (emailCheckErr) {
            return NextResponse.json({ success: false, error: emailCheckErr.message }, { status: 500 });
        }

        const hasExactEmailCollision = (emailMatches || []).some(
            (row: any) => String(row?.email || '').trim().toLowerCase() === normalizedEmail
        );
        if (hasExactEmailCollision) {
            return NextResponse.json(
                { success: false, error: `Ya existe una cuenta registrada con el correo ${normalizedEmail}.` },
                { status: 409 }
            );
        }

        const finalPassword = parsed.data.password || generateTemporaryPassword();
        const { data: authData, error: createAuthErr } = await supabaseAdmin.auth.admin.createUser({
            email: normalizedEmail,
            password: finalPassword,
            email_confirm: true,
            user_metadata: { collaborator_id: id },
        });

        if (createAuthErr || !authData?.user) {
            const msg = String(createAuthErr?.message || '');
            const isDuplicateAuth =
                msg.toLowerCase().includes('already') ||
                msg.toLowerCase().includes('registered') ||
                msg.toLowerCase().includes('duplicate') ||
                (createAuthErr as any)?.status === 422;
            return NextResponse.json(
                {
                    success: false,
                    error: isDuplicateAuth
                        ? `Ya existe una cuenta de autenticación registrada con el correo ${normalizedEmail}.`
                        : msg || 'Error creando usuario en autenticación',
                },
                { status: isDuplicateAuth ? 409 : 500 }
            );
        }

        const createdUserId = authData.user.id;
        const { error: insertProfileErr } = await supabaseAdmin.from('profiles').insert({
            id: createdUserId,
            collaborator_id: id,
            email: normalizedEmail,
            contact_name: collabRes.data.contact_name,
            phone: collabRes.data.phone,
            role: resolvedRole,
            is_active: true,
            needs_password_change: true,
        });

        if (insertProfileErr) {
            await supabaseAdmin.auth.admin.deleteUser(createdUserId).catch(() => {});
            const isDuplicateProfile = insertProfileErr.code === '23505';
            return NextResponse.json(
                { success: false, error: insertProfileErr.message },
                { status: isDuplicateProfile ? 409 : 500 }
            );
        }

        await supabaseAdmin
            .from('collaborators')
            .update({ login_requested: true, email: normalizedEmail })
            .eq('id', id);

        await insertAuditLogSafe(supabaseAdmin, {
            action: 'HR_USER_ACCESS_CREATED',
            module: 'HR_ACCESS',
            collaboratorName: auth.actorName || 'HR Staff',
            collaboratorId: auth.collaboratorId,
            details: {
                target_collaborator_id: id,
                target_profile_id: createdUserId,
                target_email: normalizedEmail,
                assigned_role: resolvedRole,
                needs_password_change: true,
            },
        });

        const origin = resolveRequestOrigin(req);
        const onboardingMessage = buildAccessOnboardingMessage({
            contactName: collabRes.data.contact_name || 'Colaborador',
            email: normalizedEmail,
            temporaryPassword: finalPassword,
            origin,
        });

        return NextResponse.json(
            {
                success: true,
                profile: {
                    id: createdUserId,
                    email: normalizedEmail,
                    role: resolvedRole,
                    is_active: true,
                },
                temporaryPassword: finalPassword,
                onboardingMessage,
            },
            { status: 201 }
        );
    } catch (err) {
        return captureApiFailure(err, '/api/hr/collaborators/[id]/access POST', {
            module: 'hr/collaborators/[id]/access',
        });
    }
}

export async function PATCH(
    req: Request,
    context: { params: Promise<{ id: string }> }
) {
    try {
        const supabaseAdmin = createAdminClient();
        const auth = await verifyHrPermission(req, supabaseAdmin, 'manage_payroll');
        if (!auth.ok) {
            return NextResponse.json(
                { success: false, error: auth.error || 'No autorizado' },
                { status: auth.status || 401 }
            );
        }

        const { id } = await context.params;
        if (!UUID_REGEX.test(id)) {
            return NextResponse.json({ success: false, error: 'ID inválido' }, { status: 400 });
        }

        const body = await req.json().catch(() => null);
        const parsed = PatchAccessSchema.safeParse(body);
        if (!parsed.success) {
            return NextResponse.json(
                { success: false, error: 'Payload inválido', details: parsed.error.flatten() },
                { status: 400 }
            );
        }

        const [collabRes, profileRes, systemRoles, activeProfilesRes] = await Promise.all([
            supabaseAdmin
                .from('collaborators')
                .select('id, contact_name, employment_status')
                .eq('id', id)
                .maybeSingle(),
            supabaseAdmin
                .from('profiles')
                .select('id, email, role, is_active')
                .eq('collaborator_id', id)
                .maybeSingle(),
            loadSystemRoles(supabaseAdmin),
            supabaseAdmin
                .from('profiles')
                .select('id, role, is_active')
                .neq('is_active', false),
        ]);

        if (collabRes.error) {
            return NextResponse.json({ success: false, error: collabRes.error.message }, { status: 500 });
        }
        if (!collabRes.data) {
            return NextResponse.json({ success: false, error: 'Colaborador no encontrado' }, { status: 404 });
        }
        if (!profileRes.data) {
            return NextResponse.json(
                { success: false, error: 'El colaborador no tiene una cuenta de sistema vinculada.' },
                { status: 404 }
            );
        }

        const actionData = parsed.data;
        if (
            (actionData.action === 'reset_password' ||
                (actionData.action === 'set_active' && actionData.is_active === true)) &&
            isBlockedEmploymentStatus(collabRes.data.employment_status)
        ) {
            return NextResponse.json(
                {
                    success: false,
                    error: 'No se puede restablecer contraseña ni reactivar acceso para un colaborador retirado o en proceso de retiro.',
                },
                { status: 422 }
            );
        }

        const activeAdminCount = (activeProfilesRes.data || []).filter((p: any) =>
            isPrivilegedRole(p?.role, systemRoles)
        ).length;

        let resolvedRole: string | undefined;
        if (actionData.action === 'update_role') {
            resolvedRole = resolveCanonicalRole(actionData.role, systemRoles);
            const assignCheck = canActorAssignRole(auth.hrRole, resolvedRole, systemRoles);
            if ('error' in assignCheck) {
                return NextResponse.json(
                    { success: false, error: assignCheck.error },
                    { status: assignCheck.status }
                );
            }
        }

        const manageCheck = canActorManageTargetProfile({
            actorHrRole: auth.hrRole,
            actorUserId: auth.userId || '',
            targetProfile: profileRes.data,
            systemRoles,
            activeAdminCount,
            action: actionData.action,
            nextRole: resolvedRole,
            nextIsActive: actionData.action === 'set_active' ? actionData.is_active : undefined,
        });
        if ('error' in manageCheck) {
            return NextResponse.json({ success: false, error: manageCheck.error }, { status: manageCheck.status });
        }

        let updatedRole = String(profileRes.data.role || '');
        let updatedIsActive = profileRes.data.is_active !== false;
        let temporaryPassword: string | undefined;
        let onboardingMessage: string | undefined;

        if (actionData.action === 'reset_password') {
            temporaryPassword = actionData.password || generateTemporaryPassword();
            const { error: authUpdErr } = await supabaseAdmin.auth.admin.updateUserById(profileRes.data.id, {
                password: temporaryPassword,
            });
            if (authUpdErr) {
                return NextResponse.json({ success: false, error: authUpdErr.message }, { status: 500 });
            }
            const { error: profUpdErr } = await supabaseAdmin
                .from('profiles')
                .update({ needs_password_change: true })
                .eq('id', profileRes.data.id);
            if (profUpdErr) {
                return NextResponse.json({ success: false, error: profUpdErr.message }, { status: 500 });
            }
            onboardingMessage = buildAccessOnboardingMessage({
                contactName: collabRes.data.contact_name || 'Colaborador',
                email: String(profileRes.data.email || ''),
                temporaryPassword,
                origin: resolveRequestOrigin(req),
            });
        } else if (actionData.action === 'update_role' && resolvedRole) {
            const { error: roleUpdErr } = await supabaseAdmin
                .from('profiles')
                .update({ role: resolvedRole })
                .eq('id', profileRes.data.id);
            if (roleUpdErr) {
                return NextResponse.json({ success: false, error: roleUpdErr.message }, { status: 500 });
            }
            updatedRole = resolvedRole;
        } else if (actionData.action === 'set_active') {
            const { error: activeUpdErr } = await supabaseAdmin
                .from('profiles')
                .update({ is_active: actionData.is_active })
                .eq('id', profileRes.data.id);
            if (activeUpdErr) {
                return NextResponse.json({ success: false, error: activeUpdErr.message }, { status: 500 });
            }
            updatedIsActive = actionData.is_active;
        }

        await insertAuditLogSafe(supabaseAdmin, {
            action: 'HR_USER_ACCESS_UPDATED',
            module: 'HR_ACCESS',
            collaboratorName: auth.actorName || 'HR Staff',
            collaboratorId: auth.collaboratorId,
            details: {
                target_collaborator_id: id,
                target_profile_id: profileRes.data.id,
                access_action: actionData.action,
                previous_role: profileRes.data.role,
                new_role: updatedRole,
                is_active: updatedIsActive,
            },
        });

        return NextResponse.json({
            success: true,
            profile: {
                id: profileRes.data.id,
                email: profileRes.data.email || null,
                role: updatedRole,
                is_active: updatedIsActive,
            },
            ...(temporaryPassword ? { temporaryPassword, onboardingMessage } : {}),
        });
    } catch (err) {
        return captureApiFailure(err, '/api/hr/collaborators/[id]/access PATCH', {
            module: 'hr/collaborators/[id]/access',
        });
    }
}
