import { isOrderLaunchedForEditGuard, isPendingReleaseStatus } from './dispatchSnapshot';
import { isOrderAlreadyInvoiced } from './postInvoiceAdjustmentGuard';
import { isOrderMonetarilyLocked } from './prepaidLock';

export const ORDER_CANCELLATION_REASONS = [
    {
        code: 'cliente_solicita_cancelacion',
        label: 'Pedido cancelado por solicitud del cliente',
        shortLabel: 'CANCELADO POR CLIENTE',
    },
    {
        code: 'pedido_duplicado',
        label: 'Pedido duplicado',
        shortLabel: 'DUPLICADO',
    },
    {
        code: 'error_digitacion',
        label: 'Error de digitación / carga',
        shortLabel: 'ERROR DIGITACIÓN',
    },
    {
        code: 'bloqueo_cartera',
        label: 'Bloqueo de cartera o saldo en mora',
        shortLabel: 'CARTERA / MORA',
    },
    {
        code: 'sin_stock',
        label: 'Agotamiento de inventario / sin stock',
        shortLabel: 'SIN STOCK',
    },
    {
        code: 'pedido_vencido',
        label: 'Pedido vencido / fecha de entrega obsoleta',
        shortLabel: 'FECHA OBSOLETA',
    },
    {
        code: 'otro',
        label: 'Otro motivo (especificar)',
        shortLabel: 'OTRO MOTIVO',
    },
] as const;

export type OrderCancellationReasonCode = (typeof ORDER_CANCELLATION_REASONS)[number]['code'];

export interface OrderCancellationReasonMeta {
    code: OrderCancellationReasonCode;
    label: string;
    shortLabel: string;
}

export const ORDER_CANCELLATION_REASON_MAP: Record<
    OrderCancellationReasonCode,
    OrderCancellationReasonMeta
> = ORDER_CANCELLATION_REASONS.reduce(
    (acc, item) => {
        acc[item.code] = item;
        return acc;
    },
    {} as Record<OrderCancellationReasonCode, OrderCancellationReasonMeta>
);

export interface OrderCancellationRecord {
    reason_code: OrderCancellationReasonCode | string;
    reason_label: string;
    short_label?: string | null;
    note?: string | null;
    cancelled_by_id?: string | null;
    cancelled_by_name?: string | null;
    cancelled_at?: string | null;
    previous_status?: string | null;
    source?: string | null;
}

export type OrderCancellationCheckResult =
    | { allowed: true }
    | { allowed: false; code: string; error: string };

export type OrderCancellationValidationResult =
    | {
          ok: true;
          reasonCode: OrderCancellationReasonCode;
          reasonLabel: string;
          shortLabel: string;
          note: string | null;
      }
    | {
          ok: false;
          code: string;
          error: string;
      };

export interface CancellableOrderCandidate {
    id?: string | null;
    status?: string | null;
    payment_method?: string | null;
    payment_status?: string | null;
    created_at?: string | null;
    invoice_id?: string | null;
    billing_cut_id?: string | null;
    logistics_data?: Record<string, any> | null;
}

/**
 * Determina si un pedido puede cancelarse lógicamente desde el módulo de Pedidos.
 * Regla de negocio: SOLO pedidos en estado POR PROCESAR (`pending_approval`, `pending`, `recibido`),
 * que no estén prepagados, no estén facturados/en corte y no tengan snapshot/bloqueo operativo.
 */
