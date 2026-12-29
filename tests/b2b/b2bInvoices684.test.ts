import test from 'node:test';
import assert from 'node:assert/strict';
import {
    resolveB2BHumanStatus,
    classifyB2BDocumentKind,
    computeOrderCreditNotesAndNet,
    isB2BOrderEligibleForNovelty,
} from '@/lib/b2b/b2bInvoiceStatus';

test('resolveB2BHumanStatus mapea estados reales sin exponer enums internos crudos', () => {
    const pending = resolveB2BHumanStatus('pending_approval');
    assert.equal(pending.labelEs, 'Recibido');
    assert.equal(pending.canReportNovelty, false);

    const prep = resolveB2BHumanStatus('para_compra');
    assert.equal(prep.labelEs, 'En alistamiento');
    assert.equal(prep.canReportNovelty, false);

    const picking = resolveB2BHumanStatus('picking');
    assert.equal(picking.labelEs, 'En alistamiento');
    assert.equal(picking.canReportNovelty, false);

    const route = resolveB2BHumanStatus('in_transit');
    assert.equal(route.labelEs, 'En ruta');
    assert.equal(route.canReportNovelty, true);

    const delivered = resolveB2BHumanStatus('delivered');
    assert.equal(delivered.labelEs, 'Entregado');
    assert.equal(delivered.canReportNovelty, true);

    const billingOnly = resolveB2BHumanStatus('billing_only');
    assert.equal(billingOnly.labelEs, 'Entregado');
    assert.equal(billingOnly.canReportNovelty, true);

    const unknown = resolveB2BHumanStatus('custom_unknown_state');
    assert.equal(unknown.labelEs, 'En proceso');
    assert.equal(unknown.canReportNovelty, false);
});

test('classifyB2BDocumentKind distingue factura, remisión, remisión $0, reposición y obsequio', () => {
    const inv = classifyB2BDocumentKind(
        {
            id: 'ord-1',
            type: 'b2b',
            total: 120000,
            profile: { role: 'b2b_client', document_type: 'invoice' },
        },
        'FV-10421'
    );
    assert.equal(inv.documentKind, 'invoice');
    assert.equal(inv.isUnpricedOffAgreement, false);

    const rem = classifyB2BDocumentKind(
        {
            id: 'ord-2',
            type: 'b2b',
            total: 85000,
            profile: { role: 'b2b_client', document_type: 'remission' },
        },
        null
    );
    assert.equal(rem.documentKind, 'remission');
    assert.equal(rem.isUnpricedOffAgreement, false);

    const remZero = classifyB2BDocumentKind(
        {
            id: 'ord-3',
            type: 'b2b',
            total: 0,
            logistics_data: { is_off_agreement_split: true },
            profile: { role: 'b2b_client', document_type: 'remission' },
        },
        null
    );
    assert.equal(remZero.documentKind, 'remission_zero');
    assert.equal(remZero.isUnpricedOffAgreement, true);

    const rep = classifyB2BDocumentKind(
        {
            id: 'ord-4',
            type: 'b2b',
            origin_source: 'customer_service',
            total: 0,
            profile: { role: 'b2b_client' },
        },
        null
    );
    assert.equal(rep.documentKind, 'replacement');
    assert.equal(rep.isUnpricedOffAgreement, false);

    const gift = classifyB2BDocumentKind(
        {
            id: 'ord-5',
            type: 'b2b',
            total: 0,
            logistics_data: { is_gift_remission: true },
            profile: { role: 'b2b_client' },
        },
        null
    );
    assert.equal(gift.documentKind, 'gift');
    assert.equal(gift.isUnpricedOffAgreement, false);
});

test('computeOrderCreditNotesAndNet deduplica NC entre billing_invoices y billing_returns y usa piso 0', () => {
    const res = computeOrderCreditNotesAndNet(
        100000,
        [
            { id: 'nc-1', invoice_number: 'DMC-101', total_final: -25000 },
            { id: 'nc-1-dup', invoice_number: 'dmc-101', total_final: -25000 },
        ],
        [
            { status: 'approved', credit_note_number: 'DMC-101', calculated_amount: 25000 },
            { status: 'pending_review', credit_note_number: 'DMC-102', calculated_amount: 15000 },
            { status: 'rejected', credit_note_number: 'DMC-999', calculated_amount: 50000 },
        ]
    );

    assert.equal(res.creditNotes.length, 2);
    assert.equal(res.creditNoteTotal, 40000);
    assert.equal(res.netTotal, 60000);

    const floorRes = computeOrderCreditNotesAndNet(
        20000,
        [{ id: 'nc-2', invoice_number: 'DMC-200', total_final: -35000 }],
        []
    );
    assert.equal(floorRes.creditNoteTotal, 35000);
    assert.equal(floorRes.netTotal, 0);
});

test('isB2BOrderEligibleForNovelty habilita operación híbrida manual y bloquea futuros/cancelados', () => {
    const today = '2026-12-28';

    assert.equal(
        isB2BOrderEligibleForNovelty({ status: 'cancelled', effectiveDate: '2026-12-24', hasInvoice: true, todayBogota: today }),
        false
    );

    assert.equal(
        isB2BOrderEligibleForNovelty({ status: 'para_compra', effectiveDate: '2026-12-24', hasInvoice: false, todayBogota: today }),
        true
    );

    assert.equal(
        isB2BOrderEligibleForNovelty({ status: 'pending', effectiveDate: '2026-12-28', hasInvoice: false, todayBogota: today }),
        true
    );

    assert.equal(
        isB2BOrderEligibleForNovelty({ status: 'pending', effectiveDate: '2026-12-30', hasInvoice: false, todayBogota: today }),
        false
    );

    assert.equal(
        isB2BOrderEligibleForNovelty({ status: 'pending', effectiveDate: '2026-12-30', hasInvoice: true, todayBogota: today }),
        true
    );

    assert.equal(
        isB2BOrderEligibleForNovelty({ status: 'delivered', effectiveDate: '2026-12-30', hasInvoice: false, todayBogota: today }),
        true
    );
});
