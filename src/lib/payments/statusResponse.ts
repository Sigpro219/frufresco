export interface PaymentStatusPayloadInput {
    status: string;
    payment_status?: string | null;
    amount_in_cents?: number;
    currency?: string;
    reference?: string;
    order_id?: string;
    order_sequence?: string | number | null;
    order_created_at?: string;
    delivery_date?: string | null;
    payment_method_type?: string;
}

export function formatPaymentStatusPayload(
    input: PaymentStatusPayloadInput,
    isAuthenticated: boolean
) {
    if (!isAuthenticated) {
        return {
            status: input.status,
            payment_status: input.payment_status || 'Pendiente',
            order_sequence: input.order_sequence ?? null,
        };
    }

    return {
        status: input.status,
        payment_status: input.payment_status || 'Pendiente',
        amount_in_cents: input.amount_in_cents ?? 0,
        currency: input.currency || 'COP',
        reference: input.reference || '',
        order_id: input.order_id || '',
        order_sequence: input.order_sequence ?? null,
        order_created_at: input.order_created_at || '',
        delivery_date: input.delivery_date ?? null,
        payment_method_type: input.payment_method_type || 'ONLINE',
    };
}
