import { NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase';
import { verifyStaffBearer, insertAuditLogSafe } from '@/lib/auth/verifyStaffBearer';
import {
    buildOrderDispatchSnapshot,
    extractDispatchSnapshot,
    getLaunchCutoffSettingKey,
    OperationalLaunchCutoff,
    SnapshotSourceItem,
} from '@/lib/orders/dispatchSnapshot';

const DATE_ONLY_REGEX = /^\d{4}-\d{2}-\d{2}$/;

interface LaunchFreezeRequestBody {
    orderIds?: unknown;
    deliveryDate?: unknown;
    reason?: unknown;
}

interface FreezeOrderRow {
    id: string;
    sequence_id: number | null;
    created_at: string | null;
    delivery_date: string | null;
    total: number | null;
    subtotal: number | null;
    tax: number | null;
    total_weight_kg: number | null;
    logistics_data: Record<string, unknown> | null;
    order_items?: SnapshotSourceItem[] | null;
}

export async function POST(req: Request) {
    try {
        const body = (await req.json().catch(() => null)) as LaunchFreezeRequestBody | null;
        if (!body || !Array.isArray(body.orderIds)) {
            return NextResponse.json(
                { success: false, error: 'orderIds (string[]) es requerido' },
                { status: 400 }
            );
        }

        const orderIds = Array.from(
            new Set(
                body.orderIds
                    .map((id) => (typeof id === 'string' ? id.trim() : ''))
                    .filter(Boolean)
            )
        );

        if (orderIds.length === 0) {
            return NextResponse.json(
                { success: false, error: 'orderIds no puede estar vacío' },
                { status: 400 }
            );
        }

        const reason: 'launch_operation' | 'contingency_print' =
            body.reason === 'contingency_print' ? 'contingency_print' : 'launch_operation';

        const supabaseAdmin = createAdminClient();
        const auth = await verifyStaffBearer(req, supabaseAdmin);
        if (!auth.ok) {
            return NextResponse.json(
                { success: false, error: 'error' in auth ? auth.error : 'No autorizado' },
                { status: 'status' in auth ? auth.status : 401 }
            );
        }

        const { data: ordersData, error: ordersErr } = await supabaseAdmin
            .from('orders')
            .select(
                `
                id, sequence_id, created_at, delivery_date, total, subtotal, tax, total_weight_kg, logistics_data,
                order_items (id, product_id, quantity, unit, unit_price, variant_label, nickname, selected_options)
                `
            )
            .in('id', orderIds)
            .neq('status', 'cancelled')
            .returns<FreezeOrderRow[]>();

        if (ordersErr) {
            return NextResponse.json(
                { success: false, error: `Error consultando pedidos para congelación: ${ordersErr.message}` },
                { status: 500 }
            );
        }

        const orders = ordersData || [];
        const nowIso = new Date().toISOString();
        let frozenCount = 0;
        let skippedCount = 0;
        const ordersByDate = new Map<string, string[]>();

        for (const order of orders) {
            const dDate = typeof order.delivery_date === 'string' ? order.delivery_date.trim() : '';
            if (DATE_ONLY_REGEX.test(dDate)) {
                const list = ordersByDate.get(dDate) || [];
                list.push(order.id);
                ordersByDate.set(dDate, list);
            }

            const existingSnapshot = extractDispatchSnapshot(order.logistics_data, order.created_at);
            if (existingSnapshot) {
                skippedCount += 1;
                continue;
            }

            const items = Array.isArray(order.order_items) ? order.order_items : [];
            const snapshot = buildOrderDispatchSnapshot(
                order,
                items,
                { id: auth.userId, name: auth.actorName },
                reason,
                nowIso
            );

            const nextLogisticsData: Record<string, unknown> = {
                ...(order.logistics_data || {}),
                dispatch_snapshot: snapshot,
            };

            const { error: updErr } = await supabaseAdmin
                .from('orders')
                .update({ logistics_data: nextLogisticsData })
                .eq('id', order.id);

            if (updErr) {
                return NextResponse.json(
                    { success: false, error: `Error sellando dispatch_snapshot en pedido #${order.sequence_id || order.id}: ${updErr.message}` },
                    { status: 500 }
                );
            }

            frozenCount += 1;
        }

        const cutoffDates: string[] = [];
        if (reason === 'launch_operation') {
            const fallbackDate =
                typeof body.deliveryDate === 'string' && DATE_ONLY_REGEX.test(body.deliveryDate.trim())
                    ? body.deliveryDate.trim()
                    : null;

            if (orders.length > 0 && ordersByDate.size === 0 && fallbackDate) {
                ordersByDate.set(fallbackDate, orders.map((o) => o.id));
            }

            for (const [deliveryDate, dateOrderIds] of ordersByDate.entries()) {
                const cutoffPayload: OperationalLaunchCutoff = {
                    delivery_date: deliveryDate,
                    launched_at: nowIso,
                    launched_by_id: auth.userId,
                    launched_by_name: auth.actorName,
                    order_count: dateOrderIds.length,
                    order_ids: dateOrderIds,
                };

                const { error: cutoffErr } = await supabaseAdmin
                    .from('app_settings')
                    .upsert(
                        {
                            key: getLaunchCutoffSettingKey(deliveryDate),
                            value: JSON.stringify(cutoffPayload),
                        },
                        { onConflict: 'key', ignoreDuplicates: true }
                    );

                if (cutoffErr) {
                    return NextResponse.json(
                        { success: false, error: `Error sellando operational_launch_cutoff (${deliveryDate}): ${cutoffErr.message}` },
                        { status: 500 }
                    );
                }

                cutoffDates.push(deliveryDate);
            }
        }

        await insertAuditLogSafe(supabaseAdmin, {
            action: reason === 'launch_operation' ? 'LAUNCH_OPERATION_FREEZE' : 'CONTINGENCY_PRINT_FREEZE',
            module: 'ORDERS',
            collaboratorId: auth.userId,
            collaboratorName: auth.actorName,
            details: {
                reason,
                requested_count: orderIds.length,
                frozen_count: frozenCount,
                skipped_count: skippedCount,
                cutoff_dates: cutoffDates,
                frozen_at: nowIso,
            },
        });

        return NextResponse.json({
            success: true,
            frozenCount,
            skippedCount,
            cutoffDates,
        });
    } catch (err: unknown) {
        const message = err instanceof Error ? err.message : 'Error interno en launch-freeze';
        console.error('[POST /api/orders/launch-freeze] Error:', err);
        return NextResponse.json({ success: false, error: message }, { status: 500 });
    }
}
