export const LOCKED_PAYMENT_STATUSES = new Set(['pagado', 'paid', 'approved']);

export const MONETARY_UPDATE_KEYS = [
    'total',
    'subtotal',
    'tax',
    'total_weight_kg',
    'delivery_fee',
] as const;

export const LOGISTICS_ONLY_UPDATE_KEYS = [
    'status',
    'delivery_date',
    'delivery_slot',
    'shipping_address',
    'latitude',
    'longitude',
    'geocoding_status',
    'purchase_order_number',
    'admin_notes',
    'special_notes',
    'logistics_data',
    'is_manual_delivery',
    'manual_delivery_time',
    'manual_delivery_margin',
    'manual_delivery_note',
] as const;

export function isOrderMonetarilyLocked(
    order: { payment_status?: string | null } | null | undefined
): boolean {
    if (!order?.payment_status) return false;
    return LOCKED_PAYMENT_STATUSES.has(String(order.payment_status).trim().toLowerCase());
}

export type PrepaidValidationResult =
    | { allowed: true }
    | { allowed: false; code: string; error: string };

export function validatePrepaidOrderUpdate(params: {
    previousOrder: {
        payment_status?: string | null;
        profile_id?: string | null;
        logistics_data?: Record<string, unknown> | null;
    } | null | undefined;
    updates?: Record<string, unknown> | null;
    idsToDelete?: unknown[];
    itemsToUpsert?: unknown[];
}): PrepaidValidationResult {
    const { previousOrder, updates, idsToDelete = [], itemsToUpsert = [] } = params;

    if (!isOrderMonetarilyLocked(previousOrder)) {
        return { allowed: true };
    }

    if (Array.isArray(idsToDelete) && idsToDelete.length > 0) {
        return {
            allowed: false,
            code: 'PREPAID_ITEMS_LOCKED',
            error: 'Pedido prepagado bloqueado: no se pueden eliminar ítems. Gestiona devoluciones por PQR / Nota Crédito.',
        };
    }

    if (Array.isArray(itemsToUpsert) && itemsToUpsert.length > 0) {
        return {
            allowed: false,
            code: 'PREPAID_ITEMS_LOCKED',
            error: 'Pedido prepagado bloqueado: no se pueden agregar ni modificar ítems o precios. Crea un pedido adicional separado.',
        };
    }

    if (!updates || typeof updates !== 'object') {
        return { allowed: true };
    }

    if (typeof updates.status === 'string' && updates.status.trim().toLowerCase() === 'cancelled') {
        return {
            allowed: false,
            code: 'PREPAID_CANCEL_LOCKED',
            error: 'Pedido prepagado bloqueado: no se puede cancelar directamente sin Nota Crédito / Reembolso.',
        };
    }

    if (
        updates.profile_id !== undefined &&
        updates.profile_id !== null &&
        String(updates.profile_id) !== String(previousOrder?.profile_id ?? '')
    ) {
        return {
            allowed: false,
            code: 'PREPAID_CLIENT_LOCKED',
            error: 'Pedido prepagado bloqueado: no se puede reasignar el cliente pagador.',
        };
    }

    if (updates.logistics_data && typeof updates.logistics_data === 'object') {
        const nextLog = updates.logistics_data as Record<string, unknown>;
        const prevLog = (previousOrder?.logistics_data || {}) as Record<string, unknown>;
        if (
            (nextLog.is_replacement === true && prevLog.is_replacement !== true) ||
            (nextLog.document_type_override === 'gift_remission' &&
                prevLog.document_type_override !== 'gift_remission')
        ) {
            return {
                allowed: false,
                code: 'PREPAID_REPLACEMENT_LOCKED',
                error: 'Pedido prepagado bloqueado: no se puede convertir a Reposición ni Remisión de Obsequio ($0 COP).',
            };
        }
    }

    for (const key of MONETARY_UPDATE_KEYS) {
        if (updates[key] !== undefined) {
            return {
                allowed: false,
                code: 'PREPAID_TOTALS_LOCKED',
                error: `Pedido prepagado bloqueado: no se permite modificar '${key}' ni recalcular totales.`,
            };
        }
    }

    return { allowed: true };
}
