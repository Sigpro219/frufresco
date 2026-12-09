import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { verifySessionAndPermission } from '@/lib/auth';
import { PICKING_PIPELINE_STATUSES } from '@/lib/constants';

export const dynamic = 'force-dynamic';

const sanitize = (val?: string) => (val || '').trim().replace(/^["']|["']$/g, '');
const supabaseUrl = sanitize(process.env.NEXT_PUBLIC_SUPABASE_URL);
const supabaseServiceKey = sanitize(process.env.SUPABASE_SERVICE_ROLE_KEY);

export async function GET(request: Request) {
    try {
        const auth = await verifySessionAndPermission(request, 'admin.transport.view');
        if (!auth.authorized) {
            return NextResponse.json({ error: auth.error || 'Unauthorized' }, { status: 401 });
        }

        const { searchParams } = new URL(request.url);
        const date = searchParams.get('date');

        const supabase = createClient(supabaseUrl, supabaseServiceKey);

        const buildQuery = (excludePickup: boolean) => {
            let query = supabase
                .from('orders')
                .select('*, profiles:profiles(role, contact_phone, latitude, longitude, company_name, contact_name, nit, email, address_complement, logistics_data)')
                .in('status', [...PICKING_PIPELINE_STATUSES])
                .is('assigned_route_id', null);

            if (excludePickup) {
                query = query.neq('fulfillment_mode', 'warehouse_pickup');
            }
            if (date) {
                query = query.eq('delivery_date', date);
            }
            return query;
        };

        let { data, error } = await buildQuery(true);
        if (error && error.code === '42703') {
            const fallback = await buildQuery(false);
            data = fallback.data;
            error = fallback.error;
        }

        if (error) throw error;

        return NextResponse.json(data);
    } catch (error: any) {
        console.error('Error fetching admin orders:', error);
        return NextResponse.json({ error: error.message }, { status: 500 });
    }
}
