import { NextResponse } from 'next/server';
import { resolveAgreementPricingServer } from '@/lib/orders/resolveAgreementPricingServer';
import { createAdminClient } from '@/lib/supabase';
import { NON_STAFF_ROLES } from '@/lib/auth/verifyStaffBearer';
import {
    authenticateRequestUser,
    B2BCallerProfile,
    verifyB2BClientAccess,
} from '@/lib/b2b/b2bAuthServer';

export const revalidate = 0; // Dynamic route

async function authorizePricingRequest(request: Request, clientId: string | null) {
    const supabaseAdmin = createAdminClient();
    const user = await authenticateRequestUser(request, supabaseAdmin);
    if (!user) {
        return { ok: false as const, status: 401, error: 'Sesión inválida o expirada' };
    }

    const { data: callerProfileData } = await supabaseAdmin
        .from('profiles')
        .select('id, role, custom_permissions, profile_type, is_active')
        .eq('id', user.id)
        .maybeSingle();

    const callerProfile = (callerProfileData as B2BCallerProfile | null) ?? null;

    if (callerProfile?.is_active === false) {
        return { ok: false as const, status: 403, error: 'Cuenta desactivada' };
    }

    const normRole = String(callerProfile?.role || '').trim().toLowerCase();
    if (callerProfile && !NON_STAFF_ROLES.has(normRole)) {
        return { ok: true as const };
    }

    if (!clientId) {
        return { ok: false as const, status: 403, error: 'Acceso denegado: client_id requerido para clientes B2B' };
    }

    const b2bAccess = await verifyB2BClientAccess(request, clientId, {
        preAuthenticated: { user, callerProfile },
    });
    if (!b2bAccess.ok) {
        return { ok: false as const, status: b2bAccess.status, error: b2bAccess.error };
    }
    return { ok: true as const };
}

export async function GET(request: Request) {
    const { searchParams } = new URL(request.url);
    const clientId = searchParams.get('client_id');
    const auth = await authorizePricingRequest(request, clientId);
    if (!auth.ok) {
        return NextResponse.json({ error: auth.error }, { status: auth.status });
    }

    const deliveryDate = searchParams.get('delivery_date') || new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bogota' }).format(new Date());
    const orderDate = searchParams.get('order_date') || searchParams.get('orderDate') || null;
    const clientType = searchParams.get('client_type') || (clientId ? 'B2B' : 'B2C');

    const result = await resolveAgreementPricingServer(clientId, deliveryDate, clientType, orderDate);
    return NextResponse.json(result.data, { status: result.status });
}

export async function POST(request: Request) {
    try {
        const body = await request.json();
        const clientId = body.client_id || null;
        const auth = await authorizePricingRequest(request, clientId);
        if (!auth.ok) {
            return NextResponse.json({ error: auth.error }, { status: auth.status });
        }

        const deliveryDate = body.delivery_date || new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bogota' }).format(new Date());
        const orderDate = body.order_date || body.orderDate || null;
        const clientType = body.client_type || (clientId ? 'B2B' : 'B2C');

        const result = await resolveAgreementPricingServer(clientId, deliveryDate, clientType, orderDate);
        return NextResponse.json(result.data, { status: result.status });
    } catch {
        return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
    }
}
