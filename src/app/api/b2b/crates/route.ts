import { NextResponse } from 'next/server';
import { verifyB2BClientAccess } from '@/lib/b2b/b2bAuthServer';
import { reportServerErrorToBlackBox } from '@/lib/telemetry/serverBlackBox';
import type { B2BCrateBranchSummary, B2BCratePendingPickup } from '@/lib/b2b/b2bCratesUtils';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
    try {
        const { searchParams } = new URL(request.url);
        const clientId = searchParams.get('clientId');
        const branchId = searchParams.get('branchId');

        const access = await verifyB2BClientAccess(request, clientId, { branchId });
        if (!access.ok) {
            return NextResponse.json(
                { error: access.error, crateBalance: 0, needsCrates: false, movements: [], pendingPickups: [], byBranch: [] },
                { status: access.status }
            );
        }

        const [profilesRes, movementsRes, pqrsRes] = await Promise.all([
            access.supabaseAdmin
                .from('profiles')
                .select('id, company_name, needs_crates, crate_balance')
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
                    created_at
                `)
                .in('profile_id', access.targetProfileIds)
                .order('created_at', { ascending: false })
                .limit(101),
            access.supabaseAdmin
                .from('customer_service_pqrs')
                .select('id, client_id, subject, description, status, created_at')
                .in('client_id', access.targetProfileIds)
                .eq('type', 'peticion')
                .in('status', ['pending', 'in_progress'])
                .ilike('subject', 'Solicitud Recogida de Canastillas%')
                .order('created_at', { ascending: false })
                .limit(20),
        ]);

        if (profilesRes.error || movementsRes.error) {
            const dbErr = profilesRes.error || movementsRes.error;
            const traceCode = await reportServerErrorToBlackBox({
                source: 'api',
                severity: 'error',
                module: 'b2b/crates',
                route: '/api/b2b/crates',
                error: dbErr,
            });
            return NextResponse.json(
                { error: dbErr?.message || 'Error consultando Kardex de canastillas', traceCode },
                { status: 500 }
            );
        }

        const profilesData = profilesRes.data || [];
        const branchNameById = new Map<string, string>();
        const byBranch: B2BCrateBranchSummary[] = profilesData.map((p: any) => {
            const bName = String(p.company_name || 'Sede').trim();
            branchNameById.set(p.id, bName);
            return {
                profileId: p.id,
                branchName: bName,
                crateBalance: Number(p.crate_balance || 0),
                needsCrates: p.needs_crates === true,
            };
        });

        const crateBalance = byBranch.reduce((acc, b) => acc + b.crateBalance, 0);
        const needsCrates = byBranch.some((b) => b.needsCrates === true);

        const rawMovements = movementsRes.data || [];
        const hasMore = rawMovements.length > 100;
        const trimmedMovements = hasMore ? rawMovements.slice(0, 100) : rawMovements;

        // Batch lookup sin embed PostgREST (evita PGRST200 y no consulta columnas inexistentes)
        const uniqueOrderIds = Array.from(
            new Set(trimmedMovements.map((m: any) => m.order_id).filter((id: any): id is string => Boolean(id)))
        );

        const ordersMap = new Map<string, { id: string; sequence_id?: number | null; created_at: string; delivery_date?: string | null }>();
        if (uniqueOrderIds.length > 0) {
            const { data: ordersData } = await access.supabaseAdmin
                .from('orders')
                .select('id, sequence_id, created_at, delivery_date')
                .in('id', uniqueOrderIds);

            (ordersData || []).forEach((o: any) => {
                ordersMap.set(o.id, o);
            });
        }

        const enrichedMovements = trimmedMovements.map((m: any) => ({
            ...m,
            branch_name: m.profile_id ? (branchNameById.get(m.profile_id) || null) : null,
            orders: m.order_id ? (ordersMap.get(m.order_id) || null) : null,
        }));

        const pendingPickups: B2BCratePendingPickup[] = (pqrsRes.data || []).map((row: any) => ({
            id: row.id,
            clientId: row.client_id,
            branchName: row.client_id ? (branchNameById.get(row.client_id) || null) : null,
            subject: row.subject || 'Solicitud Recogida de Canastillas',
            description: row.description || null,
            status: row.status || 'pending',
            createdAt: row.created_at,
        }));

        return NextResponse.json({
            crateBalance,
            needsCrates,
            isMultiBranchScope: access.targetProfileIds.length > 1,
            byBranch,
            movements: enrichedMovements,
            hasMore,
            pendingPickups,
        });
    } catch (err: unknown) {
        const traceCode = await reportServerErrorToBlackBox({
            source: 'api',
            severity: 'error',
            module: 'b2b/crates',
            route: '/api/b2b/crates',
            error: err,
        });
        return NextResponse.json(
            { error: 'Error interno consultando canastillas', crateBalance: 0, needsCrates: false, movements: [], traceCode },
            { status: 500 }
        );
    }
}
