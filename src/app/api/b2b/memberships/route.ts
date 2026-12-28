import { NextResponse } from 'next/server';
import {
    authenticateRequestUser,
    getB2BSupabaseAdmin,
    isStaffB2BAuthorized,
    resolveUserB2BMemberships,
    B2BRole,
} from '@/lib/b2b/b2bAuthServer';
import { isValidUuid } from '@/lib/b2b/b2bAccessRequests';

export const dynamic = 'force-dynamic';

async function listAllAuthUsers(supabaseAdmin: ReturnType<typeof getB2BSupabaseAdmin>) {
    const users: any[] = [];
    for (let page = 1; page <= 20; page++) {
        const { data, error } = await supabaseAdmin.auth.admin.listUsers({ page, perPage: 1000 });
        if (error) return { users: [], error };
        const batch = data?.users || [];
        users.push(...batch);
        if (batch.length < 1000) break;
    }
    return { users, error: null };
}

export async function GET(request: Request) {
    try {
        const supabaseAdmin = getB2BSupabaseAdmin();
        const user = await authenticateRequestUser(request, supabaseAdmin);
        if (!user) {
            return NextResponse.json({ error: 'Sesión no autenticada' }, { status: 401 });
        }

        const { searchParams } = new URL(request.url);
        const meMode = searchParams.get('me') === 'true';

        const { data: callerProfile } = await supabaseAdmin
            .from('profiles')
            .select('id, role, custom_permissions, profile_type')
            .eq('id', user.id)
            .maybeSingle();

        const isStaffInspector = isStaffB2BAuthorized(callerProfile);

        if (meMode) {
            const memberships = await resolveUserB2BMemberships(supabaseAdmin, user.id);
            return NextResponse.json({
                isStaffInspector,
                memberships,
            });
        }

        if (!isStaffInspector) {
            return NextResponse.json({ error: 'No autorizado para administrar accesos B2B' }, { status: 403 });
        }

        const [clientsRes, membershipsRes, usersListRes] = await Promise.all([
            supabaseAdmin
                .from('profiles')
                .select('id, company_name, contact_name, nit, email, phone, contact_phone, parent_id, is_corporate_parent, is_active, address')
                .eq('role', 'b2b_client')
                .order('company_name'),
            supabaseAdmin
                .from('b2b_client_memberships')
                .select('id, user_id, profile_id, b2b_role, can_order, scope, is_active, created_at, updated_at')
                .order('created_at', { ascending: false }),
            listAllAuthUsers(supabaseAdmin),
        ]);

        if (clientsRes.error) {
            console.error('Error cargando clientes B2B en /api/b2b/memberships:', clientsRes.error);
            return NextResponse.json({ error: clientsRes.error.message || 'Error consultando clientes B2B' }, { status: 500 });
        }
        if (membershipsRes.error) {
            console.error('Error cargando membresías B2B en /api/b2b/memberships:', membershipsRes.error);
            return NextResponse.json({ error: membershipsRes.error.message || 'Error consultando membresías B2B' }, { status: 500 });
        }
        if (usersListRes.error) {
            console.error('Error listando usuarios Auth en /api/b2b/memberships:', usersListRes.error);
            return NextResponse.json({ error: usersListRes.error.message || 'Error consultando usuarios Auth' }, { status: 500 });
        }

        const authUsersMap = new Map<string, { email: string; last_sign_in_at: string | null }>();
        usersListRes.users.forEach((u: any) => {
            authUsersMap.set(u.id, {
                email: u.email || '',
                last_sign_in_at: u.last_sign_in_at || null,
            });
        });

        const clients = (clientsRes.data || []).map((c: any) => {
            const legacyAuth = authUsersMap.get(c.id);
            return {
                ...c,
                company_name: c.company_name || c.contact_name || 'Cliente B2B',
                phone: c.phone || c.contact_phone || null,
                legacy_auth_email: legacyAuth?.email || null,
                legacy_last_sign_in_at: legacyAuth?.last_sign_in_at || null,
            };
        });

        const clientMap = new Map<string, any>();
        clients.forEach((c: any) => clientMap.set(c.id, c));

        const memberships = (membershipsRes.data || []).map((m: any) => {
            const authInfo = authUsersMap.get(m.user_id);
            const clientInfo = clientMap.get(m.profile_id);
            return {
                ...m,
                email: authInfo?.email || clientInfo?.email || '',
                last_sign_in_at: authInfo?.last_sign_in_at || null,
                company_name: clientInfo?.company_name || 'Cliente B2B',
                contact_name: clientInfo?.contact_name || null,
                phone: clientInfo?.phone || clientInfo?.contact_phone || null,
                nit: clientInfo?.nit || null,
                is_corporate_parent: Boolean(clientInfo?.is_corporate_parent),
            };
        });

        return NextResponse.json({ clients, memberships });
    } catch (err: any) {
        console.error('Error en GET /api/b2b/memberships:', err);
        return NextResponse.json({ error: err.message || 'Error interno' }, { status: 500 });
    }
}

