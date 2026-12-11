import { NextResponse } from 'next/server';
import { verifyB2BClientAccess } from '@/lib/b2b/b2bAuthServer';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
    try {
        const { searchParams } = new URL(request.url);
        const clientId = searchParams.get('clientId');
        const branchId = searchParams.get('branchId');

        const access = await verifyB2BClientAccess(request, clientId, { branchId });
        if (!access.ok) {
            return NextResponse.json({ error: access.error, crateBalance: 0, needsCrates: false, movements: [] }, { status: access.status });
        }

        const [profilesRes, movementsRes] = await Promise.all([
            access.supabaseAdmin
                .from('profiles')
                .select('id, needs_crates, crate_balance')
                .in('id', access.targetProfileIds),
            access.supabaseAdmin
                .from('asset_movements')
                .select(`
                    id,
                    route_id,
                    order_id,
                    profile_id,
                    type,
                    movement_type,
                    quantity,
                    delivered_qty,
                    received_qty,
                    balance_after,
                    notes,
                    evidence_url,
                    created_at,
                    orders:order_id (
                        id,
                        sequence_id
                    )
                `)
                .in('profile_id', access.targetProfileIds)
                .order('created_at', { ascending: false })
                .limit(100),
        ]);

        const profilesData = profilesRes.data || [];
        const crateBalance = profilesData.reduce((acc: number, p: any) => acc + Number(p.crate_balance || 0), 0);
        const needsCrates = profilesData.some((p: any) => p.needs_crates !== false);

        return NextResponse.json({
            crateBalance,
            needsCrates,
            movements: movementsRes.data || [],
        });
    } catch (err: any) {
        console.error('Error en GET /api/b2b/crates:', err);
        return NextResponse.json({ error: err.message || 'Error interno', crateBalance: 0, needsCrates: false, movements: [] }, { status: 500 });
    }
}
