import { NextResponse } from 'next/server';
import { z } from 'zod';
import { verifyHrPermission, insertAuditLogSafe } from '@/lib/auth/verifyStaffBearer';
import { createAdminClient } from '@/lib/supabase';
import { STOREFRONT_CRATE_PRODUCT_ID } from '@/lib/storefront/storefrontContracts';
import { parsePayrollMovementAmountCop } from '@/lib/hr/payrollEngine';
import { captureApiFailure } from '@/lib/telemetry/serverBlackBox';

export const dynamic = 'force-dynamic';

const PostPickupSchema = z.object({
    code: z.string().trim().min(1).optional(),
    orderId: z.string().uuid().optional(),
});

async function inspectOrderForPickup(
    supabaseAdmin: ReturnType<typeof createAdminClient>,
    rawCode: string
) {
    const cleanSeq = rawCode.replace(/^#?PED-/i, '').trim();
    const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(rawCode);
    const isNumeric = /^\d+$/.test(cleanSeq);

    if (!isUuid && !isNumeric) {
        return { error: 'Formato de código QR o #PED inválido.', status: 400 as const };
    }

    let query = supabaseAdmin
        .from('orders')
        .select(`
            id, sequence_id, status, delivery_date, total, subtotal, delivery_fee, total_weight_kg,
            payment_method, payment_status, fulfillment_mode, logistics_data, created_at,
            profiles (contact_name, company_name, contact_phone),
            order_items (id, product_id, quantity, unit, unit_price, variant_label, products(name, accounting_id))
        `);

    if (isUuid) {
        query = query.eq('id', rawCode);
    } else {
        query = query.eq('sequence_id', Number(cleanSeq));
    }

    const { data: order, error: findErr } = await query.maybeSingle();
    if (findErr) {
        return { error: findErr.message, status: 500 as const };
    }
    if (!order) {
        return { error: 'Pedido no encontrado.', status: 404 as const };
    }

    const foodItems = Array.isArray(order.order_items)
        ? order.order_items.filter((it: any) => it.product_id !== STOREFRONT_CRATE_PRODUCT_ID && Number(it.quantity) > 0)
        : [];

    const { data: colNMovs } = await supabaseAdmin
        .from('inventory_movements')
        .select('id, payroll_amount_cop, notes')
        .eq('reference_type', 'employee_sale')
        .eq('reference_id', order.id);

    const movementsCount = Array.isArray(colNMovs) ? colNMovs.length : 0;
    const totalChargedCop = (colNMovs || []).reduce((acc: number, m: any) => acc + parsePayrollMovementAmountCop(m), 0);
    const synced = foodItems.length === 0 || movementsCount > 0;

    return {
        order,
        columnNVerification: {
            synced,
            movementsCount,
            totalChargedCop,
            foodItemsCount: foodItems.length,
        },
    };
}

export async function GET(req: Request) {
    try {
        const supabaseAdmin = createAdminClient();
        const auth = await verifyHrPermission(req, supabaseAdmin, 'read');
        if (!auth.ok) {
            return NextResponse.json(
                { success: false, error: auth.error || 'No autorizado' },
                { status: auth.status || 401 }
            );
        }

        const { searchParams } = new URL(req.url);
        const code = String(searchParams.get('code') || '').trim();

        if (code) {
            const inspected = await inspectOrderForPickup(supabaseAdmin, code);
            if ('error' in inspected) {
                return NextResponse.json({ success: false, error: inspected.error }, { status: inspected.status });
            }
            const o = inspected.order as any;
            const collabId = o.logistics_data?.collaborator_id || null;
            let collaboratorDoc: string | null = o.logistics_data?.collaborator_document_id || null;
            if (collabId && !collaboratorDoc) {
                const { data: cRow } = await supabaseAdmin
                    .from('collaborators')
                    .select('document_id')
                    .eq('id', collabId)
                    .maybeSingle();
                collaboratorDoc = cRow?.document_id || null;
            }
            return NextResponse.json({
                success: true,
                inspection: {
                    orderId: o.id,
                    sequenceId: o.sequence_id,
                    status: o.status,
                    deliveryDate: o.delivery_date,
                    total: Number(o.total || 0),
                    paymentMethod: o.payment_method,
                    paymentStatus: o.payment_status,
                    fulfillmentMode: o.fulfillment_mode || o.logistics_data?.fulfillment_mode || 'delivery',
                    collaboratorId: collabId,
                    collaboratorName: o.logistics_data?.collaborator_name || o.profiles?.contact_name || '',
                    collaboratorDocumentId: collaboratorDoc,
                    pickupDeliveredAt: o.logistics_data?.pickup_delivered_at || null,
                    pickupDeliveredBy: o.logistics_data?.pickup_delivered_by || null,
                    items: (o.order_items || []).map((it: any) => ({
                        id: it.id,
                        productId: it.product_id,
                        accountingId: it.products?.accounting_id || null,
                        name: it.products?.name || 'Producto',
                        quantity: Number(it.quantity || 0),
                        unit: it.unit || 'Kg',
                        variantLabel: it.variant_label || null,
                        unitPrice: Number(it.unit_price || 0),
                    })),
                    columnNVerification: inspected.columnNVerification,
                },
            });
        }

        const primaryRes = await supabaseAdmin
            .from('orders')
            .select(`
                id, sequence_id, status, delivery_date, total, total_weight_kg, payment_method, payment_status,
                fulfillment_mode, logistics_data, created_at,
                profiles (contact_name, company_name, contact_phone),
                order_items (id, product_id, quantity, unit, unit_price, variant_label, products(name, accounting_id))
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
    } catch (err) {
        return captureApiFailure(err, '/api/hr/pickup-deliver', { module: 'hr/pickup-deliver' });
    }
}

export async function POST(req: Request) {
    try {
        const supabaseAdmin = createAdminClient();
        const auth = await verifyHrPermission(req, supabaseAdmin, 'operate');
        if (!auth.ok) {
            return NextResponse.json(
                { success: false, error: auth.error || 'No autorizado' },
                { status: auth.status || 401 }
            );
        }

        const body = await req.json();
        const parsed = PostPickupSchema.safeParse(body);
        const rawCode = String(parsed.success ? (parsed.data.code || parsed.data.orderId || '') : '').trim();
        if (!rawCode) {
            return NextResponse.json({ success: false, error: 'Ingrese o escanee el código QR del pedido.' }, { status: 400 });
        }

        const inspected = await inspectOrderForPickup(supabaseAdmin, rawCode);
        if ('error' in inspected) {
            return NextResponse.json({ success: false, error: inspected.error }, { status: inspected.status });
        }

        const order = inspected.order as any;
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
        if (order.payment_method !== 'payroll_deduction' || order.payment_status !== 'payroll_authorized') {
            return NextResponse.json(
                { success: false, error: 'Entrega bloqueada: el pedido no tiene autorización vigente de descuento por nómina.' },
                { status: 422 }
            );
        }
        if (!inspected.columnNVerification.synced) {
            return NextResponse.json(
                { success: false, error: 'Entrega bloqueada: los ítems del pedido no están sincronizados con Columna N (inventory_movements).' },
                { status: 422 }
            );
        }

        // Guarda atómica CAS para evitar doble entrega concurrente
        const { data: casUpdated, error: updErr } = await supabaseAdmin
            .from('orders')
            .update({
                status: 'delivered',
                logistics_data: {
                    ...(order.logistics_data || {}),
                    pickup_delivered_at: new Date().toISOString(),
                    pickup_delivered_by: auth.actorName,
                    pickup_delivered_by_id: auth.userId,
                },
            })
            .eq('id', order.id)
            .not('status', 'in', '("delivered","cancelled","rejected")')
            .select('id');

        if (updErr) {
            return NextResponse.json({ success: false, error: updErr.message }, { status: 500 });
        }
        if (!casUpdated || casUpdated.length === 0) {
            return NextResponse.json({ success: false, error: 'Este comprobante ya fue entregado previamente (CAS).' }, { status: 409 });
        }

        await insertAuditLogSafe(supabaseAdmin, {
            action: 'HR_WAREHOUSE_PICKUP_DELIVERED',
            module: 'HR',
            collaboratorId: auth.actorCollaboratorId || null,
            collaboratorName: auth.actorName || 'Staff FruFresco',
            details: {
                order_id: order.id,
                sequence_id: order.sequence_id,
                total_cop: order.total,
                column_n_movements: inspected.columnNVerification.movementsCount,
            },
        });

        return NextResponse.json({
            success: true,
            orderId: order.id,
            sequenceId: order.sequence_id,
            total: order.total,
        });
    } catch (err) {
        return captureApiFailure(err, '/api/hr/pickup-deliver', { module: 'hr/pickup-deliver' });
    }
}
