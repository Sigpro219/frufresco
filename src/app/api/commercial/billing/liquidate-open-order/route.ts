import { NextRequest, NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase';
import { GENERAL_INSTITUCIONAL_ID } from '@/lib/pricingUtils';
import { getOrderReplacementInfo } from '@/lib/orderUtils';
import { formatBogotaDate } from '@/lib/dateUtils';
import { verifyStaffRequest } from '@/lib/auth/verifyStaffBearer';
import { hasBillingApiPermission } from '@/lib/billing/billingPaymentsService';

export const dynamic = 'force-dynamic';

/**
 * Endpoint: Liquidación de Precios a Costo Vigente para Pedidos sobre Lista Abierta a Consumo ($0 COP)
 * Recibe: { orderIds: string[] } | { orderId: string }
 * Actualiza los ítems con unit_price === 0 al costo activo de commercial_cost_matrix (o modelo General Institucional)
 * y recalcula subtotal, impuestos y total de las órdenes.
 */
export async function POST(req: NextRequest) {
    try {
        const supabaseAdmin = createAdminClient();
        const auth = await verifyStaffRequest(req, supabaseAdmin);
        if (!auth.ok) {
            return NextResponse.json({ error: auth.error }, { status: auth.status });
        }
        const canLiquidate = await hasBillingApiPermission(supabaseAdmin, auth.userId, auth.role, [
            'admin.commercial.billing.invoicing.operations.edit',
            'admin.commercial.agreements',
            'admin.commercial.cost-matrix',
        ]);
        if (!canLiquidate) {
            return NextResponse.json({ error: 'Acceso denegado: requiere permiso comercial o facturación.' }, { status: 403 });
        }

        const body = await req.json();
        const orderIds: string[] = body.orderIds || (body.orderId ? [body.orderId] : []);

        if (!orderIds || orderIds.length === 0) {
            return NextResponse.json({ error: 'Debes proporcionar al menos un ID de pedido para liquidar.' }, { status: 400 });
        }

        // 1. Cargar matriz de costos comerciales activa
        const { data: costMatrixData, error: costErr } = await supabaseAdmin
            .from('commercial_cost_matrix')
            .select('product_id, manual_cost')
            .eq('is_active', true);
        if (costErr) return NextResponse.json({ error: costErr.message }, { status: 500 });

        const costMap: Record<string, number> = {};
        (costMatrixData || []).forEach(r => {
            if (r.manual_cost !== null && Number(r.manual_cost) > 0) {
                costMap[r.product_id] = Number(r.manual_cost);
            }
        });

        // 2. Cargar precios del modelo general institucional como fallback secundario
        const { data: genPricesData, error: genErr } = await supabaseAdmin
            .from('pricing_model_prices')
            .select('product_id, price')
            .eq('model_id', GENERAL_INSTITUCIONAL_ID);
        if (genErr) return NextResponse.json({ error: genErr.message }, { status: 500 });

        const genPricesMap: Record<string, number> = {};
        (genPricesData || []).forEach(r => {
            if (r.price !== null && Number(r.price) > 0) {
                genPricesMap[r.product_id] = Number(r.price);
            }
        });

        let totalUpdatedOrders = 0;
        let totalUpdatedItems = 0;

        let skippedUnpricedCommercial = 0;

        for (const orderId of orderIds) {
            const { data: ordHeader, error: ordHdrErr } = await supabaseAdmin
                .from('orders')
                .select('id, admin_notes, logistics_data, origin_source')
                .eq('id', orderId)
                .maybeSingle();
            if (ordHdrErr) throw ordHdrErr;

            // Poka-Yoke: Jamás liquidar precios comerciales a Pedidos Hijos de Reposición por Calidad ($0 COP)
            if (
                ordHeader?.origin_source === 'customer_service' ||
                getOrderReplacementInfo(ordHeader).isReplacement
            ) {
                continue;
            }

            const notesUpper = (ordHeader?.admin_notes || '').toUpperCase();
            if (
                notesUpper.includes('DESPACHADO SIN PRECIO') ||
                notesUpper.includes('SE DESPACHÓ SIN PRECIO') ||
                notesUpper.includes('FUERA DE ACUERDO') ||
                Boolean(ordHeader?.logistics_data?.is_off_agreement_split)
            ) {
                skippedUnpricedCommercial++;
                continue;
            }

            // Cargar order_items con datos de producto
            const { data: items, error: itemsErr } = await supabaseAdmin
                .from('order_items')
                .select('id, product_id, quantity, unit_price, products:product_id (id, name, iva_rate)')
                .eq('order_id', orderId);

            if (itemsErr) throw itemsErr;
            if (!items || items.length === 0) {
                continue;
            }

            let orderSubtotal = 0;
            let orderTax = 0;
            let orderModified = false;

            for (const item of items) {
                const prod = (item.products as { iva_rate?: number | null } | null) || {};
                let currentPrice = Number(item.unit_price) || 0;
                const qty = Number(item.quantity) || 0;
                const ivaRate = Number(prod.iva_rate) || 0;

                // Si el ítem tiene precio 0, liquidar al costo base o precio vigente
                if (currentPrice === 0 && item.product_id) {
                    const activeCost = costMap[item.product_id] || genPricesMap[item.product_id] || 0;
                    if (activeCost > 0) {
                        currentPrice = activeCost;
                        // Actualizar order_item en BD
                        const { error: updItemErr } = await supabaseAdmin
                            .from('order_items')
                            .update({ unit_price: currentPrice })
                            .eq('id', item.id);
                        if (updItemErr) throw updItemErr;

                        orderModified = true;
                        totalUpdatedItems++;
                    }
                }

                const lineSubtotal = currentPrice * qty;
                const lineTax = lineSubtotal * (ivaRate / 100);
                orderSubtotal += lineSubtotal;
                orderTax += lineTax;
            }

            if (orderModified) {
                const orderTotal = orderSubtotal + orderTax;
                const nowStr = formatBogotaDate(new Date(), { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
                
                // Actualizar totales de la orden
                const { data: currentOrder, error: curOrdErr } = await supabaseAdmin
                    .from('orders')
                    .select('admin_notes')
                    .eq('id', orderId)
                    .single();
                if (curOrdErr) throw curOrdErr;

                let updatedNotes = currentOrder?.admin_notes || '';
                const liquidationTag = `[LIQUIDADO A COSTO VIGENTE: ${nowStr}]`;
                if (!updatedNotes.includes(liquidationTag)) {
                    updatedNotes = `${liquidationTag}\n${updatedNotes}`.trim();
                }

                const { error: updOrderErr } = await supabaseAdmin
                    .from('orders')
                    .update({
                        subtotal: orderSubtotal,
                        tax: orderTax,
                        total: orderTotal,
                        admin_notes: updatedNotes
                    })
                    .eq('id', orderId);
                if (updOrderErr) throw updOrderErr;

                totalUpdatedOrders++;
            }
        }

        return NextResponse.json({
            success: true,
            message: `Liquidación completada: ${totalUpdatedOrders} pedido(s) y ${totalUpdatedItems} ítem(s) actualizados a costo vigente.`,
            updatedOrdersCount: totalUpdatedOrders,
            updatedItemsCount: totalUpdatedItems
        });
    } catch (err: unknown) {
        console.error('Error liquidating open orders:', err);
        const msg = err instanceof Error ? err.message : 'Error interno al liquidar pedidos.';
        return NextResponse.json({ error: msg }, { status: 500 });
    }
}
