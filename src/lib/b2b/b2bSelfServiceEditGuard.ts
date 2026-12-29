import {
    addBogotaDays,
    formatBogotaDate,
    getBogotaDateString,
    parseBogotaDate,
} from '@/lib/dateUtils';
import {
    getNextValidDeliveryDate,
    type StoreVacationConfig,
} from '@/lib/colombianHolidays';
import {
    isOrderLaunchedForEditGuard,
    isPendingReleaseStatus,
} from '@/lib/orders/dispatchSnapshot';
import { canCancelOrder } from '@/lib/orders/orderCancellation';

export type B2BSelfServiceLockCode =
    | 'STAFF_INSPECTOR'
    | 'NOT_AUTHORIZED'
    | 'NOT_WEB_B2B'
    | 'SPLIT_ORDER_SUPPORT_ONLY'
    | 'STATUS_LOCKED'
    | 'ROUTE_ASSIGNED'
    | 'OPERATIONAL_LAUNCHED'
    | 'MONETARILY_LOCKED'
    | 'CUTOFF_PASSED';

export type B2BSelfServiceUIVisibility = 'editable' | 'locked_recent' | 'historical';

export interface B2BSelfServiceEditMeta {
    canEdit: boolean;
    canCancel: boolean;
    uiVisibility: B2BSelfServiceUIVisibility;
    lockReasonCode: B2BSelfServiceLockCode | null;
    lockReasonMessage: string | null;
    deadlineLabel: string | null;
}

export interface B2BSelfServiceOrderInput {
    id: string;
    sequence_id?: number | null;
    status?: string | null;
    origin_source?: string | null;
    delivery_date?: string | null;
    created_at?: string | null;
    invoice_id?: string | null;
    billing_cut_id?: string | null;
    assigned_route_id?: string | null;
    payment_method?: string | null;
    payment_status?: string | null;
    logistics_data?: Record<string, any> | null;
}

export interface B2BSelfServiceContext {
    canOrder: boolean;
    isStaffInspector: boolean;
    todayBogota: string;
    minDeliveryDate: string;
    cutoffEnabled: boolean;
    cutoffHour: number;
    allowSundays: boolean;
    allowHolidays: boolean;
    vacationConfig?: StoreVacationConfig | null;
    hasOperationalLaunchCutoff: boolean;
    hasLinkedSplitOrder: boolean;
}

export interface B2BEditHistoryEntry {
    edited_at: string;
    edited_by_id: string;
    edited_by_email: string | null;
    previous_delivery_date: string;
    next_delivery_date: string;
    previous_total: number;
    next_total: number;
    items_added: number;
    items_adjusted: number;
    items_removed: number;
}

export interface B2BOrderEditDiffItem {
    lineKey: string;
    product_id: string;
    name: string;
    quantity: number;
    unit: string;
    unit_price: number;
    variant_label?: string | null;
}

export interface B2BOrderEditAdjustedItem {
    lineKey: string;
    product_id: string;
    name: string;
    previousQty: number;
    nextQty: number;
    unit: string;
    unit_price: number;
    variant_label?: string | null;
}

export interface B2BOrderEditRemovedItem {
    lineKey: string;
    product_id: string;
    name: string;
    previousQty: number;
    unit: string;
    unit_price: number;
    variant_label?: string | null;
}

export interface B2BOrderEditDiffSummary {
    added: B2BOrderEditDiffItem[];
    adjusted: B2BOrderEditAdjustedItem[];
    removed: B2BOrderEditRemovedItem[];
    hasItemChanges: boolean;
    previousTotal: number;
    nextTotal: number;
    deltaTotal: number;
}

export interface B2BOrderDiffInputItem {
    product_id: string;
    name?: string | null;
    product_name?: string | null;
    quantity: number;
    unit?: string | null;
    unit_price?: number | null;
    variant_label?: string | null;
}

const DATE_ONLY_REGEX = /^\d{4}-\d{2}-\d{2}$/;

const LOCK_REASON_MESSAGES: Record<B2BSelfServiceLockCode, string> = {
    STAFF_INSPECTOR: 'Modo Inspector (Solo Lectura): la edición de pedidos está deshabilitada.',
    NOT_AUTHORIZED: 'Tu usuario no tiene permisos para modificar o cancelar pedidos.',
    NOT_WEB_B2B: 'Este pedido fue radicado por un canal asistido y debe ajustarse con Soporte B2B.',
    SPLIT_ORDER_SUPPORT_ONLY: 'Este pedido incluye ítems fuera de convenio y requiere ajuste por Soporte B2B.',
    STATUS_LOCKED: 'Este pedido ya entró a alistamiento u operación y no admite cambios en línea.',
    ROUTE_ASSIGNED: 'Este pedido ya tiene ruta de despacho asignada y no admite cambios en línea.',
    OPERATIONAL_LAUNCHED: 'Este pedido ya inició preparación o facturación operativa.',
    MONETARILY_LOCKED: 'Este pedido tiene un bloqueo de pago o prepago y debe gestionarse con Soporte B2B.',
    CUTOFF_PASSED: 'El horario límite de cambios para esta fecha de entrega ya cerró.',
};

