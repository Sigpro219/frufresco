import test from 'node:test';
import assert from 'node:assert/strict';
import {
    resolveB2BHumanStatus,
    classifyB2BDocumentKind,
    computeOrderCreditNotesAndNet,
    isB2BOrderEligibleForNovelty,
    normalizeB2BPhoneticText,
    matchesB2BInvoiceOmnibox,
    sortB2BInvoiceRows,
    computeB2BInvoicePillCounts,
    type B2BInvoiceListRow,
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

function makeMockRow(overrides: Partial<B2BInvoiceListRow>): B2BInvoiceListRow {
    return {
        id: 'id-1',
        sequence_id: 1000,
        friendly_id: '1212_1000',
        profile_id: 'prof-1',
        branch_name: 'Sede Norte',
        created_at: '2026-12-12T10:00:00Z',
        delivery_date: '2026-12-12',
        effective_date: '2026-12-12',
        status: 'delivered',
        payment_status: null,
        purchase_order_number: null,
        shipping_address: 'Calle 100',
        subtotal: 100000,
        tax: 0,
        total: 100000,
        document_kind: 'invoice',
        invoice_number: 'FV-71000',
        invoice_id: 'inv-1',
        is_consolidated_invoice: false,
        credit_notes: [],
        credit_note_total: 0,
        net_total: 100000,
        pqr_count: 0,
        pqr_open_count: 0,
        is_unpriced_off_agreement: false,
        can_report_novelty: true,
        items_count: 5,
        document_url: null,
        ...overrides,
    };
}

test('Escenario 687: Omnibox fonético NFD, #ID, @tag, AND y OR funcionan correctamente', () => {
    assert.equal(normalizeB2BPhoneticText('  Policía   Céntro Zúñiga '), 'polisia sentro suniga');

    const r1 = makeMockRow({
        id: 'r1',
        sequence_id: 3162,
        friendly_id: '1212_3162',
        invoice_number: 'FV-71077',
        branch_name: 'Policía Nacional Centro',
        pqr_count: 1,
        pqr_open_count: 1,
        credit_notes: [{ number: 'DMC-49', amount: 4900, status: 'issued' }],
        credit_note_total: 4900,
    });
    const r2 = makeMockRow({
        id: 'r2',
        sequence_id: 3091,
        friendly_id: '1112_3091',
        invoice_number: null,
        document_kind: 'remission_zero',
        is_unpriced_off_agreement: true,
        net_total: 0,
        branch_name: 'CESAP Sur',
    });

    assert.equal(matchesB2BInvoiceOmnibox(r1, 'polisia sentro'), true);
    assert.equal(matchesB2BInvoiceOmnibox(r1, '#3162 @pqr'), true);
    assert.equal(matchesB2BInvoiceOmnibox(r1, '@nc'), true);
    assert.equal(matchesB2BInvoiceOmnibox(r2, '@cero'), true);
    assert.equal(matchesB2BInvoiceOmnibox(r2, '#3162, #3091'), true);
    assert.equal(matchesB2BInvoiceOmnibox(r2, '@pqr'), false);
});

test('Escenario 687: sortB2BInvoiceRows tri-estado y computeB2BInvoicePillCounts cuadran', () => {
    const a = makeMockRow({ id: 'a', sequence_id: 100, effective_date: '2026-12-10', net_total: 50000, invoice_number: 'FV-10' });
    const b = makeMockRow({ id: 'b', sequence_id: 200, effective_date: '2026-12-12', net_total: 200000, invoice_number: 'FV-2', pqr_open_count: 1 });
    const c = makeMockRow({ id: 'c', sequence_id: 150, effective_date: '2026-12-11', net_total: 0, document_kind: 'replacement', invoice_number: null });

    const neutral = sortB2BInvoiceRows([a, b, c], null, null);
    assert.deepEqual(neutral.map((r) => r.id), ['b', 'c', 'a']);

    const byAmountAsc = sortB2BInvoiceRows([a, b, c], 'amount', 'asc');
    assert.deepEqual(byAmountAsc.map((r) => r.id), ['c', 'a', 'b']);

    const byDocAsc = sortB2BInvoiceRows([a, b], 'document', 'asc');
    assert.deepEqual(byDocAsc.map((r) => r.id), ['b', 'a']); // numeric: FV-2 antes que FV-10

    const counts = computeB2BInvoicePillCounts([a, b, c]);
    assert.equal(counts.all, 3);
    assert.equal(counts.invoice, 2);
    assert.equal(counts.other, 1);
    assert.equal(counts.pqr, 1);
});
