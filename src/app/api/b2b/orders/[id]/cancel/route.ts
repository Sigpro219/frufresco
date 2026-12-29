import { NextResponse } from 'next/server';
import { reportServerErrorToBlackBox } from '@/lib/telemetry/serverBlackBox';
import { verifyB2BClientAccess } from '@/lib/b2b/b2bAuthServer';
import { getBogotaDateString } from '@/lib/dateUtils';
import { getFriendlyOrderId } from '@/lib/orderUtils';
import {
    getLaunchCutoffSettingKey,
    PENDING_RELEASE_STATUSES,
} from '@/lib/orders/dispatchSnapshot';
import { getSplitParentOrderId } from '@/lib/orders/splitParentHelper';
import {
    canCancelOrder,
    validateOrderCancellationInput,
    type OrderCancellationReasonCode,
} from '@/lib/orders/orderCancellation';
import { rebalanceStagingSpacesForDates } from '@/lib/server/rebalanceStagingSpacesServer';
import {
    evaluateB2BSelfServiceEditability,
    isOperationalLaunchCutoffActive,
    parseB2BCutoffHour,
} from '@/lib/b2b/b2bSelfServiceEditGuard';
import {
    calculateStandardMinDeliveryDate,
    parseStoreVacationConfig,
} from '@/lib/colombianHolidays';

export const dynamic = 'force-dynamic';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE_ONLY_REGEX = /^\d{4}-\d{2}-\d{2}$/;

type CancelReasonCategory = 'wrong_items' | 'date_change' | 'duplicate' | 'other';

const CATEGORY_TO_REASON_CODE: Record<CancelReasonCategory, OrderCancellationReasonCode> = {
    wrong_items: 'error_digitacion',
    duplicate: 'pedido_duplicado',
    date_change: 'cliente_solicita_cancelacion',
    other: 'otro',
};

