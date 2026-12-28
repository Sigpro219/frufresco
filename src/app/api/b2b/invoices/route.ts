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
            return NextResponse.json({ error: access.error, invoices: [] }, { status: access.status });
        }

        const { data: orders, error } = await access.supabaseAdmin
            .from('orders')
            .select(`
                *,
                profile:profiles(company_name, nit, address),
                order_items(
                    id,
                    product_id,
                    quantity,
                    unit_price,
                    unit,
                    nickname,
                    products(id, accounting_id, name, name_en, unit_of_measure)
                )
            `)
            .in('profile_id', access.targetProfileIds)
            .neq('status', 'cancelled')
            .order('created_at', { ascending: false })
            .limit(30);

        if (error) {
            console.error('Error fetching B2B invoices:', error);
            return NextResponse.json({ error: error.message }, { status: 500 });
        }

        return NextResponse.json({ invoices: orders || [] });
    } catch (err: any) {
        console.error('B2B Invoices API exception:', err);
        return NextResponse.json({ error: err.message }, { status: 500 });
    }
}