export async function POST(request: Request) {
    try {
        const supabaseAdmin = getB2BSupabaseAdmin();
        const user = await authenticateRequestUser(request, supabaseAdmin);
        if (!user) {
            return NextResponse.json({ error: 'Sesión no autenticada' }, { status: 401 });
        }

        const { data: callerProfile } = await supabaseAdmin
            .from('profiles')
            .select('id, role, custom_permissions, profile_type')
            .eq('id', user.id)
            .maybeSingle();

        if (!isStaffB2BAuthorized(callerProfile)) {
            return NextResponse.json({ error: 'No autorizado para otorgar accesos B2B' }, { status: 403 });
        }

        const body = await request.json();
        const profileId = String(body.profileId || '').trim();
        const email = String(body.email || '').trim().toLowerCase();
        const password = body.password ? String(body.password).trim() : '';
        const b2bRole = body.b2bRole as B2BRole;
        const accessRequestId = body.accessRequestId ? String(body.accessRequestId).trim() : '';

        if (accessRequestId && !isValidUuid(accessRequestId)) {
            return NextResponse.json({ error: 'accessRequestId inválido' }, { status: 400 });
        }

        if (!profileId || !email || !['corporate_admin', 'branch_buyer'].includes(b2bRole)) {
            return NextResponse.json({ error: 'Faltan campos obligatorios (profileId, email, b2bRole)' }, { status: 400 });
        }
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
            return NextResponse.json({ error: 'Formato de correo electrónico inválido' }, { status: 400 });
        }

        const { data: targetProfile, error: profileErr } = await supabaseAdmin
            .from('profiles')
            .select('id, role, company_name, is_corporate_parent, is_active')
            .eq('id', profileId)
            .maybeSingle();

        if (profileErr) {
            return NextResponse.json({ error: `Error consultando perfil B2B: ${profileErr.message}` }, { status: 500 });
        }
        if (!targetProfile || targetProfile.role !== 'b2b_client') {
            return NextResponse.json({ error: 'El perfil destino no es un cliente B2B válido' }, { status: 404 });
        }
        if (targetProfile.is_active === false) {
            return NextResponse.json({ error: 'No se puede otorgar acceso a un cliente B2B inactivo' }, { status: 400 });
        }
        if (b2bRole === 'corporate_admin' && !targetProfile.is_corporate_parent) {
            return NextResponse.json({ error: 'Superadmin Matriz solo puede asignarse a una Casa Matriz (is_corporate_parent = true)' }, { status: 400 });
        }

        // Buscar si el email ya existe en Supabase Auth (paginado)
        const { users: authUsers, error: listUsersErr } = await listAllAuthUsers(supabaseAdmin);
        if (listUsersErr) {
            return NextResponse.json({ error: `Error consultando usuarios Auth: ${listUsersErr.message}` }, { status: 500 });
        }
        const existingAuthUser = authUsers.find(
            (u: any) => String(u.email || '').trim().toLowerCase() === email
        );

        let targetUserId = existingAuthUser?.id || '';

        if (!targetUserId) {
            if (!password || password.length < 6) {
                return NextResponse.json({ error: 'La contraseña inicial debe tener al menos 6 caracteres para usuarios nuevos' }, { status: 400 });
            }
            const { data: created, error: createErr } = await supabaseAdmin.auth.admin.createUser({
                email,
                password,
                email_confirm: true,
                user_metadata: { role: 'b2b_client', b2b_role: b2bRole, needs_password_change: true },
            });
            if (createErr || !created.user) {
                return NextResponse.json({ error: `Falla en Supabase Auth: ${createErr?.message || 'Error al crear usuario'}` }, { status: 500 });
            }
            targetUserId = created.user.id;
        } else if (password.length > 0) {
            if (password.length < 6) {
                return NextResponse.json({ error: 'La contraseña temporal debe tener al menos 6 caracteres' }, { status: 400 });
            }
            const { error: pwdErr } = await supabaseAdmin.auth.admin.updateUserById(targetUserId, {
                password,
                user_metadata: {
                    ...(existingAuthUser?.user_metadata || {}),
                    role: 'b2b_client',
                    b2b_role: b2bRole,
                    needs_password_change: true,
                },
            });
            if (pwdErr) {
                return NextResponse.json({ error: `Error actualizando contraseña: ${pwdErr.message}` }, { status: 500 });
            }
        }

        const isCorporateAdmin = b2bRole === 'corporate_admin';
        const { data: upserted, error: upsertErr } = await supabaseAdmin
            .from('b2b_client_memberships')
            .upsert(
                {
                    user_id: targetUserId,
                    profile_id: profileId,
                    b2b_role: b2bRole,
                    can_order: !isCorporateAdmin,
                    scope: isCorporateAdmin ? 'parent_and_branches' : 'self',
                    is_active: true,
                    created_by: user.id,
                    updated_at: new Date().toISOString(),
                },
                { onConflict: 'user_id,profile_id' }
            )
            .select()
            .single();

        if (upsertErr) {
            return NextResponse.json({ error: `Error guardando membresía: ${upsertErr.message}` }, { status: 500 });
        }

        let accessRequestUpdated = false;
        if (accessRequestId) {
            try {
                const { data: updatedReqs, error: reqErr } = await supabaseAdmin
                    .from('b2b_access_requests')
                    .update({
                        status: 'approved',
                        resolved_by: user.id,
                        resolved_at: new Date().toISOString(),
                    })
                    .eq('id', accessRequestId)
                    .eq('status', 'pending')
                    .select('id');
                if (!reqErr && Array.isArray(updatedReqs) && updatedReqs.length > 0) {
                    accessRequestUpdated = true;
                }
            } catch (reqUpdateErr) {
                console.warn('No se pudo actualizar b2b_access_requests tras crear membresía:', reqUpdateErr);
            }
        }

        return NextResponse.json({
            success: true,
            membership: upserted,
            linkedExistingUser: Boolean(existingAuthUser),
            accessRequestUpdated,
        }, { status: 201 });
    } catch (err: any) {
        console.error('Error en POST /api/b2b/memberships:', err);
        return NextResponse.json({ error: err.message || 'Error interno' }, { status: 500 });
    }
}

