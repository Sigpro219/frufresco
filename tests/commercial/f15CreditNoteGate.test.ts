import test from 'node:test';
import assert from 'node:assert/strict';
import {
    buildRejectedCreditNotePqrTag,
    groupPendingCreditNotesByPqr,
    isRoleAllowedToReviewCreditNotes,
} from '../../src/lib/commercial/creditNoteReviewUtils';
import { allocateReturnsAcrossOrderItems } from '../../src/lib/commercial/pqrAdjustmentEngine';
import { resolvePhysicalReturnEvidence } from '../../src/lib/ops/physicalReturnAdapter';

test('GC-F15-1: Multi-item Credit Notes group atomically by PQR and pending_review NC is ignored by pqrAdjustmentEngine', () => {
    const groups = groupPendingCreditNotesByPqr([
        {
            id: 'ret-1',
            order_id: 'ord-1',
            pqr_id: null,
            product_id: 'p1',
            calculated_amount: 12000,
            reason: '[NOTA CRÉDITO PQR #ab12cd34] CALIDAD: Tomate dañado',
            status: 'pending_review',
            source: 'pqr_nota_credito',
            created_at: '2026-12-10T10:00:00Z',
            orders: { id: 'ord-1', sequence_id: 2500, profiles: { company_name: 'RESTAURANTE A' } },
        },
        {
            id: 'ret-2',
            order_id: 'ord-1',
            pqr_id: null,
            product_id: 'p2',
            calculated_amount: 8000,
            reason: '[NOTA CRÉDITO PQR #ab12cd34] CALIDAD: Cebolla',
            status: 'pending_review',
            source: 'pqr_nota_credito',
            created_at: '2026-12-10T10:00:05Z',
            orders: { id: 'ord-1', sequence_id: 2500, profiles: { company_name: 'RESTAURANTE A' } },
        },
        {
            id: 'ret-3',
            order_id: 'ord-1',
            pqr_id: null,
            product_id: 'p3',
            calculated_amount: 5000,
            reason: '[AJUSTE PQR #ff990011]',
            status: 'pending_review',
            source: 'pqr_ajuste_factura_net',
            created_at: '2026-12-10T10:01:00Z',
        },
    ]);

    assert.equal(groups.length, 1);
    assert.deepEqual(groups[0].returnIds, ['ret-1', 'ret-2']);
    assert.equal(groups[0].totalAmount, 20000);
    assert.equal(groups[0].shortPqrId, 'ab12cd34');

    // pqrAdjustmentEngine must ignore pending_review NC
    const allocated = allocateReturnsAcrossOrderItems(
        [{ id: 'oi-1', product_id: 'p1', quantity: 10, unit_price: 5000 }],
        [
            {
                id: 'ret-1',
                product_id: 'p1',
                quantity_returned: 2,
                status: 'pending_review',
                source: 'pqr_nota_credito',
            },
        ]
    );
    assert.equal(allocated[0].creditNoteQuantity, 0);
});

test('GC-F15-2: RBAC prevents Quality/Operations roles from self-approving Credit Notes', () => {
    assert.equal(isRoleAllowedToReviewCreditNotes('customer_service'), false);
    assert.equal(isRoleAllowedToReviewCreditNotes('driver'), false);
    assert.equal(isRoleAllowedToReviewCreditNotes('picker'), false);
    assert.equal(isRoleAllowedToReviewCreditNotes('warehouse'), false);
    assert.equal(isRoleAllowedToReviewCreditNotes('b2b_client'), false);
    assert.equal(isRoleAllowedToReviewCreditNotes('admin'), true);
    assert.equal(isRoleAllowedToReviewCreditNotes('commercial'), true);
    assert.equal(isRoleAllowedToReviewCreditNotes('super_admin'), true);
});

test('GC-F15-3: Rejection tag includes Bogota date, actor and reason for urgent PQRS reopening', () => {
    const tag = buildRejectedCreditNotePqrTag({
        bogotaDate: '2026-12-10',
        actorName: 'Julissa Arevalo',
        reason: 'Falta acta firmada de devolución física',
    });
    assert.equal(
        tag,
        '[NC_RECHAZADA_COMERCIAL | 2026-12-10 | Por: Julissa Arevalo]: Falta acta firmada de devolución física'
    );
});

test('GC-F15-4: OPS physicalReturnAdapter reads [RETORNO_FISICO: SI/NO] cleanly in pending_ops_integration mode', () => {
    const resYes = resolvePhysicalReturnEvidence({
        orderId: 'ord-1',
        returnNotes: ['[RETORNO_FISICO: SI] | RCA: calidad'],
    });
    assert.equal(resYes.status, 'pending_ops_integration');
    assert.equal(resYes.tagDetected, 'SI');
    assert.equal(resYes.opsModuleConnected, false);

    const resNo = resolvePhysicalReturnEvidence({
        orderId: 'ord-1',
        returnNotes: ['[RETORNO_FISICO: NO] | RCA: calidad'],
    });
    assert.equal(resNo.status, 'pending_ops_integration');
    assert.equal(resNo.tagDetected, 'NO');
});
