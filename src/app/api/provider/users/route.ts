import { NextResponse } from 'next/server';
import { z } from 'zod';
import { createAdminClient } from '@/lib/supabase';
import { parseSystemRolesSetting, resolveGovernanceActor } from '@/lib/audit/governanceAuth';
import { insertAuditLogSafe } from '@/lib/auth/verifyStaffBearer';
import { validateRbacTokensSafe } from '@/lib/audit/canonicalOperationalRoles';
import { extractDiscoveredRoleUsages } from '@/lib/audit/roleTemplateCatalog';

const UpdatePermissionsSchema = z.object({
    profileId: z.string().uuid(),
    permissions: z.array(z.string().trim().min(1).max(160)).max(250),
});

const UpdateSystemRolesSchema = z.object({
    roles: z.array(
        z.object({
            value: z.string().trim().min(2).max(80),
            label: z.string().trim().min(1).max(120).optional(),
            color: z.string().trim().max(32).optional(),
            permissions: z.array(z.string().trim().min(1).max(160)).max(250),
        })
    ).min(2),
});

export const dynamic = 'force-dynamic';

const NON_STAFF_ROLES = new Set(['b2b_client', 'b2c_client', 'client']);
const ADMIN_ROLES = new Set(['admin', 'sys_admin']);

function isAdminRole(role: string | null | undefined): boolean {
    return ADMIN_ROLES.has(String(role || '').trim().toLowerCase());
}

async function countActiveAdmins(adminSupabase: ReturnType<typeof createAdminClient>): Promise<number> {
    const { data } = await adminSupabase
        .from('profiles')
        .select('id, role, is_active')
        .in('role', ['admin', 'sys_admin']);
    return (data || []).filter((p: any) => p.is_active !== false).length;
}

export async function GET(request: Request) {
    try {
        const adminSupabase = createAdminClient();
        const actor = await resolveGovernanceActor(request, adminSupabase);
        if (!actor.ok) {
            return NextResponse.json({ error: actor.error }, { status: actor.status });
        }
        if (!actor.canManageGovernance) {
            return NextResponse.json({ error: 'Acceso restringido a Administradores del Sistema (sys_admin / admin).' }, { status: 403 });
        }

        // 1. Fetch all collaborators
        const { data: collaborators, error: cError } = await adminSupabase
            .from('collaborators')
            .select('*');

        if (cError) {
            console.error('Error fetching collaborators:', cError.message);
            return NextResponse.json({ error: cError.message }, { status: 500 });
        }

        // 2. Fetch staff & collaborator-linked profiles (prevents 1,000-row PostgREST truncation on client profiles)
        const { data: profiles, error: pError } = await adminSupabase
            .from('profiles')
            .select('id, collaborator_id, contact_name, company_name, phone, email, role, is_active, custom_permissions, created_at')
            .or('collaborator_id.not.is.null,role.not.in.(b2b_client,b2c_client,client)');

        if (pError) {
            console.error('Error fetching profiles:', pError.message);
            return NextResponse.json({ error: pError.message }, { status: 500 });
        }

        // Map profiles by collaborator_id for quick lookups
        const profileMap = new Map<string, any>();
        const linkedProfileIds = new Set<string>();
        profiles?.forEach(p => {
            if (p.collaborator_id) {
                profileMap.set(p.collaborator_id, p);
                linkedProfileIds.add(p.id);
            }
        });

        // 3. Separate into pending and active
        const pending: any[] = [];
        const active: any[] = [];

        collaborators?.forEach(col => {
            const hasProfile = profileMap.get(col.id);

            if (col.login_requested && !hasProfile) {
                pending.push({
                    id: col.id,
                    contact_name: col.contact_name,
                    role: col.role,
                    specialty: col.specialty,
                    phone: col.phone,
                    email: col.email,
                    document_id: col.document_id,
                    is_active: col.is_active,
                    qr_token: col.qr_token
                });
            } else if (hasProfile) {
                active.push({
                    profile_id: hasProfile.id,
                    collaborator_id: col.id,
                    contact_name: col.contact_name || hasProfile.contact_name,
                    role: col.role,
                    specialty: col.specialty,
                    phone: col.phone || hasProfile.phone,
                    email: hasProfile.email || col.email,
                    document_id: col.document_id,
                    is_active: hasProfile.is_active,
                    profile_role: hasProfile.role,
                    qr_token: col.qr_token,
                    created_at: hasProfile.created_at,
                    custom_permissions: hasProfile.custom_permissions || []
                });
            }
        });

        // Include internal/admin profiles without linked collaborator_id
        profiles?.forEach(p => {
            if (linkedProfileIds.has(p.id)) return;
            const roleNorm = String(p.role || '').trim().toLowerCase();
            if (!roleNorm || NON_STAFF_ROLES.has(roleNorm)) return;
            active.push({
                profile_id: p.id,
                collaborator_id: null,
                contact_name: p.contact_name || p.company_name || p.email || 'Usuario Interno',
                role: p.role,
                specialty: '',
                phone: p.phone || '',
                email: p.email || '',
                document_id: '',
                is_active: p.is_active !== false,
                profile_role: p.role,
                qr_token: '',
                created_at: p.created_at,
                custom_permissions: p.custom_permissions || []
            });
        });

        active.sort((a, b) => {
            const aAdm = isAdminRole(a.profile_role) ? 0 : 1;
            const bAdm = isAdminRole(b.profile_role) ? 0 : 1;
            if (aAdm !== bAdm) return aAdm - bAdm;
            return String(a.contact_name || '').localeCompare(String(b.contact_name || ''), 'es');
        });

        // 4. Fetch system roles setting
        const { data: settingData } = await adminSupabase
            .from('app_settings')
            .select('value')
            .eq('key', 'system_roles')
            .maybeSingle();

        const systemRoles = parseSystemRolesSetting(settingData?.value);
        const discoveredRoles = extractDiscoveredRoleUsages({
            profiles: profiles || [],
            collaborators: collaborators || [],
            configuredRoleValues: systemRoles.map((r) => String(r?.value || '')),
        });

        return NextResponse.json({ pending, active, systemRoles, discoveredRoles }, { status: 200 });
    } catch (err: any) {
        console.error('Exception in GET users governance:', err.message);
        return NextResponse.json({ error: err.message || 'Server error' }, { status: 500 });
    }
}