export async function PATCH(request: Request) {
    try {
        const supabaseAdmin = getB2BSupabaseAdmin();
        const user = await authenticateRequestUser(request, supabaseAdmin);
        if (!user) {
            return NextResponse.json({ error: 'Sesión no autenticada' }, { status: 401 });
        }

        const { data: callerProfile } = await supabaseAdmin
            .from('profiles')
            .select('id, role, custom_permissions, profile_type')
            .eq('id', user.id)
            .maybeSingle();

        if (!isStaffB2BAuthorized(callerProfile)) {
            return NextResponse.json({ error: 'No autorizado para modificar accesos B2B' }, { status: 403 });
        }

        const body = await request.json();
        const membershipId = String(body.membershipId || '').trim();
        const action = String(body.action || '').trim();

        if (!membershipId || !['toggle_active', 'change_role', 'reset_password'].includes(action)) {
            return NextResponse.json({ error: 'Parámetros inválidos (membershipId, action)' }, { status: 400 });
        }

        const { data: membership } = await supabaseAdmin
            .from('b2b_client_memberships')
            .select('id, user_id, profile_id, b2b_role, is_active')
            .eq('id', membershipId)
            .maybeSingle();

        if (!membership) {
            return NextResponse.json({ error: 'Membresía no encontrada' }, { status: 404 });
        }

        if (action === 'toggle_active') {
            const isActive = Boolean(body.isActive);
            const { error } = await supabaseAdmin
                .from('b2b_client_memberships')
                .update({ is_active: isActive, updated_at: new Date().toISOString() })
                .eq('id', membershipId);
            if (error) return NextResponse.json({ error: error.message }, { status: 500 });
            return NextResponse.json({ success: true, is_active: isActive });
        }

        if (action === 'change_role') {
            const b2bRole = body.b2bRole as B2BRole;
            if (!['corporate_admin', 'branch_buyer'].includes(b2bRole)) {
                return NextResponse.json({ error: 'b2bRole inválido' }, { status: 400 });
            }
            const isCorporateAdmin = b2bRole === 'corporate_admin';
            if (isCorporateAdmin) {
                const { data: prof } = await supabaseAdmin
                    .from('profiles')
                    .select('is_corporate_parent')
                    .eq('id', membership.profile_id)
                    .maybeSingle();
                if (!prof?.is_corporate_parent) {
                    return NextResponse.json({ error: 'Superadmin Matriz solo aplica para perfiles marcados como Casa Matriz' }, { status: 400 });
                }
            }
            const { error } = await supabaseAdmin
                .from('b2b_client_memberships')
                .update({
                    b2b_role: b2bRole,
                    can_order: !isCorporateAdmin,
                    scope: isCorporateAdmin ? 'parent_and_branches' : 'self',
                    updated_at: new Date().toISOString(),
                })
                .eq('id', membershipId);
            if (error) return NextResponse.json({ error: error.message }, { status: 500 });
            return NextResponse.json({ success: true, b2b_role: b2bRole });
        }

        // reset_password
        const newPassword = String(body.newPassword || '').trim();
        if (newPassword.length < 6) {
            return NextResponse.json({ error: 'La nueva contraseña debe tener al menos 6 caracteres' }, { status: 400 });
        }

        const { data: targetUserData } = await supabaseAdmin.auth.admin.getUserById(membership.user_id);
        const existingMeta = targetUserData?.user?.user_metadata || {};

        const { error: pwdErr } = await supabaseAdmin.auth.admin.updateUserById(membership.user_id, {
            password: newPassword,
            user_metadata: { ...existingMeta, needs_password_change: true },
        });
        if (pwdErr) {
            return NextResponse.json({ error: pwdErr.message }, { status: 500 });
        }

        return NextResponse.json({ success: true });
    } catch (err: any) {
        console.error('Error en PATCH /api/b2b/memberships:', err);
        return NextResponse.json({ error: err.message || 'Error interno' }, { status: 500 });
    }
}
