import { NextResponse } from 'next/server';
import { verifyB2BClientAccess } from '@/lib/b2b/b2bAuthServer';

export const revalidate = 0;

export async function GET(request: Request) {
    try {
        const { searchParams } = new URL(request.url);
        const clientId = searchParams.get('clientId');
        const branchId = searchParams.get('branchId');

        const access = await verifyB2BClientAccess(request, clientId, { branchId });
        if (!access.ok) {
            return NextResponse.json({ error: access.error, orders: [] }, { status: access.status });
        }

        const { data: orders, error } = await access.supabaseAdmin
            .from('orders')
            .select(`
                id,
                sequence_id,
                profile_id,
                created_at,
                delivery_date,
                subtotal,
                total,
                status,
                order_items(
                    id,
                    product_id,
                    quantity,
                    unit_price,
                    unit,
                    nickname,
                    variant_label,
                    selected_options,
                    products(id, accounting_id, name, name_en, unit_of_measure, weight_kg, image_url)
                )
            `)
            .in('profile_id', access.targetProfileIds)
            .neq('status', 'cancelled')
            .order('created_at', { ascending: false })
            .limit(20);

        if (error) {
            console.error('Error fetching B2B orders from API:', error);
            return NextResponse.json({ orders: [] }, { status: 500 });
        }

        return NextResponse.json({ orders: orders || [] });
    } catch (err: any) {
        console.error('Unexpected error in B2B orders API:', err);
        return NextResponse.json({ orders: [] }, { status: 500 });
    }
}
