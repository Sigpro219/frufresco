import { NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase';
import { createServerSideClient } from '@/lib/supabase/server';
import { verifyStaffBearer } from '@/lib/auth/verifyStaffBearer';
import { captureApiFailure } from '@/lib/telemetry/serverBlackBox';

const NON_STAFF_ROLES = new Set(['', 'b2b_client', 'b2c_client', 'client']);

export async function GET(request: Request) {
    try {
        const admin = createAdminClient();
        const authHeader = request.headers.get('authorization') || '';

        if (authHeader.toLowerCase().startsWith('bearer ')) {
            const auth = await verifyStaffBearer(request, admin);
            if ('error' in auth) {
                return NextResponse.json({ error: auth.error }, { status: auth.status });
            }
        } else {
            const serverClient = await createServerSideClient();
            const { data: userData, error: userErr } = await serverClient.auth.getUser();
            const authUser = userData?.user;
            if (userErr || !authUser) {
                return NextResponse.json({ error: 'Token de sesión requerido' }, { status: 401 });
            }

            const { data: actorProfile } = await admin
                .from('profiles')
                .select('id, role, is_active')
                .eq('id', authUser.id)
                .maybeSingle();

            const normalizedRole = String(actorProfile?.role || '').trim().toLowerCase();
            if (!actorProfile || actorProfile.is_active === false || NON_STAFF_ROLES.has(normalizedRole)) {
                return NextResponse.json(
                    { error: 'Acceso denegado: requiere rol administrativo activo' },
                    { status: 403 }
                );
            }
        }

        const { data, error } = await admin
            .from('collaborators_directory_public')
            .select('id, contact_name, role, is_active')
            .eq('is_active', true)
            .order('contact_name', { ascending: true });

        if (error) {
            return NextResponse.json({ error: error.message }, { status: 500 });
        }

        return NextResponse.json({ collaborators: data || [] });
    } catch (err: unknown) {
        return captureApiFailure(err, '/api/pqrs/collaborators', { module: 'pqrs' });
    }
}
