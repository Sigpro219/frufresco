import { NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase';
import { getOperationalTargetDate } from '@/lib/ops/operationalCells';
import { verifyOpsAndonAccess } from '@/lib/ops/opsPush';
import { normalizeTimeHHMM } from '@/lib/ops/pickingBoardEngine';

export async function GET(request: Request) {
    const access = await verifyOpsAndonAccess(request);
    if (!access.authorized) {
        return NextResponse.json(
            { error: access.error || 'No autorizado' },
            { status: access.status || 403 }
        );
    }

    try {
        const { searchParams } = new URL(request.url);
        const mod = String(searchParams.get('module') || 'all').trim().toLowerCase();
        const rawDate = searchParams.get('date');
        const operationalDate =
            rawDate && /^\d{4}-\d{2}-\d{2}$/.test(rawDate)
                ? rawDate
                : getOperationalTargetDate(20);

        const admin = createAdminClient();
        let query = admin
            .from('ops_andon_alerts')
            .select(
                `
                id,
                operational_date,
                route_id,
                product_id,
                stage,
                target_module,
                target_user_id,
                severity,
                status,
                is_manual,
                reason,
                last_notified_at,
                created_at,
                routes ( vehicle_plate, logic_parameters_snapshot ),
                products ( name, accounting_id )
            `
            )
            .eq('operational_date', operationalDate)
            .eq('status', 'active')
            .order('severity', { ascending: false })
            .order('created_at', { ascending: true });

        if (mod !== 'all' && ['compras', 'recogida', 'recepcion', 'picking'].includes(mod)) {
            query = query.eq('target_module', mod);
        }

        const { data, error } = await query;
        if (error) {
            if (error.code === '42P01' || error.message.includes('ops_andon_alerts')) {
                return NextResponse.json({
                    ok: true,
                    operationalDate,
                    alerts: [],
                    migrationPending: true,
                });
            }
            return NextResponse.json({ error: error.message }, { status: 500 });
        }

        const alerts = (data || []).map((row: any) => {
            const routeObj = Array.isArray(row.routes) ? row.routes[0] : row.routes;
            const prodObj = Array.isArray(row.products) ? row.products[0] : row.products;
            const snap = routeObj?.logic_parameters_snapshot;
            const plate = String(routeObj?.vehicle_plate || '');
            const rawTime = String(snap?.fleet_start_time || snap?.routeStartTimes?.[plate] || '');
            const departureTime = normalizeTimeHHMM(rawTime) || rawTime;

            return {
                id: row.id,
                operationalDate: row.operational_date,
                routeId: row.route_id,
                vehiclePlate: plate || 'Camión',
                departureTime,
                productId: row.product_id,
                productName: prodObj?.name || 'Producto',
                accountingId: prodObj?.accounting_id ?? null,
                stage: row.stage,
                targetModule: row.target_module,
                targetUserId: row.target_user_id,
                severity: row.severity,
                isManual: Boolean(row.is_manual),
                reason: row.reason || null,
                lastNotifiedAt: row.last_notified_at || null,
                createdAt: row.created_at,
            };
        });

        return NextResponse.json({ ok: true, operationalDate, alerts });
    } catch (err: unknown) {
        return NextResponse.json(
            { error: err instanceof Error ? err.message : 'Error consultando alertas Andon' },
            { status: 500 }
        );
    }
}