export async function POST(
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
        const reasonCategory = String(body.reasonCategory || '').trim() as CancelReasonCategory;
        const rawNote = typeof body.note === 'string' ? body.note : '';
        const confirmed = body.confirmed === true;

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

        const mappedReasonCode = CATEGORY_TO_REASON_CODE[reasonCategory];
        if (!mappedReasonCode) {
            return NextResponse.json(
                { error: 'Motivo de cancelación inválido', code: 'CANCEL_REASON_REQUIRED' },
                { status: 400 }
            );
        }

        const trimmedNote = rawNote.replace(/\s+/g, ' ').trim();
        if (reasonCategory === 'other' && trimmedNote.length >= 1 && trimmedNote.length < 8) {
            return NextResponse.json(
                {
                    error: 'Si escribes un detalle adicional, debe tener al menos 8 caracteres.',
                    code: 'CANCEL_NOTE_REQUIRED',
                },
                { status: 400 }
            );
        }

        const effectiveNote =
            reasonCategory === 'other' && trimmedNote.length === 0
                ? 'Cancelado desde Portal B2B (Otro motivo)'
                : trimmedNote;

        const cancelValidation = validateOrderCancellationInput({
            reasonCode: mappedReasonCode,
            note: effectiveNote,
            confirmed,
        });
        if (cancelValidation.ok === false) {
            return NextResponse.json(
                { error: cancelValidation.error, code: cancelValidation.code },
                { status: 400 }
            );
        }

        const supabaseAdmin = access.supabaseAdmin;

        const { data: order, error: orderErr } = await supabaseAdmin
            .from('orders')
            .select(
                'id, sequence_id, profile_id, status, origin_source, delivery_date, invoice_id, billing_cut_id, assigned_route_id, payment_method, payment_status, logistics_data, created_at'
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
                { error: 'No tienes autorización para cancelar este pedido.' },
                { status: 403 }
            );
        }

        const todayBogota = getBogotaDateString();
        const existingDeliveryDate =
            order.delivery_date && DATE_ONLY_REGEX.test(String(order.delivery_date).trim())
                ? String(order.delivery_date).trim()
                : getBogotaDateString(order.created_at);
        const friendlyId = getFriendlyOrderId(order);
        const launchCutoffKey = getLaunchCutoffSettingKey(existingDeliveryDate);

        const [{ data: settingsRows }, { data: splitCandidates }] = await Promise.all([
            supabaseAdmin
                .from('app_settings')
                .select('key, value')
                .in('key', [
                    'enable_cutoff_rules',
                    'cutoff_hour_public',
                    'allow_sunday_deliveries',
                    'allow_holiday_deliveries',
                    'store_vacation_config',
                    launchCutoffKey,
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

        const cutoffEnabled = settingsMap.enable_cutoff_rules !== 'false';
        const cutoffHour = parseB2BCutoffHour(settingsMap.cutoff_hour_public);
        const allowSundays = settingsMap.allow_sunday_deliveries === 'true';
        const allowHolidays = settingsMap.allow_holiday_deliveries === 'true';
        const vacationConfig = parseStoreVacationConfig(settingsMap.store_vacation_config);
        const minDeliveryDate = calculateStandardMinDeliveryDate(
            cutoffEnabled,
            cutoffHour,
            allowSundays,
            allowHolidays,
            vacationConfig
        );

        const hasOperationalLaunchCutoff = isOperationalLaunchCutoffActive(settingsMap[launchCutoffKey]);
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
            hasOperationalLaunchCutoff,
            hasLinkedSplitOrder,
        });

        const cancelAllowed = canCancelOrder(order);
        if (!editMeta.canCancel || cancelAllowed.allowed === false) {
            return NextResponse.json(
                {
                    error:
                        editMeta.lockReasonMessage ||
                        (cancelAllowed.allowed === false
                            ? cancelAllowed.error
                            : 'Este pedido ya no puede cancelarse en línea.'),
                    code:
                        editMeta.lockReasonCode ||
                        (cancelAllowed.allowed === false ? cancelAllowed.code : 'STATUS_LOCKED'),
                    isLocked: true,
                    friendlyId,
                    deliveryDate: existingDeliveryDate,
                },
                { status: 409 }
            );
        }

        const cancelledAtIso = new Date().toISOString();
        const actorName = access.user.email || access.user.id;
        const nextLogistics = {
            ...(order.logistics_data && typeof order.logistics_data === 'object' ? order.logistics_data : {}),
            assigned_space_label: null,
            cancellation: {
                reason_code: cancelValidation.reasonCode,
                reason_label: cancelValidation.reasonLabel,
                short_label: cancelValidation.shortLabel,
                note: cancelValidation.note,
                cancelled_by_id: access.user.id,
                cancelled_by_name: actorName,
                cancelled_at: cancelledAtIso,
                previous_status: order.status || null,
                source: 'web_b2b',
            },
        };

        const { data: updatedRows, error: updateErr } = await supabaseAdmin
            .from('orders')
            .update({
                status: 'cancelled',
                warehouse_spaces: null,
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
        if (!updatedRows || updatedRows.length === 0) {
            return NextResponse.json(
                {
                    error: 'El pedido acaba de entrar a preparación y ya no puede cancelarse en línea.',
                    code: 'ORDER_STATUS_CONFLICT',
                    isLocked: true,
                    friendlyId,
                    deliveryDate: existingDeliveryDate,
                },
                { status: 409 }
            );
        }

        try {
            await supabaseAdmin.from('order_audit_logs').insert({
                order_id: id,
                action: 'cancellation',
                old_data: { status: order.status || null },
                new_data: {
                    status: 'cancelled',
                    actor_id: access.user.id,
                    actor_email: access.user.email || null,
                    source: 'web_b2b',
                    reason_code: cancelValidation.reasonCode,
                    note: cancelValidation.note,
                },
            });
        } catch (auditErr) {
            console.warn('[b2b/orders/[id]/cancel] Non-fatal audit log error:', auditErr);
        }

        try {
            await rebalanceStagingSpacesForDates(supabaseAdmin, [existingDeliveryDate]);
        } catch (rebalanceErr) {
            console.warn('[b2b/orders/[id]/cancel] Non-fatal rebalance error:', rebalanceErr);
        }

        return NextResponse.json({
            success: true,
            orderId: id,
            friendlyId,
        });
    } catch (err: any) {
        console.error('Error en POST /api/b2b/orders/[id]/cancel:', err);
        const traceCode = await reportServerErrorToBlackBox({
            source: 'api',
            severity: 'error',
            module: 'b2b/orders/cancel',
            route: '/api/b2b/orders/[id]/cancel',
            error: err,
        });
        return NextResponse.json(
            { error: err.message || 'Error interno al cancelar pedido', traceCode },
            { status: 500 }
        );
    }
}
