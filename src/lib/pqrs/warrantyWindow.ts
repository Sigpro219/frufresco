import { diffBogotaDays, formatBogotaDate, getBogotaDateString } from '@/lib/dateUtils';

export type WarrantyStatus =
    | 'eligible'
    | 'not_delivered_yet'
    | 'expired'
    | 'cancelled'
    | 'pending_payment';

export interface OrderWarrantyEvaluation {
    eligible: boolean;
    status: WarrantyStatus;
    days_since_delivery: number | null;
    delivery_date: string | null;
    message: string | null;
}

/**
 * Ventana máxima de Garantía de Frescura en días calendario (America/Bogota).
 * 1 día cubre el día de entrega (D) y el día siguiente (D+1), es decir 24h operativas.
 */
export const WARRANTY_MAX_DAYS = 1;

const CANCELLED_STATUSES = new Set(['cancelled', 'canceled', 'rejected', 'voided']);
const FAILED_PAYMENT_STATUSES = new Set([
    'rechazado',
    'declined',
    'voided',
    'error',
    'failed',
    'cancelled',
    'canceled',
]);
const PAID_PAYMENT_STATUSES = new Set(['pagado', 'paid', 'approved']);

export function evaluateOrderWarranty(
    order: {
        status?: string | null;
        payment_method?: string | null;
        payment_status?: string | null;
        delivery_date?: string | null;
    },
    referenceDateBogota?: string
): OrderWarrantyEvaluation {
    const rawDelivery = order?.delivery_date ? String(order.delivery_date).trim() : '';
    const normalizedDelivery = rawDelivery ? getBogotaDateString(rawDelivery) : '';
    const safeDeliveryDate = /^\d{4}-\d{2}-\d{2}$/.test(normalizedDelivery) ? normalizedDelivery : null;

    const status = String(order?.status || '').toLowerCase().trim();
    const payStatus = String(order?.payment_status || '').toLowerCase().trim();
    const payMethod = String(order?.payment_method || '').toLowerCase().trim();

    if (CANCELLED_STATUSES.has(status) || FAILED_PAYMENT_STATUSES.has(payStatus)) {
        return {
            eligible: false,
            status: 'cancelled',
            days_since_delivery: null,
            delivery_date: safeDeliveryDate,
            message: 'Este pedido fue cancelado o rechazado y no aplica para garantía de frescura.',
        };
    }

    const isOnlineGateway =
        payMethod.includes('wompi') ||
        payMethod.includes('bold') ||
        payMethod.includes('pasarela') ||
        payMethod === 'online';

    if (status === 'pending_payment' || (isOnlineGateway && !PAID_PAYMENT_STATUSES.has(payStatus))) {
        return {
            eligible: false,
            status: 'pending_payment',
            days_since_delivery: null,
            delivery_date: safeDeliveryDate,
            message: 'Este pedido aún no tiene pago confirmado y no aplica para garantía.',
        };
    }

    const todayBogota = referenceDateBogota || getBogotaDateString();
    const daysSinceDelivery = safeDeliveryDate ? diffBogotaDays(safeDeliveryDate, todayBogota) : NaN;

    if (!safeDeliveryDate || Number.isNaN(daysSinceDelivery)) {
        return {
            eligible: false,
            status: 'not_delivered_yet',
            days_since_delivery: null,
            delivery_date: null,
            message: 'Tu pedido aún no tiene fecha de entrega confirmada. Podrás solicitar garantía una vez lo recibas.',
        };
    }

    if (daysSinceDelivery < 0) {
        const formattedDate = formatBogotaDate(safeDeliveryDate, { dateStyle: 'medium' }, safeDeliveryDate);
        return {
            eligible: false,
            status: 'not_delivered_yet',
            days_since_delivery: daysSinceDelivery,
            delivery_date: safeDeliveryDate,
            message: `Este pedido está programado para el ${formattedDate}. Podrás solicitar garantía de frescura una vez lo recibas.`,
        };
    }

    if (daysSinceDelivery > WARRANTY_MAX_DAYS) {
        return {
            eligible: false,
            status: 'expired',
            days_since_delivery: daysSinceDelivery,
            delivery_date: safeDeliveryDate,
            message: 'La garantía de frescura aplica dentro de las 24 horas posteriores a la entrega. Si tienes un caso especial, escríbenos por WhatsApp.',
        };
    }

    return {
        eligible: true,
        status: 'eligible',
        days_since_delivery: daysSinceDelivery,
        delivery_date: safeDeliveryDate,
        message: null,
    };
}
