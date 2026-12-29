import { NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase';
import { verifyAuthenticatedRequest } from '@/lib/auth/verifyStaffBearer';
import { captureApiFailure } from '@/lib/telemetry/serverBlackBox';

export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
    try {
        const supabaseAdmin = createAdminClient();
        const auth = await verifyAuthenticatedRequest(req, supabaseAdmin);
        if (!auth.ok || !auth.userId) {
            return NextResponse.json(
                { error: auth.error || 'Sesión requerida' },
                { status: auth.status || 401 }
            );
        }

        const { searchParams } = new URL(req.url);
        const orderId = String(searchParams.get('orderId') || '').trim();
        const uuidRe = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
        if (!uuidRe.test(orderId)) {
            return NextResponse.json({ error: 'orderId inválido' }, { status: 400 });
        }

        const [{ data: order, error: ordErr }, { data: profile }] = await Promise.all([
            supabaseAdmin
                .from('orders')
                .select('id, sequence_id, profile_id, fulfillment_mode, payment_method, payment_status, delivery_date, total, logistics_data, order_items(id)')
                .eq('id', orderId)
                .maybeSingle(),
            supabaseAdmin
                .from('profiles')
                .select('collaborator_id, contact_name')
                .eq('id', auth.userId)
                .maybeSingle(),
        ]);

        if (ordErr) {
            return NextResponse.json({ error: ordErr.message }, { status: 500 });
        }
        if (!order) {
            return NextResponse.json({ error: 'Pedido no encontrado' }, { status: 404 });
        }

        const orderCollabId = order.logistics_data?.collaborator_id || null;
        const ownsOrder =
            order.profile_id === auth.userId ||
            (Boolean(profile?.collaborator_id) && orderCollabId === profile?.collaborator_id);

        if (!ownsOrder && !auth.isStaff) {
            return NextResponse.json({ error: 'No autorizado para ver este comprobante' }, { status: 403 });
        }

        return NextResponse.json({
            orderId: order.id,
            sequenceId: order.sequence_id || null,
            fulfillmentMode: order.fulfillment_mode || order.logistics_data?.fulfillment_mode || 'delivery',
            paymentMethod: order.payment_method,
            paymentStatus: order.payment_status,
            deliveryDate: order.delivery_date,
            total: Number(order.total || 0),
            collaboratorName: order.logistics_data?.collaborator_name || profile?.contact_name || '',
            itemsCount: Array.isArray(order.order_items) ? order.order_items.length : 0,
        });
    } catch (err) {
        return captureApiFailure(err, '/api/checkout/pickup-voucher', { module: 'checkout' });
    }
}
