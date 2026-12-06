import { NextResponse } from 'next/server';
import { verifyStaffBearer, insertAuditLogSafe } from '@/lib/auth/verifyStaffBearer';
import { createAdminClient } from '@/lib/supabase';

export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
    try {
        const supabaseAdmin = createAdminClient();
        const auth = await verifyStaffBearer(req, supabaseAdmin);
        if (!auth.ok) {
            return NextResponse.json({ success: false, error: 'error' in auth ? auth.error : 'No autorizado' }, { status: 'status' in auth ? auth.status : 401 });
        }

        const primaryRes = await supabaseAdmin
            .from('orders')
            .select(`
                id, sequence_id, status, delivery_date, total, total_weight_kg, payment_method,
                fulfillment_mode, logistics_data, created_at,
                profiles (contact_name, company_name, contact_phone),
                order_items (id, quantity, unit, unit_price, products(name, accounting_id))
            `)
            .eq('fulfillment_mode', 'warehouse_pickup')
            .not('status', 'in', '("cancelled","rejected","delivered")')
            .order('delivery_date', { ascending: false })
            .limit(50);

        if (primaryRes.error && primaryRes.error.code === '42703') {
            return NextResponse.json({ success: true, orders: [] });
        }
        if (primaryRes.error) {
            return NextResponse.json({ success: false, error: primaryRes.error.message }, { status: 500 });
        }

        return NextResponse.json({ success: true, orders: primaryRes.data || [] });
    } catch (err: any) {
        console.error('[GET /api/hr/pickup-deliver]', err);
        return NextResponse.json({ success: false, error: err?.message || 'Error interno' }, { status: 500 });
    }
}

export async function POST(req: Request) {
    try {
        const supabaseAdmin = createAdminClient();
        const auth = await verifyStaffBearer(req, supabaseAdmin);
        if (!auth.ok) {
            return NextResponse.json({ success: false, error: 'error' in auth ? auth.error : 'No autorizado' }, { status: 'status' in auth ? auth.status : 401 });
        }

        const body = await req.json();
        const rawCode = String(body?.code || body?.orderId || '').trim();
        if (!rawCode) {
            return NextResponse.json({ success: false, error: 'Ingrese o escanee el código QR del pedido.' }, { status: 400 });
        }

        const cleanSeq = rawCode.replace(/^#?PED-/i, '').trim();
        const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(rawCode);
        const isNumeric = /^\d+$/.test(cleanSeq);

        let query = supabaseAdmin
            .from('orders')
            .select('id, sequence_id, status, fulfillment_mode, logistics_data, total, delivery_date');

        if (isUuid) {
            query = query.eq('id', rawCode);
        } else if (isNumeric) {
            query = query.eq('sequence_id', Number(cleanSeq));
        } else {
            return NextResponse.json({ success: false, error: 'Formato de código inválido.' }, { status: 400 });
        }

        const { data: order, error: findErr } = await query.maybeSingle();
        if (findErr) {
            return NextResponse.json({ success: false, error: findErr.message }, { status: 500 });
        }
        if (!order) {
            return NextResponse.json({ success: false, error: 'Pedido no encontrado.' }, { status: 404 });
        }

        const isPickup = order.fulfillment_mode === 'warehouse_pickup' || order.logistics_data?.fulfillment_mode === 'warehouse_pickup';
        if (!isPickup) {
            return NextResponse.json(
                { success: false, error: 'Este pedido está marcado para domicilio, no para recogida en bodega.' },
                { status: 400 }
            );
        }
        if (order.status === 'cancelled' || order.status === 'rejected') {
            return NextResponse.json({ success: false, error: 'El pedido está cancelado o rechazado.' }, { status: 400 });
        }
        if (order.status === 'delivered') {
            return NextResponse.json({ success: false, error: 'Este comprobante ya fue entregado previamente.' }, { status: 409 });
        }

        const { error: updErr } = await supabaseAdmin
            .from('orders')
            .update({
                status: 'delivered',
                logistics_data: {
                    ...(order.logistics_data || {}),
                    pickup_delivered_at: new Date().toISOString(),
                    pickup_delivered_by: auth.actorName,
                },
            })
            .eq('id', order.id);

        if (updErr) {
            return NextResponse.json({ success: false, error: updErr.message }, { status: 500 });
        }

        await insertAuditLogSafe(supabaseAdmin, {
            action: 'HR_WAREHOUSE_PICKUP_DELIVERED',
            module: 'HR',
            collaboratorId: auth.userId,
            collaboratorName: auth.actorName,
            details: {
                order_id: order.id,
                sequence_id: order.sequence_id,
                total_cop: order.total,
            },
        });

        return NextResponse.json({
            success: true,
            orderId: order.id,
            sequenceId: order.sequence_id,
            total: order.total,
        });
    } catch (err: any) {
        console.error('[POST /api/hr/pickup-deliver]', err);
        return NextResponse.json({ success: false, error: err?.message || 'Error interno' }, { status: 500 });
    }
}