export function canCancelOrder(
    order: CancellableOrderCandidate | null | undefined
): OrderCancellationCheckResult {
    if (!order) {
        return {
            allowed: false,
            code: 'ORDER_NOT_FOUND',
            error: 'Pedido no encontrado.',
        };
    }

    if (isOrderMonetarilyLocked(order)) {
        return {
            allowed: false,
            code: 'PREPAID_CANCEL_LOCKED',
            error: 'Pedido prepagado bloqueado: no se puede cancelar directamente sin Nota Crédito / Reembolso.',
        };
    }

    if (isOrderAlreadyInvoiced(order)) {
        return {
            allowed: false,
            code: 'ORDER_INVOICED_LOCKED',
            error: 'No se puede cancelar un pedido facturado o incluido en corte contable. Gestiona la anulación vía PQR / Nota Crédito.',
        };
    }

    if (!isPendingReleaseStatus(order.status)) {
        return {
            allowed: false,
            code: 'ORDER_STATUS_NOT_CANCELLABLE',
            error: 'Solo se pueden cancelar pedidos en estado POR PROCESAR (pendientes de aprobación). Los pedidos ya lanzados o en operación deben gestionarse mediante novedad o PQR.',
        };
    }

    if (isOrderLaunchedForEditGuard(order)) {
        return {
            allowed: false,
            code: 'ORDER_LAUNCHED_LOCKED',
            error: 'Este pedido ya tiene snapshot o bloqueo operativo de despacho y no puede cancelarse desde Pedidos.',
        };
    }

    return { allowed: true };
}

export function validateOrderCancellationInput(params: {
    reasonCode: unknown;
    note?: unknown;
    confirmed: unknown;
}): OrderCancellationValidationResult {
    const rawCode = typeof params.reasonCode === 'string' ? params.reasonCode.trim() : '';
    const meta = (ORDER_CANCELLATION_REASON_MAP as Record<string, OrderCancellationReasonMeta | undefined>)[rawCode];
    if (!meta) {
        return {
            ok: false,
            code: 'CANCEL_REASON_REQUIRED',
            error: 'Debes seleccionar una tipificación válida para cancelar el pedido.',
        };
    }

    const cleanedNote =
        typeof params.note === 'string'
            ? params.note.replace(/\s+/g, ' ').trim().slice(0, 500)
            : '';

    if (meta.code === 'otro' && cleanedNote.length < 8) {
        return {
            ok: false,
            code: 'CANCEL_NOTE_REQUIRED',
            error: 'Al seleccionar "Otro motivo", debes escribir una explicación de al menos 8 caracteres.',
        };
    }

    if (params.confirmed !== true) {
        return {
            ok: false,
            code: 'CANCEL_CONFIRMATION_REQUIRED',
            error: 'Debes marcar la casilla de doble confirmación para cancelar el pedido.',
        };
    }

    return {
        ok: true,
        reasonCode: meta.code,
        reasonLabel: meta.label,
        shortLabel: meta.shortLabel,
        note: cleanedNote.length > 0 ? cleanedNote : null,
    };
}

export function formatCancellationReasonLabel(
    code: string | null | undefined,
    fallback?: string | null
): string {
    const normalized = typeof code === 'string' ? code.trim() : '';
    const meta = (ORDER_CANCELLATION_REASON_MAP as Record<string, OrderCancellationReasonMeta | undefined>)[normalized];
    if (meta) return meta.label;
    if (typeof fallback === 'string' && fallback.trim().length > 0) return fallback.trim();
    return normalized || 'Sin tipificación';
}

export function extractOrderCancellationInfo(
    logisticsData: unknown
): OrderCancellationRecord | null {
    if (!logisticsData || typeof logisticsData !== 'object') return null;
    const raw = (logisticsData as Record<string, unknown>).cancellation;
    if (!raw || typeof raw !== 'object') return null;
    const rec = raw as Partial<OrderCancellationRecord>;
    if (!rec.reason_code && !rec.reason_label) return null;

    const reasonCode = typeof rec.reason_code === 'string' ? rec.reason_code : 'otro';
    const meta = (ORDER_CANCELLATION_REASON_MAP as Record<string, OrderCancellationReasonMeta | undefined>)[reasonCode];

    return {
        reason_code: reasonCode,
        reason_label:
            (typeof rec.reason_label === 'string' && rec.reason_label.trim()) ||
            meta?.label ||
            'Sin tipificación',
        short_label:
            (typeof rec.short_label === 'string' && rec.short_label.trim()) ||
            meta?.shortLabel ||
            'CANCELADO',
        note: typeof rec.note === 'string' && rec.note.trim() ? rec.note.trim() : null,
        cancelled_by_id: typeof rec.cancelled_by_id === 'string' ? rec.cancelled_by_id : null,
        cancelled_by_name: typeof rec.cancelled_by_name === 'string' ? rec.cancelled_by_name : null,
        cancelled_at: typeof rec.cancelled_at === 'string' ? rec.cancelled_at : null,
        previous_status: typeof rec.previous_status === 'string' ? rec.previous_status : null,
        source: typeof rec.source === 'string' && rec.source.trim() ? rec.source.trim() : null,
    };
}

