import { NextResponse } from 'next/server';
import { reportServerErrorToBlackBox } from '@/lib/telemetry/serverBlackBox';
import { verifyB2BClientAccess } from '@/lib/b2b/b2bAuthServer';
import { resolveAgreementPricingServer } from '@/lib/orders/resolveAgreementPricingServer';
import { computeLineWeightKg, isDiscreteUnitName } from '@/lib/orders/unitConversionEngine';
import { getBogotaDateString } from '@/lib/dateUtils';
import { getFriendlyOrderId } from '@/lib/orderUtils';
import {
    getLaunchCutoffSettingKey,
    PENDING_RELEASE_STATUSES,
} from '@/lib/orders/dispatchSnapshot';
import { getSplitParentOrderId } from '@/lib/orders/splitParentHelper';
import { rebalanceStagingSpacesForDates } from '@/lib/server/rebalanceStagingSpacesServer';
import {
    buildB2BLineKey,
    computeB2BOrderEditDiff,
    evaluateB2BSelfServiceEditability,
    formatEditWindowDeadlineLabel,
    isOperationalLaunchCutoffActive,
    parseB2BCutoffHour,
    type B2BEditHistoryEntry,
} from '@/lib/b2b/b2bSelfServiceEditGuard';
import {
    calculateStandardMinDeliveryDate,
    isValidDeliveryDate,
    parseStoreVacationConfig,
    resolveEffectiveStoreStatus,
} from '@/lib/colombianHolidays';
import {
    fetchNicknamesMap,
    lookupNicknameException,
    resolveEffectiveSelectedOptions,
} from '@/lib/procurement/nicknameOptions';

export const dynamic = 'force-dynamic';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE_ONLY_REGEX = /^\d{4}-\d{2}-\d{2}$/;

interface B2BOrderPatchItem {
    product_id: string;
    quantity: number;
    unit?: string;
    variant_label?: string | null;
    selected_options?: Record<string, string> | null;
}

