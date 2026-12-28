import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
    ORDER_CANCELLATION_REASONS,
    canCancelOrder,
    extractOrderCancellationInfo,
    formatCancellationReasonLabel,
    matchesOrderAdminTask,
    matchesOrderPendingMail,
    validateOrderCancellationInput,
} from '@/lib/orders/orderCancellation';

describe('Escenario 672 — orderCancellation domain rules', () => {
    it('expone cliente_solicita_cancelacion como primera causal canónica', () => {
        assert.equal(ORDER_CANCELLATION_REASONS[0].code, 'cliente_solicita_cancelacion');
        assert.equal(ORDER_CANCELLATION_REASONS[0].label, 'Pedido cancelado por solicitud del cliente');
        assert.equal(ORDER_CANCELLATION_REASONS.length, 7);
    });

    it('canCancelOrder permite únicamente estados POR PROCESAR (pending_approval, pending, recibido)', () => {
        assert.deepEqual(canCancelOrder({ status: 'pending_approval' }), { allowed: true });
        assert.deepEqual(canCancelOrder({ status: 'pending' }), { allowed: true });
        assert.deepEqual(canCancelOrder({ status: 'recibido' }), { allowed: true });

        for (const status of ['para_compra', 'approved', 'picking', 'shipped', 'in_transit', 'delivered', 'cancelled']) {
            const res = canCancelOrder({ status });
            assert.equal(res.allowed, false, `Estado ${status} no debería ser cancelable`);
            if (!res.allowed) {
                assert.equal(res.code, 'ORDER_STATUS_NOT_CANCELLABLE');
            }
        }
    });

    it('canCancelOrder bloquea null, prepagados, facturados y lanzados con precedencia correcta', () => {
        const missing = canCancelOrder(null);
        assert.equal(missing.allowed, false);
        if (!missing.allowed) assert.equal(missing.code, 'ORDER_NOT_FOUND');

        const prepaid = canCancelOrder({
            status: 'pending_approval',
            payment_method: 'wompi',
            payment_status: 'paid',
            invoice_id: 'inv-1',
        });
        assert.equal(prepaid.allowed, false);
        if (!prepaid.allowed) assert.equal(prepaid.code, 'PREPAID_CANCEL_LOCKED');

        const invoicedById = canCancelOrder({ status: 'pending_approval', invoice_id: 'inv-1' });
        assert.equal(invoicedById.allowed, false);
        if (!invoicedById.allowed) assert.equal(invoicedById.code, 'ORDER_INVOICED_LOCKED');

        const invoicedByCut = canCancelOrder({ status: 'pending_approval', billing_cut_id: 'cut-1' });
        assert.equal(invoicedByCut.allowed, false);
        if (!invoicedByCut.allowed) assert.equal(invoicedByCut.code, 'ORDER_INVOICED_LOCKED');

        const invoicedByUnified = canCancelOrder({
            status: 'pending_approval',
            logistics_data: { unified_invoice_id: 'uni-1' },
        });
        assert.equal(invoicedByUnified.allowed, false);
        if (!invoicedByUnified.allowed) assert.equal(invoicedByUnified.code, 'ORDER_INVOICED_LOCKED');

        const withSnapshot = canCancelOrder({
            status: 'pending_approval',
            logistics_data: { dispatch_snapshot: { version: 1, items: [] } },
        });
        assert.equal(withSnapshot.allowed, false);
        if (!withSnapshot.allowed) assert.equal(withSnapshot.code, 'ORDER_LAUNCHED_LOCKED');

        const withSpacesLock = canCancelOrder({
            status: 'pending_approval',
            logistics_data: { spaces_locked_at: '2026-12-27T10:00:00Z' },
        });
        assert.equal(withSpacesLock.allowed, false);
        if (!withSpacesLock.allowed) assert.equal(withSpacesLock.code, 'ORDER_LAUNCHED_LOCKED');
    });

    it('validateOrderCancellationInput exige tipificación válida, doble confirmación y nota >= 8 en otro', () => {
        const noReason = validateOrderCancellationInput({ reasonCode: '', confirmed: true });
        assert.equal(noReason.ok, false);
        if (!noReason.ok) assert.equal(noReason.code, 'CANCEL_REASON_REQUIRED');

        const invalidReason = validateOrderCancellationInput({ reasonCode: 'inventada', confirmed: true });
        assert.equal(invalidReason.ok, false);
        if (!invalidReason.ok) assert.equal(invalidReason.code, 'CANCEL_REASON_REQUIRED');

        const noConfirm = validateOrderCancellationInput({
            reasonCode: 'cliente_solicita_cancelacion',
            confirmed: false,
        });
        assert.equal(noConfirm.ok, false);
        if (!noConfirm.ok) assert.equal(noConfirm.code, 'CANCEL_CONFIRMATION_REQUIRED');

        const okClient = validateOrderCancellationInput({
            reasonCode: 'cliente_solicita_cancelacion',
            note: '   Llamó a las 7am   ',
            confirmed: true,
        });
        assert.equal(okClient.ok, true);
        if (okClient.ok) {
            assert.equal(okClient.reasonLabel, 'Pedido cancelado por solicitud del cliente');
            assert.equal(okClient.note, 'Llamó a las 7am');
        }

        const shortOtro = validateOrderCancellationInput({
            reasonCode: 'otro',
            note: 'corto',
            confirmed: true,
        });
        assert.equal(shortOtro.ok, false);
        if (!shortOtro.ok) assert.equal(shortOtro.code, 'CANCEL_NOTE_REQUIRED');

        const okOtro = validateOrderCancellationInput({
            reasonCode: 'otro',
            note: 'Cliente reprogramó para la próxima semana',
            confirmed: true,
        });
        assert.equal(okOtro.ok, true);
    });

    it('extractOrderCancellationInfo y formatCancellationReasonLabel leen metadata de cancelación', () => {
        assert.equal(extractOrderCancellationInfo(null), null);
        assert.equal(
            formatCancellationReasonLabel('cliente_solicita_cancelacion'),
            'Pedido cancelado por solicitud del cliente'
        );

        const extracted = extractOrderCancellationInfo({
            cancellation: {
                reason_code: 'cliente_solicita_cancelacion',
                reason_label: 'Pedido cancelado por solicitud del cliente',
                note: 'Confirmado por WhatsApp',
                cancelled_by_name: 'Admin',
                cancelled_at: '2026-12-27T18:00:00Z',
            },
        });
        assert.ok(extracted);
        assert.equal(extracted.short_label, 'CANCELADO POR CLIENTE');
        assert.equal(extracted.note, 'Confirmado por WhatsApp');
    });

    it('matchesOrderPendingMail distingue exactamente #1088 vs #108 y evita colisiones por monto/fecha', () => {
        assert.equal(
            matchesOrderPendingMail(
                { subject: 'Confirmación pedido', template: { data: { order_number: '#1088' } } },
                { sequenceId: 1088, friendlyId: '2712_1088' }
            ),
            true
        );
        assert.equal(
            matchesOrderPendingMail(
                { subject: '[PEDIDO CORREGIDO] Remisión Nº #2712_1088 - FruFresco' },
                { sequenceId: 1088, friendlyId: '2712_1088' }
            ),
            true
        );
        assert.equal(
            matchesOrderPendingMail(
                { subject: 'Confirmación Pedido N° #108 - FruFresco', template: { data: { order_number: '#108' } } },
                { sequenceId: 1088, friendlyId: '2712_1088' }
            ),
            false
        );
        assert.equal(
            matchesOrderPendingMail(
                { subject: 'Tu pedido por $1088 pesos el 27/12' },
                { sequenceId: 1088, friendlyId: '2712_1088' }
            ),
            false
        );
    });

    it('matchesOrderAdminTask matchea related_entity_id, PED-45, #45 y shortId sin falso positivo en #450', () => {
        assert.equal(
            matchesOrderAdminTask(
                { related_entity_id: 'abc12345-0000-0000-0000-000000000000', title: 'Otra tarea' },
                { orderId: 'abc12345-0000-0000-0000-000000000000', sequenceId: 45 }
            ),
            true
        );
        assert.equal(
            matchesOrderAdminTask(
                { title: 'Asignar precio Pedido PED-45', description: 'Remisión $0' },
                { orderId: 'abc12345-0000-0000-0000-000000000000', sequenceId: 45 }
            ),
            true
        );
        assert.equal(
            matchesOrderAdminTask(
                { title: 'Pedido #450 ($0)', description: 'Otro pedido' },
                { orderId: 'zzzzzzzz-0000-0000-0000-000000000000', sequenceId: 45 }
            ),
            false
        );
    });
});