function escapeRegex(value: string): string {
    return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function matchesOrderPendingMail(
    mailRow: {
        subject?: string | null;
        template?: { data?: { order_number?: string | number | null } | null } | null;
    },
    target: {
        sequenceId?: number | string | null;
        friendlyId?: string | null;
    }
): boolean {
    const seqStr =
        target.sequenceId !== null && target.sequenceId !== undefined && String(target.sequenceId).trim() !== ''
            ? String(target.sequenceId).trim()
            : '';
    const friendlyClean =
        typeof target.friendlyId === 'string' ? target.friendlyId.replace(/^#/, '').trim() : '';

    const rawTemplateOrderNum = mailRow?.template?.data?.order_number;
    if (rawTemplateOrderNum !== null && rawTemplateOrderNum !== undefined) {
        const tmplClean = String(rawTemplateOrderNum).replace(/^#/, '').trim().toLowerCase();
        if (tmplClean) {
            if (seqStr && tmplClean === seqStr.toLowerCase()) return true;
            if (friendlyClean && tmplClean === friendlyClean.toLowerCase()) return true;
        }
    }

    const subject = typeof mailRow?.subject === 'string' ? mailRow.subject : '';
    if (!subject) return false;

    if (friendlyClean.length >= 4) {
        const friendlyRegex = new RegExp(`(^|[^0-9A-Za-z])#?${escapeRegex(friendlyClean)}([^0-9A-Za-z]|$)`, 'i');
        if (friendlyRegex.test(subject)) return true;
    }

    if (/^\d+$/.test(seqStr)) {
        const seqRegex = new RegExp(`(^|[^0-9A-Za-z])(?:#|PED-)${escapeRegex(seqStr)}([^0-9A-Za-z]|$)`, 'i');
        if (seqRegex.test(subject)) return true;
    }

    return false;
}

export function matchesOrderAdminTask(
    task: {
        related_entity_id?: string | null;
        title?: string | null;
        description?: string | null;
    },
    target: {
        orderId: string;
        sequenceId?: number | string | null;
    }
): boolean {
    if (!task) return false;
    if (task.related_entity_id && String(task.related_entity_id) === String(target.orderId)) {
        return true;
    }

    const haystack = `${task.title || ''} ${task.description || ''}`;
    if (!haystack.trim()) return false;

    const seqStr =
        target.sequenceId !== null && target.sequenceId !== undefined && String(target.sequenceId).trim() !== ''
            ? String(target.sequenceId).trim()
            : '';

    if (/^\d+$/.test(seqStr)) {
        const seqRegex = new RegExp(`(^|[^0-9A-Za-z])(?:#|PED-)${escapeRegex(seqStr)}([^0-9A-Za-z]|$)`, 'i');
        if (seqRegex.test(haystack)) return true;
    }

    const shortId = typeof target.orderId === 'string' ? target.orderId.slice(0, 8) : '';
    if (shortId.length >= 8) {
        const shortRegex = new RegExp(`(^|[^0-9A-Za-z])${escapeRegex(shortId)}([^0-9A-Za-z]|$)`, 'i');
        if (shortRegex.test(haystack)) return true;
    }

    return false;
}
