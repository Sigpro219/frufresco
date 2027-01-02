import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { insertAuditLogSafe, verifyStaffBearer } from '@/lib/auth/verifyStaffBearer';
import { hasBillingApiPermission } from '@/lib/billing/billingPaymentsService';
import { getBogotaDateString } from '@/lib/dateUtils';
import {
    extractAgreementDiscountPct,
    recalculateOrderTotalsFromItems,
    type BillingReturnLike,
    type OrderItemLike,
} from '@/lib/commercial/pqrAdjustmentEngine';
import { buildCurrentPricesSnapshot, type PreCutPriceAuditState } from '@/lib/commercial/preCutPriceAudit';
import { auditPreCutOrdersBatch } from '@/lib/commercial/preCutPriceAuditServer';

export const dynamic = 'force-dynamic';

function getSupabaseAdmin() {
    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!supabaseUrl || !serviceKey) {
        throw new Error('Faltan credenciales administrativas de Supabase en el servidor.');
    }
    return createClient(supabaseUrl, serviceKey, {
        auth: { autoRefreshToken: false, persistSession: false },
    });
}

function getBogotaTimestampIso(): string {
    // Store standard UTC ISO alongside Bogota date tag for human readability
    return new Date().toISOString();
}

/**
 * POST /api/commercial/billing/resolve-price-audit
 * Bidirectional Billing <-> Commercial workflow (Escenario 521 F10):
 *  - request_commercial_review: Stamps logistics_data.pre_cut_price_audit = 'pending_commercial'
 *  - align_to_agreement: Updates order_items.unit_price to agreement & recalculates totals via pqrAdjustmentEngine
 *  - ratify_special_price: Saves justification (>=5 chars) & approved_prices_snapshot
 */