export function parseB2BCutoffHour(raw: unknown): number {
    const rawStr = String(raw ?? '').trim();
    const parsed = rawStr === '' ? NaN : Number(rawStr);
    return Number.isFinite(parsed) && parsed >= 0 && parsed <= 23 ? Math.trunc(parsed) : 17;
}

export function isOperationalLaunchCutoffActive(rawValue: unknown): boolean {
    if (!rawValue || typeof rawValue !== 'string') return false;
    const trimmed = rawValue.trim();
    if (!trimmed) return false;
    try {
        const parsed = JSON.parse(trimmed);
        return typeof parsed?.launched_at === 'string' && parsed.launched_at.trim().length > 0;
    } catch {
        return false;
    }
}

export function formatHour12(hour: number): string {
    const safe = Number.isFinite(hour) ? ((Math.trunc(hour) % 24) + 24) % 24 : 17;
    if (safe === 0) return '12:00 a. m.';
    if (safe < 12) return `${safe}:00 a. m.`;
    if (safe === 12) return '12:00 p. m.';
    return `${safe - 12}:00 p. m.`;
}

function normalizeEffectiveDeliveryDate(order: B2BSelfServiceOrderInput): string {
    const raw = String(order.delivery_date || '').trim().slice(0, 10);
    if (DATE_ONLY_REGEX.test(raw)) return raw;
    return getBogotaDateString(order.created_at);
}

export function formatEditWindowDeadlineLabel(
    effectiveDeliveryDate: string,
    context: Pick<
        B2BSelfServiceContext,
        'todayBogota' | 'cutoffEnabled' | 'cutoffHour' | 'allowSundays' | 'allowHolidays' | 'vacationConfig'
    >
): string {
    const fallbackShort = formatBogotaDate(
        effectiveDeliveryDate,
        { day: 'numeric', month: 'short' },
        effectiveDeliveryDate
    );

    if (!context.cutoffEnabled) {
        return `antes del despacho (${fallbackShort})`;
    }

    let lastValidCutoffDay: string | null = null;
    let cursor = context.todayBogota;
    const MAX_DAYS = 400;

    for (let i = 0; i <= MAX_DAYS; i++) {
        if (cursor > effectiveDeliveryDate) break;
        const nextCandidate = getNextValidDeliveryDate(
            parseBogotaDate(addBogotaDays(cursor, 1)),
            context.allowSundays,
            context.allowHolidays,
            context.vacationConfig
        );
        const minValidStr = getBogotaDateString(nextCandidate);
        if (minValidStr <= effectiveDeliveryDate) {
            lastValidCutoffDay = cursor;
        }
        if (cursor === effectiveDeliveryDate) break;
        cursor = addBogotaDays(cursor, 1);
    }

    if (!lastValidCutoffDay) {
        return `antes del despacho (${fallbackShort})`;
    }

    const hourLabel = formatHour12(context.cutoffHour);
    if (lastValidCutoffDay === context.todayBogota) {
        return `hoy ${hourLabel}`;
    }

    const weekdayShort = formatBogotaDate(lastValidCutoffDay, { weekday: 'short' }, lastValidCutoffDay)
        .replace(/\.$/, '')
        .trim();
    const dayMonthShort = formatBogotaDate(
        lastValidCutoffDay,
        { day: 'numeric', month: 'short' },
        lastValidCutoffDay
    );
    return `${weekdayShort} ${dayMonthShort} · ${hourLabel}`;
}

