import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { verifySessionAndPermission } from '@/lib/auth';
import {
    LAUNCHED_OPERATIONAL_STATUSES,
    PICKING_PIPELINE_STATUSES,
} from '@/lib/constants';
import { getLaunchCutoffSettingKey } from '@/lib/orders/dispatchSnapshot';

export const dynamic = 'force-dynamic';

const sanitize = (val?: string) => (val || '').trim().replace(/^["']|["']$/g, '');
const supabaseUrl = sanitize(process.env.NEXT_PUBLIC_SUPABASE_URL);
const supabaseServiceKey = sanitize(process.env.SUPABASE_SERVICE_ROLE_KEY);

const PENDING_RELEASE_STATUSES = ['pending_approval', 'pending', 'recibido'] as const;
const DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

type ReleaseSemaphoreState = 'empty' | 'waiting_orders' | 'partial_release' | 'released' | 'sealed';

export async function GET(request: Request) {
    try {
        const auth = await verifySessionAndPermission(request, 'admin.transport.view');
        if (!auth.authorized) {
            return NextResponse.json({ error: auth.error || 'Unauthorized' }, { status: 401 });
        }

        const { searchParams } = new URL(request.url);
        const date = (searchParams.get('date') || '').trim();
        if (!DATE_REGEX.test(date)) {
            return NextResponse.json(
                { error: 'Parámetro date inválido (formato requerido YYYY-MM-DD).' },
                { status: 400 }
            );
        }

        const supabase = createClient(supabaseUrl, supabaseServiceKey);
        const allowedStatuses = [...PENDING_RELEASE_STATUSES, ...LAUNCHED_OPERATIONAL_STATUSES];

        const buildOrdersQuery = (excludePickup: boolean) => {
            let query = supabase
                .from('orders')
                .select('id, status, assigned_route_id')
                .eq('delivery_date', date)
                .in('status', allowedStatuses);

            if (excludePickup) {
                query = query.neq('fulfillment_mode', 'warehouse_pickup');
            }
            return query;
        };

        const [ordersInitial, cutoffRes] = await Promise.all([
            buildOrdersQuery(true),
            supabase
                .from('app_settings')
                .select('value')
                .eq('key', getLaunchCutoffSettingKey(date))
                .maybeSingle(),
        ]);

        let rows = ordersInitial.data;
        let ordersError = ordersInitial.error;

        if (ordersError && ordersError.code === '42703') {
            const fallback = await buildOrdersQuery(false);
            rows = fallback.data;
            ordersError = fallback.error;
        }

        if (ordersError) throw ordersError;

        const pendingSet = new Set<string>(PENDING_RELEASE_STATUSES);
        const launchedSet = new Set<string>(LAUNCHED_OPERATIONAL_STATUSES);
        const pickingSet = new Set<string>(PICKING_PIPELINE_STATUSES);

        let pendingCount = 0;
        let launchedCount = 0;
        let unroutedCount = 0;
        let routedCount = 0;

        for (const row of rows || []) {
            const status = String(row?.status || '');
            if (pendingSet.has(status)) {
                pendingCount++;
            } else if (launchedSet.has(status)) {
                launchedCount++;
                if (row?.assigned_route_id) {
                    routedCount++;
                } else if (pickingSet.has(status)) {
                    unroutedCount++;
                }
            }
        }

        const totalOperationalCount = pendingCount + launchedCount;
        let state: ReleaseSemaphoreState = 'empty';
        if (totalOperationalCount === 0) {
            state = 'empty';
        } else if (launchedCount === 0 && pendingCount > 0) {
            state = 'waiting_orders';
        } else if (launchedCount > 0 && pendingCount > 0) {
            state = 'partial_release';
        } else if (unroutedCount > 0) {
            state = 'released';
        } else {
            state = 'sealed';
        }

        let launchCutoff: { launchedAt: string; launchedByName: string } | null = null;
        if (!cutoffRes.error && cutoffRes.data?.value) {
            try {
                const rawVal = cutoffRes.data.value;
                const parsed = typeof rawVal === 'string' ? JSON.parse(rawVal) : rawVal;
                if (parsed && (parsed.launched_at || parsed.launched_by_name)) {
                    launchCutoff = {
                        launchedAt: String(parsed.launched_at || ''),
                        launchedByName: String(parsed.launched_by_name || ''),
                    };
                }
            } catch {
                launchCutoff = null;
            }
        }

        return NextResponse.json({
            date,
            state,
            pendingCount,
            launchedCount,
            unroutedCount,
            routedCount,
            totalOperationalCount,
            launchCutoff,
        });
    } catch (error: any) {
        console.error('Error fetching transport release status:', error);
        return NextResponse.json(
            { error: error?.message || 'Error al consultar estado de liberación' },
            { status: 500 }
        );
    }
}
