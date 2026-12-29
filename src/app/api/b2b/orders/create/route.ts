import { NextResponse } from 'next/server';
import { reportServerErrorToBlackBox } from '@/lib/telemetry/serverBlackBox';
import { verifyB2BClientAccess } from '@/lib/b2b/b2bAuthServer';
import { resolveAgreementPricingServer } from '@/lib/orders/resolveAgreementPricingServer';
import { computeLineWeightKg, isDiscreteUnitName } from '@/lib/orders/unitConversionEngine';
import { getBogotaDateString } from '@/lib/dateUtils';
import { getFriendlyOrderId } from '@/lib/orderUtils';
import {
    getLaunchCutoffSettingKey,
    resolveInitialOrderStatusForDeliveryDate,
} from '@/lib/orders/dispatchSnapshot';
import { rebalanceStagingSpacesForDates } from '@/lib/server/rebalanceStagingSpacesServer';
import {
    evaluateB2BSelfServiceEditability,
    isOperationalLaunchCutoffActive,
    parseB2BCutoffHour,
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

interface B2BOrderCreateItem {
    product_id: string;
    quantity: number;
    unit?: string;
    variant_label?: string | null;
    selected_options?: Record<string, string>;
}

export async function POST(request: Request) {
    try {
        const body = await request.json();
        const clientId = String(body.clientId || '').trim();
        const branchId = body.branchId ? String(body.branchId).trim() : null;
        const deliveryDate = String(body.deliveryDate || '').trim();
        const rawItems: B2BOrderCreateItem[] = Array.isArray(body.items) ? body.items : [];
        const purchaseOrderNumber = body.purchaseOrderNumber ? String(body.purchaseOrderNumber).trim() : '';
        const specialNotesInput = body.specialNotes ? String(body.specialNotes).trim() : '';

        // 1. Verificar sesión, pertenencia y permiso can_order === true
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

        const items = rawItems.filter(it => it && it.product_id && Number(it.quantity) > 0);
        if (!deliveryDate || !/^\d{4}-\d{2}-\d{2}$/.test(deliveryDate) || items.length === 0) {
            return NextResponse.json({ error: 'Debes seleccionar una fecha de entrega válida (YYYY-MM-DD) y al menos un producto con cantidad válida' }, { status: 400 });
        }

        const supabaseAdmin = access.supabaseAdmin;
        const targetProfileId = access.effectiveProfileId;
        const todayBogota = getBogotaDateString();
        const launchCutoffKey = getLaunchCutoffSettingKey(deliveryDate);

        // 1b. Validar estado operativo de tienda, fecha mínima/hábil de entrega y escasez en servidor
        const { data: settingsRows } = await supabaseAdmin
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
                launchCutoffKey,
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

        if (effectiveStatus === 'closed') {
            return NextResponse.json({
                error: 'La operación de pedidos está temporalmente pausada. Intenta nuevamente cuando reabra la tienda.',
                code: 'STORE_CLOSED',
            }, { status: 422 });
        }

        const cutoffEnabled = settingsMap.enable_cutoff_rules !== 'false';
        const cutoffHour = parseB2BCutoffHour(settingsMap.cutoff_hour_public);
        const allowSundays = settingsMap.allow_sunday_deliveries === 'true';
        const allowHolidays = settingsMap.allow_holiday_deliveries === 'true';
        const hasLaunchCutoffForDate = isOperationalLaunchCutoffActive(settingsMap[launchCutoffKey]);

        const minDeliveryDate = calculateStandardMinDeliveryDate(
            cutoffEnabled,
            cutoffHour,
            allowSundays,
            allowHolidays,
            vacationConfig
        );

        const dateCheck = isValidDeliveryDate(deliveryDate, allowSundays, allowHolidays, vacationConfig);
        if (deliveryDate < minDeliveryDate || !dateCheck.valid) {
            return NextResponse.json({
                error: dateCheck.reason || `La fecha de entrega (${deliveryDate}) no está habilitada para despacho (mínima permitida: ${minDeliveryDate}).`,
                code: 'INVALID_DELIVERY_DATE',
                minDeliveryDate,
            }, { status: 422 });
        }

        let scarcityMap: Record<string, any> = {};
        if (settingsMap.scarcity_locked_skus) {
            try {
                const parsed = JSON.parse(settingsMap.scarcity_locked_skus);
                if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
                    scarcityMap = parsed;
                }
            } catch (scarcityErr) {
                console.warn('Malformed scarcity_locked_skus JSON in /api/b2b/orders/create:', scarcityErr);
                scarcityMap = {};
            }
        }

        const lockedProductIds = Array.from(
            new Set(items.filter(it => Boolean(scarcityMap[it.product_id])).map(it => it.product_id))
        );
        if (lockedProductIds.length > 0) {
            return NextResponse.json({
                error: 'Algunos productos seleccionados están temporalmente bloqueados por escasez de cosecha.',
                code: 'SCARCITY_LOCKED',
                lockedProductIds,
            }, { status: 422 });
        }

        // 2. Resolver tarifas oficiales y reglas de acuerdo en servidor
        const pricingRes = await resolveAgreementPricingServer(
            targetProfileId,
            deliveryDate,
            'B2B',
            todayBogota
        );

        if (pricingRes.status !== 200 || !pricingRes.data?.success) {
            return NextResponse.json({ error: pricingRes.data?.error || 'No se pudieron validar las tarifas del acuerdo' }, { status: 500 });
        }

        const pricing = pricingRes.data;
        if (pricing.isUnpricedNoAgreement) {
            return NextResponse.json({
                error: 'Tu cuenta no tiene acuerdo comercial vigente para realizar pedidos en línea. Contacta a tu asesor comercial.',
                code: 'NO_ACTIVE_AGREEMENT',
            }, { status: 422 });
        }

        const contractPrices: Record<string, number> = pricing.contractPrices || {};
        const allowOffAgreement = Boolean(pricing.allowOffAgreementPurchases);

        // 3. Cargar metadatos físicos de productos para calcular peso real en servidor
        const productIds = Array.from(new Set(items.map(i => i.product_id)));
        const [{ data: productsData }, { data: targetProfile }] = await Promise.all([
            supabaseAdmin
                .from('products')
                .select('id, accounting_id, name, unit_of_measure, weight_kg')
                .in('id', productIds),
            supabaseAdmin
                .from('profiles')
                .select('id, parent_id, address, address_complement, company_name, contact_name')
                .eq('id', targetProfileId)
                .maybeSingle(),
        ]);

        const prodMap = new Map<string, any>();
        (productsData || []).forEach((p: any) => prodMap.set(p.id, p));

        const agreedItems: Array<B2BOrderCreateItem & { unit_price: number; weight_kg: number }> = [];
        const offAgreementItems: Array<B2BOrderCreateItem & { unit_price: number; weight_kg: number; name: string; accounting_id: number | string | null }> = [];

        for (const item of items) {
            const prod = prodMap.get(item.product_id);
            const qty = Number(item.quantity);
            const agreedPrice = Number(contractPrices[item.product_id] || 0);
            const unit = item.unit || prod?.unit_of_measure || 'Kg';

            if (isDiscreteUnitName(unit) && (!Number.isInteger(qty) || qty < 1)) {
                return NextResponse.json({
                    error: `El producto "${prod?.name || item.product_id}" se mide en ${unit} y requiere una cantidad entera positiva.`,
                    code: 'INVALID_DISCRETE_QUANTITY',
                }, { status: 400 });
            }

            const lineWeightKg = computeLineWeightKg({
                quantity: qty,
                billingUnit: unit,
                productUnitOfMeasure: prod?.unit_of_measure || unit,
                productWeightKg: prod?.weight_kg ?? null,
            });

            if (agreedPrice > 0) {
                agreedItems.push({
                    ...item,
                    quantity: qty,
                    unit,
                    unit_price: agreedPrice,
                    weight_kg: lineWeightKg,
                });
            } else {
                offAgreementItems.push({
                    ...item,
                    quantity: qty,
                    unit,
                    unit_price: 0,
                    weight_kg: lineWeightKg,
                    name: prod?.name || item.product_id,
                    accounting_id: prod?.accounting_id ?? null,
                });
            }
        }

        if (offAgreementItems.length > 0 && !allowOffAgreement) {
            return NextResponse.json({
                error: `Los siguientes productos no hacen parte de tu acuerdo comercial vigente y tu cuenta no permite compras fuera de convenio: ${offAgreementItems.map(i => i.name).join(', ')}`,
                code: 'OFF_AGREEMENT_BLOCKED',
                offAgreementProducts: offAgreementItems.map(i => ({ product_id: i.product_id, name: i.name })),
            }, { status: 422 });
        }

        const buildProfileAddress = (p: any): string => {
            if (!p) return '';
            return [p.address, p.address_complement]
                .map((s) => String(s || '').trim())
                .filter(Boolean)
                .join(' · ');
        };

        let shippingAddr = buildProfileAddress(targetProfile);
        if (!shippingAddr && targetProfile?.parent_id && targetProfile.parent_id !== targetProfile.id) {
            const { data: parentProf } = await supabaseAdmin
                .from('profiles')
                .select('address, address_complement')
                .eq('id', targetProfile.parent_id)
                .maybeSingle();
            shippingAddr = buildProfileAddress(parentProf);
        }
        if (!shippingAddr) {
            shippingAddr = 'Dirección por confirmar';
        }
        const branchName = String(
            targetProfile?.company_name || targetProfile?.contact_name || 'Cliente B2B'
        ).trim();

        const nicknamesMap = await fetchNicknamesMap(
            supabaseAdmin,
            [targetProfileId, targetProfile?.parent_id],
            items.map(i => i.product_id)
        );
        const noteParts = ['[ORIGIN: web_b2b]'];
        if (purchaseOrderNumber) noteParts.push(`OC: ${purchaseOrderNumber}`);
        if (specialNotesInput) noteParts.push(specialNotesInput);
        const baseNotes = noteParts.join(' | ');

        const initialStatus = resolveInitialOrderStatusForDeliveryDate({
            deliveryDate,
            todayBogota,
            hasLaunchCutoffForDate,
        });
        const b2bCreatedBy = {
            user_id: access.user.id,
            email: access.user.email || null,
            b2b_role: access.b2bRole || null,
            is_staff_inspector: access.isStaffInspector,
            created_at: new Date().toISOString(),
        };

        let primaryOrder: any = null;
        let splitOrder: any = null;

        const insertOrderWithItems = async (
            orderItemsList: Array<B2BOrderCreateItem & { unit_price: number; weight_kg: number }>,
            logisticsData?: Record<string, any> | null,
            extraNote?: string
        ) => {
            const subtotal = orderItemsList.reduce((acc, it) => acc + (Number(it.quantity) * Number(it.unit_price)), 0);
            const totalWeightKg = Math.round(orderItemsList.reduce((acc, it) => acc + it.weight_kg, 0) * 1000) / 1000;
            const mergedLogistics = {
                ...(logisticsData || {}),
                b2b_created_by: b2bCreatedBy,
            };

            const { data: createdOrder, error: orderErr } = await supabaseAdmin
                .from('orders')
                .insert({
                    profile_id: targetProfileId,
                    type: 'b2b',
                    status: initialStatus,
                    origin: 'Portal B2B',
                    origin_source: 'web_b2b',
                    delivery_date: deliveryDate,
                    shipping_address: shippingAddr,
                    subtotal,
                    total: subtotal,
                    total_weight_kg: totalWeightKg,
                    special_notes: extraNote ? `${baseNotes} | ${extraNote}` : baseNotes,
                    logistics_data: mergedLogistics,
                })
                .select('id, sequence_id, total, total_weight_kg, created_at')
                .single();

            if (orderErr || !createdOrder) {
                throw new Error(orderErr?.message || 'Error creando orden');
            }

            const rowsToInsert = orderItemsList.map(it => {
                const exc = lookupNicknameException(
                    nicknamesMap,
                    targetProfileId,
                    targetProfile?.parent_id,
                    it.product_id
                );
                const effectiveOptions = resolveEffectiveSelectedOptions((it as any).selected_options, exc);
                return {
                    order_id: createdOrder.id,
                    product_id: it.product_id,
                    quantity: Number(it.quantity),
                    unit: it.unit || 'Kg',
                    unit_price: it.unit_price,
                    variant_label: it.variant_label || null,
                    nickname: it.variant_label || null,
                    ...(Object.keys(effectiveOptions).length > 0 ? { selected_options: effectiveOptions } : {}),
                };
            });

            const { error: itemsErr } = await supabaseAdmin.from('order_items').insert(rowsToInsert);
            if (itemsErr) {
                await supabaseAdmin.from('orders').delete().eq('id', createdOrder.id);
                throw new Error(itemsErr.message);
            }

            return createdOrder;
        };

        if (agreedItems.length > 0) {
            primaryOrder = await insertOrderWithItems(agreedItems, null);
        }

        if (offAgreementItems.length > 0) {
            const splitLogistics = {
                is_off_agreement_split: true,
                parent_order_id: primaryOrder?.id || null,
                unpriced_reason: 'OFF_AGREEMENT_ITEM',
            };
            let createdOff: any;
            try {
                createdOff = await insertOrderWithItems(
                    offAgreementItems,
                    splitLogistics,
                    'DESPACHADO SIN PRECIO (Fuera de acuerdo)'
                );
            } catch (splitErr) {
                if (primaryOrder?.id) {
                    await supabaseAdmin.from('order_items').delete().eq('order_id', primaryOrder.id);
                    await supabaseAdmin.from('orders').delete().eq('id', primaryOrder.id);
                }
                throw splitErr;
            }
            if (!primaryOrder) {
                primaryOrder = createdOff;
            } else {
                splitOrder = createdOff;
            }
        }

        // Bitácora no-fatal en order_audit_logs
        const createdOrdersForAudit = [primaryOrder, splitOrder].filter(Boolean);
        for (const ord of createdOrdersForAudit) {
            try {
                await supabaseAdmin.from('order_audit_logs').insert({
                    order_id: ord.id,
                    action: 'b2b_order_created',
                    old_data: null,
                    new_data: {
                        actor_id: access.user.id,
                        actor_email: access.user.email || null,
                        b2b_role: access.b2bRole || null,
                        is_staff_inspector: access.isStaffInspector,
                        delivery_date: deliveryDate,
                        total: Number(ord.total || 0),
                    },
                });
            } catch (auditErr) {
                console.warn('[b2b/orders/create] Non-fatal audit log error:', auditErr);
            }
        }

        // Rebalanceo server-side de bahías (no-fatal para no abortar pedido ya creado)
        try {
            await rebalanceStagingSpacesForDates(supabaseAdmin, [deliveryDate]);
        } catch (rebalanceErr) {
            console.warn('[b2b/orders/create] Non-fatal staging rebalance error:', rebalanceErr);
        }

        const isOffAgreementOnly = agreedItems.length === 0 && offAgreementItems.length > 0;
        const primaryFriendlyId = getFriendlyOrderId(primaryOrder);
        const splitFriendlyId = splitOrder ? getFriendlyOrderId(splitOrder) : null;
        const agreedTotal = agreedItems.length > 0 ? Number(primaryOrder.total || 0) : 0;
        const consolidatedTotal = agreedTotal + (splitOrder ? Number(splitOrder.total || 0) : 0);
        const consolidatedWeightKg =
            Math.round(
                (Number(primaryOrder.total_weight_kg || 0) + Number(splitOrder?.total_weight_kg || 0)) *
                    1000
            ) / 1000;

        const editMeta = evaluateB2BSelfServiceEditability(
            {
                id: primaryOrder.id,
                sequence_id: primaryOrder.sequence_id ?? null,
                status: initialStatus,
                origin_source: 'web_b2b',
                delivery_date: deliveryDate,
                created_at: primaryOrder.created_at || new Date().toISOString(),
                logistics_data: isOffAgreementOnly ? { is_off_agreement_split: true } : null,
            },
            {
                canOrder: true,
                isStaffInspector: access.isStaffInspector,
                todayBogota,
                minDeliveryDate,
                cutoffEnabled,
                cutoffHour,
                allowSundays,
                allowHolidays,
                vacationConfig,
                hasOperationalLaunchCutoff: hasLaunchCutoffForDate,
                hasLinkedSplitOrder: Boolean(splitOrder) || isOffAgreementOnly,
            }
        );

        return NextResponse.json({
            success: true,
            orderId: primaryOrder.id,
            sequenceId: primaryOrder.sequence_id || null,
            friendlyId: primaryFriendlyId,
            status: initialStatus,
            canEdit: editMeta.canEdit,
            lockReasonCode: editMeta.lockReasonCode,
            splitOrderId: splitOrder?.id || null,
            splitSequenceId: splitOrder?.sequence_id || null,
            splitFriendlyId,
            isOffAgreementOnly,
            offAgreementItems: offAgreementItems.map((i) => ({
                product_id: i.product_id,
                accounting_id: i.accounting_id ?? null,
                name: i.name,
                quantity: i.quantity,
                unit: i.unit,
            })),
            total: consolidatedTotal,
            agreedTotal,
            totalWeightKg: consolidatedWeightKg,
            itemsCount: agreedItems.length + offAgreementItems.length,
            deliveryDate,
            shippingAddress: shippingAddr,
            branchName,
            cutoffHour,
            cutoffEnabled,
            editWindowDeadlineLabel: editMeta.canEdit ? editMeta.deadlineLabel : null,
            createdAt: primaryOrder.created_at || new Date().toISOString(),
        }, { status: 201 });
    } catch (err: any) {
        console.error('Error en POST /api/b2b/orders/create:', err);
        const traceCode = await reportServerErrorToBlackBox({
            source: 'api',
            severity: 'error',
            module: 'b2b/orders/create',
            route: '/api/b2b/orders/create',
            error: err,
        });
        return NextResponse.json({ error: err.message || 'Error interno al radicar pedido', traceCode }, { status: 500 });
    }
}
