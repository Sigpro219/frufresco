import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { lockAndRebalanceStagingSpaces } from '@/lib/server/rebalanceStagingSpacesServer';
import { verifyAuthenticatedRequest } from '@/lib/auth/verifyStaffBearer';

const supabaseAdmin = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!
);

export async function POST(req: Request) {
    try {
        const auth = await verifyAuthenticatedRequest(req, supabaseAdmin);
        if (!auth.ok) {
            return NextResponse.json({ success: false, error: auth.error }, { status: auth.status });
        }

        const body = await req.json().catch(() => ({}));
        const deliveryDates: string[] = Array.isArray(body?.deliveryDates) ? body.deliveryDates : [];
        const lockOrderIds: string[] = Array.isArray(body?.lockOrderIds) ? body.lockOrderIds : [];
        if (lockOrderIds.length > 0 && !auth.isStaff) {
            return NextResponse.json(
                { success: false, error: 'Solo staff autorizado puede bloquear espacios' },
                { status: 403 }
            );
        }
        const lockReason: string = typeof body?.lockReason === 'string' && body.lockReason.trim()
            ? body.lockReason.trim()
            : 'print_or_wizard';

        const result = await lockAndRebalanceStagingSpaces(supabaseAdmin, {
            deliveryDates,
            lockOrderIds,
            lockReason,
        });
        return NextResponse.json({
            success: true,
            spacesMap: result.spacesMap,
            updatedCount: result.updatedCount,
            lockedCount: result.lockedCount,
        });
    } catch (err: any) {
        console.error('[rebalance-staging-spaces] Error:', err);
        return NextResponse.json(
            { success: false, error: err?.message || 'Error rebalanceando espacios de bodega' },
            { status: 500 }
        );
    }
}