export async function POST(request: Request) {
    try {
        const adminSupabase = createAdminClient();
        const actor = await resolveGovernanceActor(request, adminSupabase);
        if (!actor.ok) {
            return NextResponse.json({ error: actor.error }, { status: actor.status });
        }
        if (!actor.canManageGovernance) {
            return NextResponse.json({ error: 'Acceso restringido a Administradores del Sistema (sys_admin / admin).' }, { status: 403 });
        }

        const body = await request.json();
        const { action } = body;

        if (action === 'approve') {
            const { collaboratorId, email, password } = body;
            if (!collaboratorId || !email) {
                return NextResponse.json({ error: 'Faltan campos obligatorios (collaboratorId, email)' }, { status: 400 });
            }

            // 1. Fetch collaborator details
            const { data: collaborator, error: cError } = await adminSupabase
                .from('collaborators')
                .select('*')
                .eq('id', collaboratorId)
                .single();

            if (cError || !collaborator) {
                return NextResponse.json({ error: 'Colaborador no encontrado' }, { status: 404 });
            }

            // 1b. Resolver rol canónico desde app_settings.system_roles (sin split-brain con tabla roles)
            const { data: sysRolesRow } = await adminSupabase
                .from('app_settings')
                .select('value')
                .eq('key', 'system_roles')
                .maybeSingle();
            const sysRoles = parseSystemRolesSetting(sysRolesRow?.value);
            const matchedRole = sysRoles.find((r) => String(r.value || '').toLowerCase() === (collaborator.role || '').toLowerCase());
            const resolvedRoleValue = matchedRole ? matchedRole.value : (collaborator.role || 'STAFF');

            // 2. Check if a profile already exists for this collaborator
            const { data: existingProfile, error: pError } = await adminSupabase
                .from('profiles')
                .select('id')
                .eq('collaborator_id', collaboratorId)
                .maybeSingle();

            if (existingProfile) {
                return NextResponse.json({ error: 'Este colaborador ya tiene una cuenta activa asociada' }, { status: 400 });
            }

            // 3. Generate a secure random password if not provided
            const finalPassword = password || Math.random().toString(36).substring(2, 12) + 'aA1!';

            // 3b. Check if user already exists in Supabase Auth by email
            let existingAuthUser: any = null;
            try {
                const { data, error: listError } = await adminSupabase.auth.admin.listUsers({
                    page: 1,
                    perPage: 1000
                }) as any;
                const users = data?.users || [];
                if (!listError && users.length > 0) {
                    existingAuthUser = users.find((u: any) => u.email?.toLowerCase() === email.toLowerCase());
                }
            } catch (authListErr: any) {
                console.error('Error listing auth users:', authListErr?.message || authListErr);
            }

            if (existingAuthUser) {
                // Fetch the corresponding profile by its primary key ID (guaranteed to be unique)
                const { data: profileWithEmail } = await adminSupabase
                    .from('profiles')
                    .select('id, collaborator_id, role')
                    .eq('id', existingAuthUser.id)
                    .maybeSingle();

                if (profileWithEmail?.collaborator_id) {
                    return NextResponse.json({ error: 'Este correo electrónico ya está asociado a otro colaborador.' }, { status: 400 });
                }

                console.log(`Transicionando usuario de auth existente con email ${email} a colaborador.`);

                // Update password in Auth and set metadata
                const { error: updateAuthError } = await adminSupabase.auth.admin.updateUserById(
                    existingAuthUser.id,
                    { 
                        password: finalPassword,
                        user_metadata: { collaborator_id: collaboratorId }
                    }
                );

                if (updateAuthError) {
                    console.error('Error updating existing auth user for transition:', updateAuthError.message);
                    return NextResponse.json({ error: `Error al transicionar usuario: ${updateAuthError.message}` }, { status: 500 });
                }

                if (profileWithEmail) {
                    // Update profile record to link to collaborator and update role
                    const { error: updateProfileError } = await adminSupabase
                        .from('profiles')
                        .update({
                            collaborator_id: collaboratorId,
                            contact_name: collaborator.contact_name,
                            phone: collaborator.phone,
                            role: resolvedRoleValue,
                            is_active: true,
                            needs_password_change: true
                        })
                        .eq('id', profileWithEmail.id);

                    if (updateProfileError) {
                        console.error('Error updating existing profile for transition:', updateProfileError.message);
                        return NextResponse.json({ error: `Error al actualizar perfil existente: ${updateProfileError.message}` }, { status: 500 });
                    }
                } else {
                    // Create new profile record linked to the collaborator and the existing auth user ID
                    const { error: insertProfileError } = await adminSupabase
                        .from('profiles')
                        .insert([{
                            id: existingAuthUser.id,
                            collaborator_id: collaboratorId,
                            email: email,
                            contact_name: collaborator.contact_name,
                            phone: collaborator.phone,
                            role: resolvedRoleValue,
                            is_active: true,
                            needs_password_change: true
                        }]);

                    if (insertProfileError) {
                        console.error('Error inserting profile for transitioned user:', insertProfileError.message);
                        return NextResponse.json({ error: `Error al crear perfil para usuario existente: ${insertProfileError.message}` }, { status: 500 });
                    }
                }

                // Ensure collaborator.login_requested is marked true
                if (!collaborator.login_requested) {
                    await adminSupabase
                        .from('collaborators')
                        .update({ login_requested: true })
                        .eq('id', collaboratorId);
                }

                const host = request.headers.get('host') || 'localhost:3001';
                const protocol = host.includes('localhost') ? 'http' : 'https';
                const origin = `${protocol}://${host}`;
                const messageText = `Hola ${collaborator.contact_name}! Tu acceso digital a FruFresco ha sido activado (tu cuenta existente se ha actualizado a colaborador).\n\nUsuario: ${email}\nNueva Contraseña Temporal: ${finalPassword}\n\nIngresa aquí: ${origin}/login`;

                return NextResponse.json({
                    success: true,
                    email,
                    password: finalPassword,
                    messageText,
                    userId: existingAuthUser.id
                }, { status: 200 });
            }

            // 4. Create user in Supabase Auth (Normal flow)
            const { data: authData, error: authError } = await adminSupabase.auth.admin.createUser({
                email,
                password: finalPassword,
                email_confirm: true,
                user_metadata: { collaborator_id: collaboratorId }
            });

            if (authError || !authData.user) {
                console.error('Error creating auth user:', authError);
                return NextResponse.json({ error: authError?.message || 'Error al crear usuario de autenticación' }, { status: 500 });
            }



            // 5. Insert profile record linked to the collaborator
            const { error: profileError } = await adminSupabase
                .from('profiles')
                .insert([{
                    id: authData.user.id,
                    collaborator_id: collaboratorId,
                    email: email,
                    contact_name: collaborator.contact_name,
                    phone: collaborator.phone,
                    role: resolvedRoleValue,
                    is_active: true,
                    needs_password_change: true
                }]);

            if (profileError) {
                console.error('Error creating profile record:', profileError.message);
                // Attempt cleanup of the created auth user
                await adminSupabase.auth.admin.deleteUser(authData.user.id);
                return NextResponse.json({ error: `Error al crear el perfil: ${profileError.message}` }, { status: 500 });
            }

            // 6. Ensure collaborator.login_requested is marked true
            if (!collaborator.login_requested) {
                await adminSupabase
                    .from('collaborators')
                    .update({ login_requested: true })
                    .eq('id', collaboratorId);
            }

            // 7. Prepare onboarding WhatsApp message
            const host = request.headers.get('host') || 'localhost:3001';
            const protocol = host.includes('localhost') ? 'http' : 'https';
            const origin = `${protocol}://${host}`;
            const messageText = `Hola ${collaborator.contact_name}! Tu acceso digital a FruFresco ha sido creado.\n\nUsuario: ${email}\nContraseña: ${finalPassword}\n\nIngresa aquí: ${origin}/login`;

            await insertAuditLogSafe(adminSupabase, {
                action: 'APPROVE_USER_ACCESS',
                module: 'GOVERNANCE_USERS',
                collaboratorName: actor.actorName,
                details: { targetProfileId: authData.user.id, collaboratorId, email, role: collaborator.role },
            });

            return NextResponse.json({
                success: true,
                email,
                password: finalPassword,
                messageText,
                userId: authData.user.id
            }, { status: 200 });

        } else if (action === 'toggle-status') {
            const { collaboratorId, profileId, is_active } = body;
            if (!profileId) {
                return NextResponse.json({ error: 'Falta el campo obligatorio (profileId)' }, { status: 400 });
            }

            if (profileId === actor.userId && is_active === false) {
                return NextResponse.json({ error: 'Poka-Yoke: No puedes desactivar tu propia cuenta.' }, { status: 400 });
            }

            const { data: targetProfile } = await adminSupabase
                .from('profiles')
                .select('id, role, is_active, contact_name')
                .eq('id', profileId)
                .maybeSingle();

            if (is_active === false && isAdminRole(targetProfile?.role) && targetProfile?.is_active !== false) {
                const adminCount = await countActiveAdmins(adminSupabase);
                if (adminCount <= 1) {
                    return NextResponse.json({ error: 'Poka-Yoke: No se puede desactivar el último administrador activo del sistema.' }, { status: 409 });
                }
            }

            if (collaboratorId) {
                const { error: cError } = await adminSupabase
                    .from('collaborators')
                    .update({ is_active })
                    .eq('id', collaboratorId);

                if (cError) {
                    console.error('Error updating collaborator status:', cError.message);
                    return NextResponse.json({ error: cError.message }, { status: 500 });
                }
            }

            const { error: pError } = await adminSupabase
                .from('profiles')
                .update({ is_active })
                .eq('id', profileId);

            if (pError) {
                console.error('Error updating profile status:', pError.message);
                return NextResponse.json({ error: pError.message }, { status: 500 });
            }

            await insertAuditLogSafe(adminSupabase, {
                action: is_active ? 'ACTIVATE_USER' : 'DEACTIVATE_USER',
                module: 'GOVERNANCE_USERS',
                collaboratorName: actor.actorName,
                details: { targetProfileId: profileId, targetName: targetProfile?.contact_name, is_active },
            });

            return NextResponse.json({ success: true, is_active }, { status: 200 });
        } else if (action === 'reset-password') {
            const { collaboratorId, profileId, password } = body;
            if (!profileId) {
                return NextResponse.json({ error: 'Falta el profileId' }, { status: 400 });
            }

            const [collabRes, profRes] = await Promise.all([
                collaboratorId
                    ? adminSupabase.from('collaborators').select('contact_name, phone').eq('id', collaboratorId).maybeSingle()
                    : Promise.resolve({ data: null }),
                adminSupabase.from('profiles').select('contact_name, phone, email').eq('id', profileId).maybeSingle(),
            ]);

            const finalPassword = password || Math.random().toString(36).substring(2, 12) + 'aA1!';

            const { data: authData, error: authError } = await adminSupabase.auth.admin.updateUserById(
                profileId,
                { password: finalPassword }
            );

            if (authError || !authData.user) {
                console.error('Error resetting password in auth:', authError);
                return NextResponse.json({ error: authError?.message || 'Error al restablecer contraseña' }, { status: 500 });
            }

            await adminSupabase
                .from('profiles')
                .update({ needs_password_change: true })
                .eq('id', profileId);

            const name = collabRes.data?.contact_name || profRes.data?.contact_name || 'Colaborador';
            const phone = collabRes.data?.phone || profRes.data?.phone || '';
            const email = authData.user.email || profRes.data?.email || '';

            const host = request.headers.get('host') || '';
            const protocol = host.includes('localhost') ? 'http' : 'https';
            const origin = host ? `${protocol}://${host}` : '';
            const messageText = `Hola ${name}! Tu contraseña de acceso digital a FruFresco ha sido restablecida.\n\nUsuario: ${email}\nNueva Contraseña: ${finalPassword}\n\nIngresa aquí: ${origin}/login`;

            await insertAuditLogSafe(adminSupabase, {
                action: 'RESET_USER_PASSWORD',
                module: 'GOVERNANCE_USERS',
                collaboratorName: actor.actorName,
                details: { targetProfileId: profileId, targetName: name, email },
            });

            return NextResponse.json({
                success: true,
                email,
                password: finalPassword,
                messageText,
                phone
            }, { status: 200 });

        } else if (action === 'delete') {
            const { collaboratorId, profileId } = body;
            if (!profileId) {
                return NextResponse.json({ error: 'Falta el campo obligatorio (profileId)' }, { status: 400 });
            }
            if (!collaboratorId) {
                return NextResponse.json({ error: 'Las cuentas administrativas sin ficha de colaborador no pueden revocarse desde aquí.' }, { status: 400 });
            }
            if (profileId === actor.userId) {
                return NextResponse.json({ error: 'Poka-Yoke: No puedes revocar tu propia cuenta.' }, { status: 400 });
            }

            const { data: profileToUnlink } = await adminSupabase
                .from('profiles')
                .select('id, nit, company_name, role, is_active, contact_name')
                .eq('id', profileId)
                .maybeSingle();

            if (isAdminRole(profileToUnlink?.role) && profileToUnlink?.is_active !== false) {
                const adminCount = await countActiveAdmins(adminSupabase);
                if (adminCount <= 1) {
                    return NextResponse.json({ error: 'Poka-Yoke: No se puede revocar al último administrador activo del sistema.' }, { status: 409 });
                }
            }

            const isB2B = !!(profileToUnlink?.nit && profileToUnlink.nit !== 'Sin NIT' && profileToUnlink.nit.trim() !== '');
            const targetClientRole = isB2B ? 'b2b_client' : 'b2c_client';

            const { error: updateProfileError } = await adminSupabase
                .from('profiles')
                .update({
                    collaborator_id: null,
                    role_id: null,
                    role: targetClientRole,
                    is_active: true
                })
                .eq('id', profileId);

            if (updateProfileError) {
                console.error('Error unlinking collaborator from profile:', updateProfileError.message);
                return NextResponse.json({ error: `Error al degradar perfil a cliente: ${updateProfileError.message}` }, { status: 500 });
            }

            const { error: updateAuthError } = await adminSupabase.auth.admin.updateUserById(
                profileId,
                { user_metadata: { collaborator_id: null } }
            );

            if (updateAuthError) {
                console.warn('Warning: Failed to update auth metadata for unlinked user:', updateAuthError.message);
            }

            const { error: cError } = await adminSupabase
                .from('collaborators')
                .update({ login_requested: false })
                .eq('id', collaboratorId);

            if (cError) {
                console.error('Error resetting collaborator login_requested:', cError.message);
                return NextResponse.json({ error: cError.message }, { status: 500 });
            }

            await insertAuditLogSafe(adminSupabase, {
                action: 'REVOKE_USER_ACCESS',
                module: 'GOVERNANCE_USERS',
                collaboratorName: actor.actorName,
                details: { targetProfileId: profileId, collaboratorId, targetName: profileToUnlink?.contact_name },
            });

            return NextResponse.json({ success: true }, { status: 200 });
        } else if (action === 'update-permissions') {
            const parsedPerm = UpdatePermissionsSchema.safeParse(body);
            if (!parsedPerm.success) {
                return NextResponse.json({ error: 'Payload inválido para update-permissions', details: parsedPerm.error.flatten() }, { status: 400 });
            }
            const { profileId, permissions } = parsedPerm.data;
            const { data: targetProf } = await adminSupabase
                .from('profiles')
                .select('id, role, custom_permissions, contact_name')
                .eq('id', profileId)
                .maybeSingle();

            if (!targetProf) {
                return NextResponse.json({ error: 'Perfil no encontrado' }, { status: 404 });
            }

            if (!isAdminRole(targetProf.role)) {
                const tokenCheck = validateRbacTokensSafe(permissions, { allowHrSubScopes: true });
                if (!tokenCheck.ok) {
                    return NextResponse.json(
                        { error: `Token RBAC prohibido: ${tokenCheck.forbiddenToken}` },
                        { status: 403 }
                    );
                }
            }

            if (profileId === actor.userId) {
                const losesAuditAccess = permissions.some((p) => {
                    const clean = String(p || '').trim().toLowerCase();
                    return (
                        clean === '-*' ||
                        clean === '-admin' ||
                        clean === '-admin.dashboard' ||
                        clean === '-admin.dashboard.audit'
                    );
                });
                if (losesAuditAccess) {
                    return NextResponse.json(
                        { error: 'No puedes revocarte el acceso al módulo de Gobernanza.' },
                        { status: 403 }
                    );
                }
            }

            const prevPerms = Array.isArray(targetProf.custom_permissions) ? targetProf.custom_permissions.map(String) : [];
            const added = permissions.filter((p) => !prevPerms.includes(p));
            const removed = prevPerms.filter((p) => !permissions.includes(p));

            const { error: pError } = await adminSupabase
                .from('profiles')
                .update({ custom_permissions: permissions })
                .eq('id', profileId);

            if (pError) {
                console.error('Error updating custom permissions:', pError.message);
                return NextResponse.json({ error: pError.message }, { status: 500 });
            }

            await insertAuditLogSafe(adminSupabase, {
                action: 'UPDATE_USER_PERMISSIONS',
                module: 'GOVERNANCE_USERS',
                collaboratorName: actor.actorName,
                details: {
                    targetProfileId: profileId,
                    targetName: targetProf.contact_name,
                    added,
                    removed,
                    permissionsCount: permissions.length,
                },
            });

            return NextResponse.json({ success: true, permissions }, { status: 200 });
        } else if (action === 'update-role') {
            const { profileId, collaboratorId, newRole } = body;
            const cleanRole = String(newRole || '').trim();
            if (!profileId || !cleanRole) {
                return NextResponse.json({ error: 'Faltan campos obligatorios (profileId, newRole)' }, { status: 400 });
            }

            const { data: targetProfile } = await adminSupabase
                .from('profiles')
                .select('id, role, is_active, contact_name')
                .eq('id', profileId)
                .maybeSingle();

            if (profileId === actor.userId && isAdminRole(targetProfile?.role) && !isAdminRole(cleanRole)) {
                return NextResponse.json({ error: 'Poka-Yoke: No puedes quitarte tu propio rol de administrador.' }, { status: 400 });
            }

            if (isAdminRole(targetProfile?.role) && !isAdminRole(cleanRole) && targetProfile?.is_active !== false) {
                const adminCount = await countActiveAdmins(adminSupabase);
                if (adminCount <= 1) {
                    return NextResponse.json({ error: 'Poka-Yoke: No se puede degradar al último administrador activo del sistema.' }, { status: 409 });
                }
            }

            const { data: sysRolesRow } = await adminSupabase
                .from('app_settings')
                .select('value')
                .eq('key', 'system_roles')
                .maybeSingle();
            const sysRoles = parseSystemRolesSetting(sysRolesRow?.value);
            const matchedSystemRole = sysRoles.find((r) => String(r.value || '').trim().toLowerCase() === cleanRole.toLowerCase());
            const canonicalRole = matchedSystemRole ? String(matchedSystemRole.value).trim() : cleanRole;

            const { error: pError } = await adminSupabase
                .from('profiles')
                .update({ role: canonicalRole })
                .eq('id', profileId);

            if (pError) {
                return NextResponse.json({ error: pError.message }, { status: 500 });
            }

            if (collaboratorId && actor.canManageGovernance) {
                await adminSupabase
                    .from('collaborators')
                    .update({ role: canonicalRole })
                    .eq('id', collaboratorId);
            }

            await insertAuditLogSafe(adminSupabase, {
                action: 'UPDATE_USER_ROLE',
                module: 'GOVERNANCE_USERS',
                collaboratorName: actor.actorName,
                details: { targetProfileId: profileId, targetName: targetProfile?.contact_name, fromRole: targetProfile?.role, toRole: cleanRole },
            });

            return NextResponse.json({ success: true, role: cleanRole }, { status: 200 });
        } else if (action === 'update-system-roles') {
            const parsedRoles = UpdateSystemRolesSchema.safeParse(body);
            if (!parsedRoles.success) {
                return NextResponse.json({ error: 'Formato inválido de system_roles.', details: parsedRoles.error.flatten() }, { status: 400 });
            }
            const incomingRoles = parsedRoles.data.roles;

            const hasAdmin = incomingRoles.some((r) => r.value.toLowerCase() === 'admin');
            const hasSysAdmin = incomingRoles.some((r) => r.value.toLowerCase() === 'sys_admin');
            if (!hasAdmin || !hasSysAdmin) {
                return NextResponse.json({ error: 'Poka-Yoke: Los roles núcleo admin y sys_admin no pueden eliminarse.' }, { status: 409 });
            }

            for (const r of incomingRoles) {
                if (!isAdminRole(r.value)) {
                    const tokenCheck = validateRbacTokensSafe(r.permissions, { allowHrSubScopes: true });
                    if (!tokenCheck.ok) {
                        return NextResponse.json(
                            { error: `Token RBAC prohibido en rol "${r.value}": ${tokenCheck.forbiddenToken}` },
                            { status: 403 }
                        );
                    }
                }
            }

            const { data: currentSetting } = await adminSupabase
                .from('app_settings')
                .select('value')
                .eq('key', 'system_roles')
                .maybeSingle();

            interface SystemRoleRecord {
                value: string;
                label?: string;
                color?: string;
                permissions?: string[];
            }

            const existingRoles = parseSystemRolesSetting(currentSetting?.value) as SystemRoleRecord[];
            const existingByValue = new Map<string, SystemRoleRecord>();
            for (const ex of existingRoles) {
                if (ex?.value) existingByValue.set(String(ex.value).trim().toLowerCase(), ex);
            }

            const roleDiffs: Array<{ role: string; added: string[]; removed: string[]; isNew?: boolean }> = [];

            const mergedRoles = incomingRoles.map((inc) => {
                const rawVal = String(inc?.value || '').trim();
                const prev = existingByValue.get(rawVal.toLowerCase());
                const nextPerms = Array.isArray(inc?.permissions) ? inc.permissions.map(String) : [];
                const prevPerms = Array.isArray(prev?.permissions) ? prev.permissions.map(String) : [];
                const added = nextPerms.filter((p) => !prevPerms.includes(p));
                const removed = prevPerms.filter((p) => !nextPerms.includes(p));
                if (!prev || added.length > 0 || removed.length > 0) {
                    roleDiffs.push({
                        role: prev?.value || rawVal,
                        added,
                        removed,
                        ...(prev ? {} : { isNew: true }),
                    });
                }
                return {
                    ...(prev || {}),
                    value: prev?.value || rawVal,
                    label: String(inc?.label || prev?.label || rawVal).trim(),
                    color: String(inc?.color || prev?.color || '#64748B').trim(),
                    permissions: nextPerms,
                };
            });

            const { error: upsertErr } = await adminSupabase
                .from('app_settings')
                .upsert({ key: 'system_roles', value: JSON.stringify(mergedRoles), updated_at: new Date().toISOString() });

            if (upsertErr) {
                return NextResponse.json({ error: upsertErr.message }, { status: 500 });
            }

            await insertAuditLogSafe(adminSupabase, {
                action: 'UPDATE_SYSTEM_ROLES',
                module: 'GOVERNANCE_USERS',
                collaboratorName: actor.actorName,
                details: {
                    rolesCount: mergedRoles.length,
                    changedRolesCount: roleDiffs.length,
                    roleDiffs,
                },
            });

            return NextResponse.json({ success: true, systemRoles: mergedRoles }, { status: 200 });
        }

        return NextResponse.json({ error: 'Acción no válida' }, { status: 400 });

    } catch (err: unknown) {
        const message = err instanceof Error ? err.message : 'Server error';
        console.error('Exception in POST users governance:', message);
        return NextResponse.json({ error: message }, { status: 500 });
    }
}