export function evaluateB2BSelfServiceEditability(
    order: B2BSelfServiceOrderInput,
    context: B2BSelfServiceContext
): B2BSelfServiceEditMeta {
    const effectiveDeliveryDate = normalizeEffectiveDeliveryDate(order);
    let lockReasonCode: B2BSelfServiceLockCode | null = null;

    if (context.isStaffInspector) {
        lockReasonCode = 'STAFF_INSPECTOR';
    } else if (!context.canOrder) {
        lockReasonCode = 'NOT_AUTHORIZED';
    } else if (order.origin_source !== 'web_b2b') {
        lockReasonCode = 'NOT_WEB_B2B';
    } else if (order.logistics_data?.is_off_agreement_split === true || context.hasLinkedSplitOrder) {
        lockReasonCode = 'SPLIT_ORDER_SUPPORT_ONLY';
    } else if (
        !isPendingReleaseStatus(order.status) ||
        String(order.status || '').trim().toLowerCase() === 'cancelled'
    ) {
        lockReasonCode = 'STATUS_LOCKED';
    } else if (Boolean(order.assigned_route_id)) {
        lockReasonCode = 'ROUTE_ASSIGNED';
    } else if (isOrderLaunchedForEditGuard(order) || context.hasOperationalLaunchCutoff) {
        lockReasonCode = 'OPERATIONAL_LAUNCHED';
    } else {
        const cancelCheck = canCancelOrder(order);
        if (cancelCheck.allowed === false) {
            lockReasonCode =
                cancelCheck.code === 'ORDER_INVOICED_LOCKED'
                    ? 'OPERATIONAL_LAUNCHED'
                    : 'MONETARILY_LOCKED';
        } else if (effectiveDeliveryDate < context.minDeliveryDate) {
            lockReasonCode = 'CUTOFF_PASSED';
        }
    }

    const canEdit = lockReasonCode === null;
    const canCancel = canEdit;

    let uiVisibility: B2BSelfServiceUIVisibility = 'historical';
    if (canEdit) {
        uiVisibility = 'editable';
    } else if (
        order.origin_source === 'web_b2b' &&
        effectiveDeliveryDate >= context.todayBogota &&
        !order.invoice_id &&
        !order.billing_cut_id &&
        !order.logistics_data?.unified_invoice_id &&
        String(order.status || '').trim().toLowerCase() !== 'cancelled' &&
        lockReasonCode !== 'STAFF_INSPECTOR' &&
        lockReasonCode !== 'NOT_AUTHORIZED'
    ) {
        uiVisibility = 'locked_recent';
    }

    return {
        canEdit,
        canCancel,
        uiVisibility,
        lockReasonCode,
        lockReasonMessage: lockReasonCode ? LOCK_REASON_MESSAGES[lockReasonCode] : null,
        deadlineLabel: canEdit ? formatEditWindowDeadlineLabel(effectiveDeliveryDate, context) : null,
    };
}

export function buildB2BLineKey(productId: string, variantLabel?: string | null): string {
    return `${String(productId || '').trim()}::${String(variantLabel || '').trim()}`;
}

export function computeB2BOrderEditDiff(
    originalItems: B2BOrderDiffInputItem[],
    currentItems: B2BOrderDiffInputItem[]
): B2BOrderEditDiffSummary {
    const aggregate = (items: B2BOrderDiffInputItem[]) => {
        const map = new Map<
            string,
            {
                lineKey: string;
                product_id: string;
                name: string;
                quantity: number;
                unit: string;
                unit_price: number;
                variant_label: string | null;
            }
        >();
        for (const it of items || []) {
            const qty = Number(it.quantity || 0);
            if (!it?.product_id || qty <= 0) continue;
            const variantLabel = it.variant_label ? String(it.variant_label).trim() : null;
            const lineKey = buildB2BLineKey(it.product_id, variantLabel);
            const existing = map.get(lineKey);
            if (existing) {
                existing.quantity = Math.round((existing.quantity + qty) * 1000) / 1000;
            } else {
                map.set(lineKey, {
                    lineKey,
                    product_id: it.product_id,
                    name: String(it.name || it.product_name || it.product_id),
                    quantity: Math.round(qty * 1000) / 1000,
                    unit: String(it.unit || 'Kg'),
                    unit_price: Number(it.unit_price || 0),
                    variant_label: variantLabel,
                });
            }
        }
        return map;
    };

    const origMap = aggregate(originalItems);
    const currMap = aggregate(currentItems);

    const added: B2BOrderEditDiffItem[] = [];
    const adjusted: B2BOrderEditAdjustedItem[] = [];
    const removed: B2BOrderEditRemovedItem[] = [];

    let previousTotal = 0;
    let nextTotal = 0;

    for (const orig of origMap.values()) {
        previousTotal += orig.quantity * orig.unit_price;
        const curr = currMap.get(orig.lineKey);
        if (!curr) {
            removed.push({
                lineKey: orig.lineKey,
                product_id: orig.product_id,
                name: orig.name,
                previousQty: orig.quantity,
                unit: orig.unit,
                unit_price: orig.unit_price,
                variant_label: orig.variant_label,
            });
        } else if (Math.abs(curr.quantity - orig.quantity) > 0.0001) {
            adjusted.push({
                lineKey: orig.lineKey,
                product_id: orig.product_id,
                name: curr.name,
                previousQty: orig.quantity,
                nextQty: curr.quantity,
                unit: curr.unit,
                unit_price: curr.unit_price,
                variant_label: curr.variant_label,
            });
        }
    }

    for (const curr of currMap.values()) {
        nextTotal += curr.quantity * curr.unit_price;
        if (!origMap.has(curr.lineKey)) {
            added.push({
                lineKey: curr.lineKey,
                product_id: curr.product_id,
                name: curr.name,
                quantity: curr.quantity,
                unit: curr.unit,
                unit_price: curr.unit_price,
                variant_label: curr.variant_label,
            });
        }
    }

    const roundedPrev = Math.round(previousTotal);
    const roundedNext = Math.round(nextTotal);
    const hasItemChanges = added.length > 0 || adjusted.length > 0 || removed.length > 0;

    return {
        added,
        adjusted,
        removed,
        hasItemChanges,
        previousTotal: roundedPrev,
        nextTotal: roundedNext,
        deltaTotal: roundedNext - roundedPrev,
    };
}