export async function POST(req: Request) {
    try {
        const supabaseAdmin = getSupabaseAdmin();
        const auth = await verifyStaffBearer(req, supabaseAdmin);
        if (auth.ok === false) {
            return NextResponse.json({ success: false, error: auth.error }, { status: auth.status });
        }
        const canResolve = await hasBillingApiPermission(supabaseAdmin, auth.userId, auth.role, [
            'admin.commercial.billing.invoicing.operations.edit',
            'admin.commercial.agreements',
            'admin.commercial.cost-matrix',
        ]);
        if (!canResolve) {
            return NextResponse.json(
                { success: false, error: 'Acceso denegado: requiere permiso comercial o facturación.' },
                { status: 403 }
            );
        }

        const body = await req.json().catch(() => ({}));
        const action = String(body?.action || '').trim();
        const bogotaDateNow = getBogotaDateString();
        const nowIso = getBogotaTimestampIso();

        if (action === 'request_commercial_review') {
            const orderIds = Array.isArray(body?.orderIds)
                ? body.orderIds.filter((id: unknown): id is string => typeof id === 'string' && id.trim().length > 0)
                : [];
            if (orderIds.length === 0) {
                return NextResponse.json(
                    { success: false, error: 'Se requiere al menos un orderId para enviar a Comercial.' },
                    { status: 400 }
                );
            }

            const batchAudit = await auditPreCutOrdersBatch(supabaseAdmin, orderIds);
            const targetResults = batchAudit.results.filter(
                (r) =>
                    (r.semaphore === 'red' && r.blockingDiscrepancies.length > 0) ||
                    (r.semaphore === 'yellow' && r.warningDiscrepancies.length > 0)
            );

            if (targetResults.length === 0) {
                return NextResponse.json({
                    success: true,
                    updatedCount: 0,
                    message: 'No se encontraron pedidos con discrepancias bloqueantes pendientes.',
                });
            }

            const { data: existingOrders } = await supabaseAdmin
                .from('orders')
                .select('id, sequence_id, logistics_data')
                .in('id', targetResults.map((r) => r.orderId));

            const existingMap = new Map<string, any>();
            for (const o of (existingOrders || []) as any[]) {
                existingMap.set(o.id, o);
            }

            let updatedCount = 0;
            for (const res of targetResults) {
                const existing = existingMap.get(res.orderId);
                const prevLogistics =
                    existing?.logistics_data && typeof existing.logistics_data === 'object'
                        ? existing.logistics_data
                        : {};

                const auditPayload: PreCutPriceAuditState = {
                    status: 'pending_commercial',
                    discrepancies: [...res.blockingDiscrepancies, ...res.warningDiscrepancies],
                    requested_by: auth.actorName,
                    requested_at_bogota: `${bogotaDateNow} (${nowIso})`,
                };

                const { error: updErr } = await supabaseAdmin
                    .from('orders')
                    .update({
                        logistics_data: {
                            ...prevLogistics,
                            pre_cut_price_audit: auditPayload,
                        },
                    })
                    .eq('id', res.orderId);

                if (updErr) {
                    throw new Error(`Error actualizando pedido #${res.sequenceId || res.orderId}: ${updErr.message}`);
                }
                updatedCount++;
            }

            await insertAuditLogSafe(supabaseAdmin, {
                action: 'F10_REQUEST_COMMERCIAL_REVIEW',
                module: 'billing_pre_cut_audit',
                collaboratorName: auth.actorName,
                collaboratorId: auth.collaboratorId,
                details: {
                    order_ids: targetResults.map((r) => r.orderId),
                    sequences: targetResults.map((r) => r.sequenceId),
                    bogota_date: bogotaDateNow,
                },
            });

            return NextResponse.json({
                success: true,
                updatedCount,
                orderIds: targetResults.map((r) => r.orderId),
            });
        }

        if (action === 'align_to_agreement' || action === 'ratify_special_price') {
            const orderId = typeof body?.orderId === 'string' ? body.orderId.trim() : '';
            const justification = typeof body?.justification === 'string' ? body.justification.trim() : '';

            if (!orderId) {
                return NextResponse.json({ success: false, error: 'orderId es requerido.' }, { status: 400 });
            }
            if (action === 'ratify_special_price' && justification.length < 5) {
                return NextResponse.json(
                    { success: false, error: 'La justificación debe tener al menos 5 caracteres para ratificar un precio especial.' },
                    { status: 400 }
                );
            }

            // Re-run authoritative server audit for this order
            const audit = await auditPreCutOrdersBatch(supabaseAdmin, [orderId]);
            const orderAudit = audit.results[0];
            if (!orderAudit) {
                return NextResponse.json({ success: false, error: 'Pedido no encontrado.' }, { status: 404 });
            }

            const { data: orderRow, error: orderFetchErr } = await supabaseAdmin
                .from('orders')
                .select(`
                    id, sequence_id, profile_id, logistics_data, subtotal, tax, total,
                    profiles ( id, parent_id, logistics_data ),
                    order_items (
                        id, product_id, quantity, picked_quantity, unit_price, selected_options, nickname, unit,
                        products ( id, name, accounting_id, iva_rate, unit_of_measure, weight_kg )
                    ),
                    billing_returns (
                        id, order_id, product_id, quantity_returned, calculated_amount, status, source, credit_note_number, reason,
                        products:product_id ( id, name, accounting_id, iva_rate )
                    )
                `)
                .eq('id', orderId)
                .single();

            if (orderFetchErr || !orderRow) {
                return NextResponse.json({ success: false, error: 'No se pudo cargar el pedido completo.' }, { status: 404 });
            }

            const prevLogistics =
                (orderRow as any).logistics_data && typeof (orderRow as any).logistics_data === 'object'
                    ? (orderRow as any).logistics_data
                    : {};
            const prevAudit = (prevLogistics.pre_cut_price_audit || {}) as Partial<PreCutPriceAuditState>;

            const discrepanciesToResolve =
                orderAudit.blockingDiscrepancies.length > 0
                    ? orderAudit.blockingDiscrepancies
                    : orderAudit.warningDiscrepancies.length > 0
                      ? orderAudit.warningDiscrepancies
                      : Array.isArray(prevAudit.discrepancies)
                        ? prevAudit.discrepancies
                        : [];

            if (action === 'align_to_agreement') {
                // 1. Update each discrepant order_item unit_price to agreementUnitPrice
                for (const disc of discrepanciesToResolve) {
                    if (!disc.orderItemId || !(disc.agreementUnitPrice > 0)) continue;
                    const { error: itemErr } = await supabaseAdmin
                        .from('order_items')
                        .update({ unit_price: disc.agreementUnitPrice })
                        .eq('id', disc.orderItemId)
                        .eq('order_id', orderId);
                    if (itemErr) {
                        throw new Error(`Error actualizando ítem ${disc.orderItemId}: ${itemErr.message}`);
                    }
                }

                // 2. Reload fresh order_items and recalculate fiscal totals via canonical pqrAdjustmentEngine
                const { data: freshItems, error: freshErr } = await supabaseAdmin
                    .from('order_items')
                    .select(`
                        id, product_id, quantity, picked_quantity, unit_price, selected_options, nickname, unit,
                        products ( id, name, accounting_id, iva_rate, unit_of_measure, weight_kg )
                    `)
                    .eq('order_id', orderId);

                if (freshErr) {
                    throw new Error(`Error recargando ítems recalculados: ${freshErr.message}`);
                }

                const orderProf = Array.isArray((orderRow as any).profiles)
                    ? (orderRow as any).profiles[0]
                    : (orderRow as any).profiles;
                let parentProf: any = null;
                if (orderProf?.parent_id) {
                    const { data: pData } = await supabaseAdmin
                        .from('profiles')
                        .select('id, logistics_data')
                        .eq('id', orderProf.parent_id)
                        .maybeSingle();
                    parentProf = pData;
                }

                const agreementDiscountPct = extractAgreementDiscountPct(
                    prevLogistics,
                    orderProf,
                    parentProf
                );

                const mappedItems: OrderItemLike[] = ((freshItems || []) as any[]).map((it) => {
                    const rawProduct = Array.isArray(it.products) ? it.products[0] : it.products;
                    const effectiveQty =
                        it.selected_options?._charge_overweight === true &&
                        Number(it.picked_quantity) > Number(it.quantity)
                            ? Number(it.picked_quantity)
                            : Number(it.quantity || 0);
                    return {
                        id: it.id,
                        product_id: it.product_id,
                        product_name: it.nickname || rawProduct?.name || 'Producto',
                        quantity: effectiveQty,
                        picked_quantity: it.picked_quantity,
                        selected_options: it.selected_options,
                        unit_price: it.unit_price,
                        unit: it.unit,
                        products: rawProduct,
                    };
                });

                const mappedReturns: BillingReturnLike[] = (((orderRow as any).billing_returns || []) as any[]).map(
                    (r) => ({
                        ...r,
                        products: Array.isArray(r.products) ? r.products[0] : r.products,
                    })
                );

                const summary = recalculateOrderTotalsFromItems(
                    mappedItems,
                    mappedReturns,
                    agreementDiscountPct
                );

                const approvedSnapshot = buildCurrentPricesSnapshot(freshItems || []);
                const nextAuditState: PreCutPriceAuditState = {
                    status: 'aligned_to_agreement',
                    discrepancies: discrepanciesToResolve,
                    approved_prices_snapshot: approvedSnapshot,
                    action: 'align_to_agreement',
                    justification: justification || 'Alineado al acuerdo vigente por Comercial',
                    requested_by: prevAudit.requested_by || null,
                    requested_at_bogota: prevAudit.requested_at_bogota || null,
                    resolved_by: auth.actorName,
                    resolved_at_bogota: `${bogotaDateNow} (${nowIso})`,
                };

                const { error: orderUpdErr } = await supabaseAdmin
                    .from('orders')
                    .update({
                        subtotal: summary.subtotal,
                        tax: summary.tax,
                        total: summary.total,
                        logistics_data: {
                            ...prevLogistics,
                            pre_cut_price_audit: nextAuditState,
                        },
                    })
                    .eq('id', orderId);

                if (orderUpdErr) {
                    throw new Error(`Error actualizando totales del pedido: ${orderUpdErr.message}`);
                }

                await insertAuditLogSafe(supabaseAdmin, {
                    action: 'F10_ALIGN_TO_AGREEMENT',
                    module: 'commercial_price_audit',
                    collaboratorName: auth.actorName,
                    collaboratorId: auth.collaboratorId,
                    details: {
                        order_id: orderId,
                        sequence_id: (orderRow as any).sequence_id,
                        old_total: (orderRow as any).total,
                        new_total: summary.total,
                        new_subtotal: summary.subtotal,
                        new_tax: summary.tax,
                        discrepancies_count: discrepanciesToResolve.length,
                        bogota_date: bogotaDateNow,
                    },
                });

                return NextResponse.json({
                    success: true,
                    action: 'align_to_agreement',
                    orderId,
                    newTotals: {
                        subtotal: summary.subtotal,
                        tax: summary.tax,
                        total: summary.total,
                    },
                    preCutPriceAudit: nextAuditState,
                });
            }

            // action === 'ratify_special_price'
            const currentItems = ((orderRow as any).order_items || []) as Array<{ id: string; unit_price: number | null }>;
            const approvedSnapshot = buildCurrentPricesSnapshot(currentItems);

            const nextAuditState: PreCutPriceAuditState = {
                status: 'approved_by_commercial',
                discrepancies: discrepanciesToResolve,
                approved_prices_snapshot: approvedSnapshot,
                action: 'ratify_special_price',
                justification,
                requested_by: prevAudit.requested_by || null,
                requested_at_bogota: prevAudit.requested_at_bogota || null,
                resolved_by: auth.actorName,
                resolved_at_bogota: `${bogotaDateNow} (${nowIso})`,
            };

            const { error: ratifyErr } = await supabaseAdmin
                .from('orders')
                .update({
                    logistics_data: {
                        ...prevLogistics,
                        pre_cut_price_audit: nextAuditState,
                    },
                })
                .eq('id', orderId);

            if (ratifyErr) {
                throw new Error(`Error ratificando precio especial: ${ratifyErr.message}`);
            }

            await insertAuditLogSafe(supabaseAdmin, {
                action: 'F10_RATIFY_SPECIAL_PRICE',
                module: 'commercial_price_audit',
                collaboratorName: auth.actorName,
                collaboratorId: auth.collaboratorId,
                details: {
                    order_id: orderId,
                    sequence_id: (orderRow as any).sequence_id,
                    justification,
                    discrepancies_count: discrepanciesToResolve.length,
                    bogota_date: bogotaDateNow,
                },
            });

            return NextResponse.json({
                success: true,
                action: 'ratify_special_price',
                orderId,
                preCutPriceAudit: nextAuditState,
            });
        }

        if (action === 'confirm_remission_price') {
            const orderIds = Array.isArray(body?.orderIds)
                ? body.orderIds.filter((id: unknown): id is string => typeof id === 'string' && id.trim().length > 0)
                : [];
            if (orderIds.length === 0) {
                return NextResponse.json(
                    { success: false, error: 'Se requiere al menos un orderId para confirmar precio de remisión.' },
                    { status: 400 }
                );
            }

            const batchAudit = await auditPreCutOrdersBatch(supabaseAdmin, orderIds);
            const hasRedBlocking = batchAudit.results.some(
                (r) => r.semaphore === 'red' && r.blockingDiscrepancies.length > 0
            );
            if (hasRedBlocking) {
                return NextResponse.json(
                    {
                        success: false,
                        error: 'No se puede confirmar precio de remisión en pedidos con error tarifario previo al acuerdo (Rojo).',
                    },
                    { status: 409 }
                );
            }

            const yellowResults = batchAudit.results.filter(
                (r) => r.semaphore === 'yellow' && r.warningDiscrepancies.length > 0
            );
            if (yellowResults.length === 0) {
                return NextResponse.json({
                    success: true,
                    updatedCount: 0,
                    orderIds: [],
                });
            }

            const targetIds = yellowResults.map((r) => r.orderId);
            const { data: existingOrders, error: fetchErr } = await supabaseAdmin
                .from('orders')
                .select('id, sequence_id, logistics_data, order_items ( id, unit_price )')
                .in('id', targetIds);
            if (fetchErr) {
                throw new Error(`Error cargando pedidos para confirmar precio de remisión: ${fetchErr.message}`);
            }

            const existingMap = new Map<string, any>();
            for (const o of (existingOrders || []) as any[]) {
                existingMap.set(o.id, o);
            }

            let updatedCount = 0;
            for (const res of yellowResults) {
                const existing = existingMap.get(res.orderId);
                if (!existing) continue;
                const prevLogistics =
                    existing.logistics_data && typeof existing.logistics_data === 'object'
                        ? existing.logistics_data
                        : {};
                const approvedPricesSnapshot = buildCurrentPricesSnapshot(
                    Array.isArray(existing.order_items) ? existing.order_items : []
                );
                const nextAuditState: PreCutPriceAuditState = {
                    status: 'approved_by_commercial',
                    action: 'confirm_remission_price',
                    discrepancies: res.warningDiscrepancies,
                    approved_prices_snapshot: approvedPricesSnapshot,
                    justification: 'Confirmado por Facturación: acuerdo modificado después de crear la remisión',
                    resolved_by: auth.actorName,
                    resolved_at_bogota: `${bogotaDateNow} (${nowIso})`,
                };

                const { error: updErr } = await supabaseAdmin
                    .from('orders')
                    .update({
                        logistics_data: {
                            ...prevLogistics,
                            pre_cut_price_audit: nextAuditState,
                        },
                    })
                    .eq('id', res.orderId);
                if (updErr) {
                    throw new Error(`Error confirmando pedido #${res.sequenceId || res.orderId}: ${updErr.message}`);
                }
                updatedCount++;
            }

            await insertAuditLogSafe(supabaseAdmin, {
                action: 'F10_BILLING_CONFIRM_REMISSION_PRICE',
                module: 'billing_pre_cut_audit',
                collaboratorName: auth.actorName,
                collaboratorId: auth.collaboratorId,
                details: {
                    order_ids: targetIds,
                    updated_count: updatedCount,
                    bogota_date: bogotaDateNow,
                },
            });

            return NextResponse.json({
                success: true,
                updatedCount,
                orderIds: targetIds,
            });
        }

        return NextResponse.json(
            { success: false, error: `Acción no soportada: ${action}` },
            { status: 400 }
        );
    } catch (err: any) {
        console.error('[F10 resolve-price-audit] Error:', err);
        return NextResponse.json(
            { success: false, error: err?.message || 'Error interno resolviendo auditoría pre-corte.' },
            { status: 500 }
        );
    }
}