export async function PATCH(
    request: Request,
    context: { params: Promise<{ id: string }> }
) {
    try {
        const { id } = await context.params;
        if (!id || !UUID_REGEX.test(id)) {
            return NextResponse.json({ error: 'ID de pedido inválido' }, { status: 400 });
        }

        const body = await request.json();
        const clientId = String(body.clientId || '').trim();
        const branchId = body.branchId ? String(body.branchId).trim() : null;
        const nextDeliveryDate = String(body.deliveryDate || '').trim();
        const rawItems: B2BOrderPatchItem[] = Array.isArray(body.items) ? body.items : [];

        const access = await verifyB2BClientAccess(request, clientId, {
            branchId,
            requireOrderPermission: true,
        });
        if (!access.ok) {
            return NextResponse.json({ error: access.error }, { status: access.status });
        }
        if (access.isStaffInspector) {
            return NextResponse.json({ error: 'Modo Inspector: solo lectura.' }, { status: 403 });
        }

        const items = rawItems.filter((it) => it && it.product_id && Number(it.quantity) > 0);
        if (!DATE_ONLY_REGEX.test(nextDeliveryDate) || items.length === 0) {
            return NextResponse.json(
                { error: 'Debes indicar una fecha de entrega válida (YYYY-MM-DD) y al menos un producto.' },
                { status: 400 }
            );
        }

        const supabaseAdmin = access.supabaseAdmin;

        // 1. Leer orden viva + ítems actuales + perfil
        const { data: order, error: orderErr } = await supabaseAdmin
            .from('orders')
            .select(
                'id, sequence_id, profile_id, status, origin_source, delivery_date, invoice_id, billing_cut_id, assigned_route_id, payment_method, payment_status, subtotal, total, total_weight_kg, shipping_address, logistics_data, created_at'
            )
            .eq('id', id)
            .maybeSingle();

        if (orderErr) {
            return NextResponse.json({ error: orderErr.message }, { status: 500 });
        }
        if (!order) {
            return NextResponse.json({ error: 'Pedido no encontrado' }, { status: 404 });
        }
        if (order.profile_id !== access.effectiveProfileId) {
            return NextResponse.json(
                { error: 'No tienes autorización para modificar este pedido.' },
                { status: 403 }
            );
        }

        const todayBogota = getBogotaDateString();
        const existingDeliveryDate =
            order.delivery_date && DATE_ONLY_REGEX.test(String(order.delivery_date).trim())
                ? String(order.delivery_date).trim()
                : getBogotaDateString(order.created_at);
        const friendlyId = getFriendlyOrderId(order);

        const existingLaunchKey = getLaunchCutoffSettingKey(existingDeliveryDate);
        const nextLaunchKey = getLaunchCutoffSettingKey(nextDeliveryDate);
        const productIds = Array.from(new Set(items.map((i) => i.product_id)));

        const [
            { data: currentItemsRows },
            { data: targetProfile },
            { data: productsData },
            { data: settingsRows },
            { data: splitCandidates },
        ] = await Promise.all([
            supabaseAdmin
                .from('order_items')
                .select('id, product_id, quantity, unit, unit_price, variant_label, selected_options')
                .eq('order_id', id),
            supabaseAdmin
                .from('profiles')
                .select('id, parent_id, company_name, contact_name')
                .eq('id', access.effectiveProfileId)
                .maybeSingle(),
            supabaseAdmin
                .from('products')
                .select('id, accounting_id, name, unit_of_measure, weight_kg, is_active')
                .in('id', productIds),
            supabaseAdmin
                .from('app_settings')
                .select('key, value')
                .in('key', [
                    'enable_cutoff_rules',
                    'cutoff_hour_public',
                    'allow_sunday_deliveries',
                    'allow_holiday_deliveries',
                    'store_status',
                    'store_vacation_config',
                    'scarcity_locked_skus',
                    existingLaunchKey,
                    nextLaunchKey,
                ]),
            supabaseAdmin
                .from('orders')
                .select('id, logistics_data')
                .in('profile_id', access.targetProfileIds)
                .neq('status', 'cancelled')
                .eq('logistics_data->>is_off_agreement_split', 'true'),
        ]);

        const settingsMap: Record<string, string> = {};
        (settingsRows || []).forEach((r: any) => {
            settingsMap[r.key] = r.value;
        });

        const vacationConfig = parseStoreVacationConfig(settingsMap.store_vacation_config);
        const { effectiveStatus } = resolveEffectiveStoreStatus(
            settingsMap.store_status,
            vacationConfig,
            todayBogota
        );
        const cutoffEnabled = settingsMap.enable_cutoff_rules !== 'false';
        const cutoffHour = parseB2BCutoffHour(settingsMap.cutoff_hour_public);
        const allowSundays = settingsMap.allow_sunday_deliveries === 'true';
        const allowHolidays = settingsMap.allow_holiday_deliveries === 'true';
        const minDeliveryDate = calculateStandardMinDeliveryDate(
            cutoffEnabled,
            cutoffHour,
            allowSundays,
            allowHolidays,
            vacationConfig
        );

        const hasExistingLaunchCutoff = isOperationalLaunchCutoffActive(settingsMap[existingLaunchKey]);
        const hasNextLaunchCutoff = isOperationalLaunchCutoffActive(settingsMap[nextLaunchKey]);
        const hasLinkedSplitOrder = (splitCandidates || []).some(
            (cand: any) => cand.id !== id && getSplitParentOrderId(cand.logistics_data) === id
        );

        const editMeta = evaluateB2BSelfServiceEditability(order, {
            canOrder: true,
            isStaffInspector: access.isStaffInspector,
            todayBogota,
            minDeliveryDate,
            cutoffEnabled,
            cutoffHour,
            allowSundays,
            allowHolidays,
            vacationConfig,
            hasOperationalLaunchCutoff: hasExistingLaunchCutoff,
            hasLinkedSplitOrder,
        });

        if (!editMeta.canEdit) {
            return NextResponse.json(
                {
                    error: editMeta.lockReasonMessage || 'Este pedido ya no admite cambios en línea.',
                    code: editMeta.lockReasonCode,
                    isLocked: true,
                    friendlyId,
                    deliveryDate: existingDeliveryDate,
                },
                { status: 409 }
            );
        }

        if (effectiveStatus === 'closed') {
            return NextResponse.json(
                {
                    error: 'La operación está temporalmente pausada. Intenta nuevamente cuando reabra la tienda.',
                    code: 'STORE_CLOSED',
                },
                { status: 422 }
            );
        }

        // 2. Validar productos, cantidades discretas y escasez incremental
        const prodMap = new Map<string, any>();
        (productsData || []).forEach((p: any) => prodMap.set(p.id, p));

        const prevQtyByProduct = new Map<string, number>();
        const prevItemByLineKey = new Map<string, any>();
        for (const prev of currentItemsRows || []) {
            prevQtyByProduct.set(
                prev.product_id,
                (prevQtyByProduct.get(prev.product_id) || 0) + Number(prev.quantity || 0)
            );
            const lk = buildB2BLineKey(prev.product_id, prev.variant_label);
            if (!prevItemByLineKey.has(lk)) {
                prevItemByLineKey.set(lk, prev);
            }
        }

        let scarcityMap: Record<string, any> = {};
        if (settingsMap.scarcity_locked_skus) {
            try {
                const parsed = JSON.parse(settingsMap.scarcity_locked_skus);
                if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
                    scarcityMap = parsed;
                }
            } catch {
                scarcityMap = {};
            }
        }

        const nextQtyByProduct = new Map<string, number>();
        for (const item of items) {
            const prod = prodMap.get(item.product_id);
            if (!prod || prod.is_active === false) {
                return NextResponse.json(
                    {
                        error: `El producto ${item.product_id} no existe o está inactivo.`,
                        code: 'INVALID_PRODUCT',
                    },
                    { status: 422 }
                );
            }
            const qty = Number(item.quantity);
            const unit = item.unit || prod.unit_of_measure || 'Kg';
            if (isDiscreteUnitName(unit) && (!Number.isInteger(qty) || qty < 1)) {
                return NextResponse.json(
                    {
                        error: `El producto "${prod.name}" se mide en ${unit} y requiere una cantidad entera positiva.`,
                        code: 'INVALID_DISCRETE_QUANTITY',
                    },
                    { status: 400 }
                );
            }
            nextQtyByProduct.set(item.product_id, (nextQtyByProduct.get(item.product_id) || 0) + qty);
        }

        const scarcityBlockedIds: string[] = [];
        for (const [pId, nextQty] of nextQtyByProduct.entries()) {
            if (!scarcityMap[pId]) continue;
            const prevQty = prevQtyByProduct.get(pId) || 0;
            if (nextQty > prevQty) {
                scarcityBlockedIds.push(pId);
            }
        }
        if (scarcityBlockedIds.length > 0) {
            return NextResponse.json(
                {
                    error: 'Algunos productos nuevos o con incremento de cantidad están bloqueados temporalmente por escasez.',
                    code: 'SCARCITY_LOCKED',
                    lockedProductIds: scarcityBlockedIds,
                },
                { status: 422 }
            );
        }

        // 3. Validar nueva fecha de entrega si cambió
        if (nextDeliveryDate !== existingDeliveryDate) {
            const dateCheck = isValidDeliveryDate(nextDeliveryDate, allowSundays, allowHolidays, vacationConfig);
            if (nextDeliveryDate < minDeliveryDate || !dateCheck.valid) {
                return NextResponse.json(
                    {
                        error:
                            dateCheck.reason ||
                            `La fecha de entrega (${nextDeliveryDate}) no está habilitada (mínima permitida: ${minDeliveryDate}).`,
                        code: 'INVALID_DELIVERY_DATE',
                        minDeliveryDate,
                    },
                    { status: 422 }
                );
            }
            if (hasNextLaunchCutoff) {
                return NextResponse.json(
                    {
                        error: 'La fecha de entrega seleccionada ya inició su lanzamiento operativo a compras.',
                        code: 'OPERATIONAL_LAUNCHED',
                        isLocked: true,
                        friendlyId,
                        deliveryDate: existingDeliveryDate,
                    },
                    { status: 409 }
                );
            }
        }

        // 4. Recalcular precios oficiales en servidor
        const pricingRes = await resolveAgreementPricingServer(
            access.effectiveProfileId,
            nextDeliveryDate,
            'B2B',
            todayBogota
        );
        if (pricingRes.status !== 200 || !pricingRes.data?.success) {
            return NextResponse.json(
                { error: pricingRes.data?.error || 'No se pudieron validar las tarifas del acuerdo' },
                { status: 500 }
            );
        }
        if (pricingRes.data.isUnpricedNoAgreement) {
            return NextResponse.json(
                {
                    error: 'Tu cuenta no tiene acuerdo comercial vigente para confirmar cambios en línea.',
                    code: 'NO_ACTIVE_AGREEMENT',
                },
                { status: 422 }
            );
        }

        const contractPrices: Record<string, number> = pricingRes.data.contractPrices || {};
        const preparedItems: Array<{
            product_id: string;
            name: string;
            quantity: number;
            unit: string;
            unit_price: number;
            weight_kg: number;
            variant_label: string | null;
            selected_options: Record<string, string> | null;
        }> = [];

        for (const item of items) {
            const prod = prodMap.get(item.product_id);
            const agreedPrice = Number(contractPrices[item.product_id] || 0);
            if (agreedPrice <= 0) {
                return NextResponse.json(
                    {
                        error: `El producto "${prod?.name || item.product_id}" está fuera de convenio; para incluir ítems sin acuerdo contacta a Soporte B2B.`,
                        code: 'OFF_AGREEMENT_EDIT_NOT_SUPPORTED',
                    },
                    { status: 422 }
                );
            }
            const qty = Number(item.quantity);
            const unit = item.unit || prod?.unit_of_measure || 'Kg';
            const lineWeightKg = computeLineWeightKg({
                quantity: qty,
                billingUnit: unit,
                productUnitOfMeasure: prod?.unit_of_measure || unit,
                productWeightKg: prod?.weight_kg ?? null,
            });
            const variantLabel = item.variant_label ? String(item.variant_label).trim() : null;
            preparedItems.push({
                product_id: item.product_id,
                name: prod?.name || item.product_id,
                quantity: qty,
                unit,
                unit_price: agreedPrice,
                weight_kg: lineWeightKg,
                variant_label: variantLabel,
                selected_options: item.selected_options || null,
            });
        }

        const nextSubtotal = preparedItems.reduce(
            (acc, it) => acc + it.quantity * it.unit_price,
            0
        );
        const nextTotalWeightKg =
            Math.round(preparedItems.reduce((acc, it) => acc + it.weight_kg, 0) * 1000) / 1000;
        const previousTotal = Number(order.total ?? order.subtotal ?? 0);

        const diffSummary = computeB2BOrderEditDiff(
            (currentItemsRows || []).map((r: any) => ({
                product_id: r.product_id,
                name: prodMap.get(r.product_id)?.name || r.product_id,
                quantity: Number(r.quantity || 0),
                unit: r.unit || 'Kg',
                unit_price: Number(r.unit_price || 0),
                variant_label: r.variant_label || null,
            })),
            preparedItems
        );

        const existingLogistics =
            order.logistics_data && typeof order.logistics_data === 'object'
                ? order.logistics_data
                : {};
        const prevHistory: B2BEditHistoryEntry[] = Array.isArray(existingLogistics.b2b_edit_history)
            ? existingLogistics.b2b_edit_history
            : [];
        const updatedAtIso = new Date().toISOString();
        const newHistoryEntry: B2BEditHistoryEntry = {
            edited_at: updatedAtIso,
            edited_by_id: access.user.id,
            edited_by_email: access.user.email || null,
            previous_delivery_date: existingDeliveryDate,
            next_delivery_date: nextDeliveryDate,
            previous_total: previousTotal,
            next_total: nextSubtotal,
            items_added: diffSummary.added.length,
            items_adjusted: diffSummary.adjusted.length,
            items_removed: diffSummary.removed.length,
        };
        const nextLogistics = {
            ...existingLogistics,
            b2b_edit_history: [...prevHistory, newHistoryEntry].slice(-20),
        };

        const previousSnapshot = {
            subtotal: order.subtotal,
            total: order.total,
            delivery_date: order.delivery_date,
            total_weight_kg: order.total_weight_kg,
            logistics_data: order.logistics_data ?? null,
        };

        // 5. UPDATE optimista CAS sobre orders
        const { data: updatedOrderRows, error: updateErr } = await supabaseAdmin
            .from('orders')
            .update({
                delivery_date: nextDeliveryDate,
                subtotal: nextSubtotal,
                total: nextSubtotal,
                total_weight_kg: nextTotalWeightKg,
                logistics_data: nextLogistics,
            })
            .eq('id', id)
            .eq('profile_id', access.effectiveProfileId)
            .in('status', [...PENDING_RELEASE_STATUSES])
            .is('invoice_id', null)
            .is('billing_cut_id', null)
            .is('assigned_route_id', null)
            .select('id');

        if (updateErr) {
            return NextResponse.json({ error: updateErr.message }, { status: 500 });
        }
        if (!updatedOrderRows || updatedOrderRows.length === 0) {
            return NextResponse.json(
                {
                    error: 'El pedido acaba de entrar a preparación y ya no admite cambios en línea.',
                    code: 'ORDER_STATUS_CONFLICT',
                    isLocked: true,
                    friendlyId,
                    deliveryDate: existingDeliveryDate,
                },
                { status: 409 }
            );
        }

        // 6. Insertar nuevos ítems y borrar previos con rollback completo
        const nicknamesMap = await fetchNicknamesMap(
            supabaseAdmin,
            [access.effectiveProfileId, targetProfile?.parent_id],
            productIds
        );

        const rowsToInsert = preparedItems.map((it) => {
            const lk = buildB2BLineKey(it.product_id, it.variant_label);
            const prevItem = prevItemByLineKey.get(lk);
            const mergedInputOptions = {
                ...(prevItem?.selected_options && typeof prevItem.selected_options === 'object'
                    ? prevItem.selected_options
                    : {}),
                ...(it.selected_options && typeof it.selected_options === 'object'
                    ? it.selected_options
                    : {}),
            };
            const exc = lookupNicknameException(
                nicknamesMap,
                access.effectiveProfileId,
                targetProfile?.parent_id,
                it.product_id
            );
            const effectiveOptions = resolveEffectiveSelectedOptions(mergedInputOptions, exc);
            return {
                order_id: id,
                product_id: it.product_id,
                quantity: it.quantity,
                unit: it.unit,
                unit_price: it.unit_price,
                variant_label: it.variant_label,
                nickname: it.variant_label,
                ...(Object.keys(effectiveOptions).length > 0 ? { selected_options: effectiveOptions } : {}),
            };
        });

        const { data: insertedRows, error: insertItemsErr } = await supabaseAdmin
            .from('order_items')
            .insert(rowsToInsert)
            .select('id');

        if (insertItemsErr) {
            await supabaseAdmin.from('orders').update(previousSnapshot).eq('id', id);
            return NextResponse.json({ error: insertItemsErr.message }, { status: 500 });
        }

        const previousItemIds = (currentItemsRows || []).map((r: any) => r.id).filter(Boolean);
        if (previousItemIds.length > 0) {
            const { error: deleteItemsErr } = await supabaseAdmin
                .from('order_items')
                .delete()
                .in('id', previousItemIds);
            if (deleteItemsErr) {
                const insertedIds = (insertedRows || []).map((r: any) => r.id).filter(Boolean);
                if (insertedIds.length > 0) {
                    await supabaseAdmin.from('order_items').delete().in('id', insertedIds);
                }
                await supabaseAdmin.from('orders').update(previousSnapshot).eq('id', id);
                return NextResponse.json({ error: deleteItemsErr.message }, { status: 500 });
            }
        }

        // 7. Auditoría no-fatal y rebalanceo server-side
        try {
            await supabaseAdmin.from('order_audit_logs').insert({
                order_id: id,
                action: 'b2b_self_service_edit',
                old_data: {
                    delivery_date: existingDeliveryDate,
                    total: previousTotal,
                    items_count: (currentItemsRows || []).length,
                },
                new_data: {
                    actor_id: access.user.id,
                    actor_email: access.user.email || null,
                    delivery_date: nextDeliveryDate,
                    total: nextSubtotal,
                    items_count: preparedItems.length,
                    diff: {
                        added: diffSummary.added.length,
                        adjusted: diffSummary.adjusted.length,
                        removed: diffSummary.removed.length,
                    },
                },
            });
        } catch (auditErr) {
            console.warn('[b2b/orders/[id] PATCH] Non-fatal audit log error:', auditErr);
        }

        try {
            await rebalanceStagingSpacesForDates(supabaseAdmin, [existingDeliveryDate, nextDeliveryDate]);
        } catch (rebalanceErr) {
            console.warn('[b2b/orders/[id] PATCH] Non-fatal rebalance error:', rebalanceErr);
        }

        const branchName = String(
            targetProfile?.company_name || targetProfile?.contact_name || 'Cliente B2B'
        ).trim();
        const editWindowDeadlineLabel = formatEditWindowDeadlineLabel(nextDeliveryDate, {
            todayBogota,
            cutoffEnabled,
            cutoffHour,
            allowSundays,
            allowHolidays,
            vacationConfig,
        });

        return NextResponse.json({
            success: true,
            orderId: id,
            sequenceId: order.sequence_id || null,
            friendlyId,
            status: order.status,
            canEdit: true,
            lockReasonCode: null,
            deliveryDate: nextDeliveryDate,
            shippingAddress: order.shipping_address || '',
            branchName,
            total: nextSubtotal,
            previousTotal,
            totalWeightKg: nextTotalWeightKg,
            itemsCount: preparedItems.length,
            cutoffHour,
            cutoffEnabled,
            editWindowDeadlineLabel,
            updatedAt: updatedAtIso,
        });
    } catch (err: any) {
        console.error('Error en PATCH /api/b2b/orders/[id]:', err);
        const traceCode = await reportServerErrorToBlackBox({
            source: 'api',
            severity: 'error',
            module: 'b2b/orders/edit',
            route: '/api/b2b/orders/[id]',
            error: err,
        });
        return NextResponse.json(
            { error: err.message || 'Error interno al actualizar pedido', traceCode },
            { status: 500 }
        );
    }
}
