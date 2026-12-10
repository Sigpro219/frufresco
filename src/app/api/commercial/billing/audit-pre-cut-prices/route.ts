import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { verifyStaffBearer } from '@/lib/auth/verifyStaffBearer';
import { auditPreCutOrdersBatch } from '@/lib/commercial/preCutPriceAuditServer';

export const dynamic = 'force-dynamic';

function getSupabaseAdmin() {
    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!supabaseUrl || !serviceKey) {
        throw new Error('Faltan credenciales administrativas de Supabase en el servidor.');
    }
    return createClient(supabaseUrl, serviceKey, {
        auth: { autoRefreshToken: false, persistSession: false },
    });
}

/**
 * POST /api/commercial/billing/audit-pre-cut-prices
 * Batch pre-cut price audit against active client agreements (Escenario 521 F10).
 */
export async function POST(req: Request) {
    try {
        const supabaseAdmin = getSupabaseAdmin();
        const auth = await verifyStaffBearer(req, supabaseAdmin);
        if (auth.ok === false) {
            return NextResponse.json({ success: false, error: auth.error }, { status: auth.status });
        }

        const body = await req.json().catch(() => ({}));
        const orderIds = Array.isArray(body?.orderIds)
            ? body.orderIds.filter((id: unknown): id is string => typeof id === 'string' && id.trim().length > 0)
            : [];

        if (orderIds.length === 0) {
            return NextResponse.json(
                { success: false, error: 'Se requiere al menos un orderId para auditar.' },
                { status: 400 }
            );
        }

        const audit = await auditPreCutOrdersBatch(supabaseAdmin, orderIds);

        return NextResponse.json({
            success: true,
            ...audit,
        });
    } catch (err: any) {
        console.error('[F10 audit-pre-cut-prices] Error:', err);
        return NextResponse.json(
            { success: false, error: err?.message || 'Error interno en auditoría pre-corte.' },
            { status: 500 }
        );
    }
}
