import test from 'node:test';
import assert from 'node:assert/strict';
import {
    buildCurrentPricesSnapshot,
    evaluateOrderPreCutAudit,
    recalculateProjectedInvoiceNumbers,
    type PreCutAgreementPriceEntry,
} from '../../src/lib/commercial/preCutPriceAudit';

function makePriceMap(entries: Array<[string, number, string | null]>): Map<string, PreCutAgreementPriceEntry> {
    const map = new Map<string, PreCutAgreementPriceEntry>();
    for (const [productId, unitPrice, updatedAt] of entries) {
        map.set(productId, { unitPrice, updatedAt });
    }
    return map;
}

test('GC-F10-1: B2B order with discrepant price and older quote_items.updated_at is blocked (red) and FV renumbers contiguously when excluded', () => {
    const result = evaluateOrderPreCutAudit({
        order: {
            id: 'ord-1',
            sequence_id: 1001,
            created_at: '2026-12-10T14:00:00.000Z',
            delivery_date: '2026-12-11',
            type: 'b2b',
            logistics_data: null,
        },
        profile: {
            id: 'client-1',
            role: 'b2b_client',
            company_name: 'RESTAURANTE PRUEBA SAS',
        },
        parentProfile: null,
        agreementSourceLabel: 'Lista General Quincenal',
        agreementPrices: makePriceMap([['prod-1', 5000, '2026-12-01T10:00:00.000Z']]),
        items: [
            {
                id: 'item-1',
                product_id: 'prod-1',
                unit_price: 5800,
                products: { id: 'prod-1', name: 'Tomate Larga Vida', accounting_id: 130 },
            },
        ],
    });

    assert.equal(result.semaphore, 'red');
    assert.equal(result.blockingDiscrepancies.length, 1);
    assert.equal(result.blockingDiscrepancies[0].diffAmount, 800);
    assert.equal(result.blockingDiscrepancies[0].accountingId, 130);

    const renumbered = recalculateProjectedInvoiceNumbers(
        [
            { id: 'ord-2', projectedInvoiceNumber: 'FV-101' },
            { id: 'ord-3', projectedInvoiceNumber: 'FV-103' },
        ],
        'FV',
        100
    );
    assert.deepEqual(
        renumbered.map((o) => o.projectedInvoiceNumber),
        ['FV-100', 'FV-101']
    );
});

test('GC-F10-2: B2B order where quote_items.updated_at > order.created_at emits yellow warning and does not block cut', () => {
    const result = evaluateOrderPreCutAudit({
        order: {
            id: 'ord-2',
            sequence_id: 1002,
            created_at: '2026-12-10T10:00:00.000Z',
            delivery_date: '2026-12-11',
            type: 'b2b',
        },
        profile: {
            id: 'client-2',
            role: 'b2b_client',
            company_name: 'HOTEL PRUEBA SAS',
        },
        parentProfile: null,
        agreementSourceLabel: 'Lista General Quincenal',
        agreementPrices: makePriceMap([['prod-1', 5400, '2026-12-10T13:30:00.000Z']]),
        items: [
            {
                id: 'item-2',
                product_id: 'prod-1',
                unit_price: 5000,
                products: { id: 'prod-1', name: 'Tomate Larga Vida', accounting_id: 130 },
            },
        ],
    });

    assert.equal(result.semaphore, 'yellow');
    assert.equal(result.blockingDiscrepancies.length, 0);
    assert.equal(result.warningDiscrepancies.length, 1);
});

test('GC-F10-3: Commercial ratification stays green (validated_commercial) until a price drifts post-approval', () => {
    const snapshot = buildCurrentPricesSnapshot([{ id: 'item-3', unit_price: 6200 }]);

    const approved = evaluateOrderPreCutAudit({
        order: {
            id: 'ord-3',
            sequence_id: 1003,
            created_at: '2026-12-10T14:00:00.000Z',
            type: 'b2b',
            logistics_data: {
                pre_cut_price_audit: {
                    status: 'approved_by_commercial',
                    discrepancies: [],
                    approved_prices_snapshot: snapshot,
                },
            },
        },
        profile: { id: 'client-3', role: 'b2b_client', company_name: 'COLEGIO PRUEBA' },
        parentProfile: null,
        agreementSourceLabel: 'Acuerdo C3',
        agreementPrices: makePriceMap([['prod-1', 5000, '2026-12-01T10:00:00.000Z']]),
        items: [
            {
                id: 'item-3',
                product_id: 'prod-1',
                unit_price: 6200,
                products: { id: 'prod-1', name: 'Tomate Larga Vida', accounting_id: 130 },
            },
        ],
    });
    assert.equal(approved.semaphore, 'validated_commercial');
    assert.equal(approved.approvalInvalidatedByDrift, false);

    // Now simulate post-approval price edit to 6900
    const drifted = evaluateOrderPreCutAudit({
        order: {
            id: 'ord-3',
            sequence_id: 1003,
            created_at: '2026-12-10T14:00:00.000Z',
            type: 'b2b',
            logistics_data: {
                pre_cut_price_audit: {
                    status: 'approved_by_commercial',
                    discrepancies: [],
                    approved_prices_snapshot: snapshot,
                },
            },
        },
        profile: { id: 'client-3', role: 'b2b_client', company_name: 'COLEGIO PRUEBA' },
        parentProfile: null,
        agreementSourceLabel: 'Acuerdo C3',
        agreementPrices: makePriceMap([['prod-1', 5000, '2026-12-01T10:00:00.000Z']]),
        items: [
            {
                id: 'item-3',
                product_id: 'prod-1',
                unit_price: 6900,
                products: { id: 'prod-1', name: 'Tomate Larga Vida', accounting_id: 130 },
            },
        ],
    });
    assert.equal(drifted.semaphore, 'red');
    assert.equal(drifted.approvalInvalidatedByDrift, true);
});

test('GC-F10-4: B2C Hogar, Gift, Replacement, Open Consumption, and Off-Agreement Priced orders are exempt (green)', () => {
    const basePrices = makePriceMap([['prod-1', 5000, '2026-12-01T10:00:00.000Z']]);
    const baseItems = [
        { id: 'i1', product_id: 'prod-1', unit_price: 9000, products: { id: 'prod-1', name: 'Tomate', accounting_id: 130 } },
    ];

    // B2C
    assert.equal(
        evaluateOrderPreCutAudit({
            order: { id: 'o-b2c', type: 'b2c' },
            profile: { id: 'p1', role: 'b2c_client', company_name: null },
            parentProfile: null,
            agreementSourceLabel: null,
            agreementPrices: basePrices,
            items: baseItems,
        }).semaphore,
        'green'
    );

    // Gift
    assert.equal(
        evaluateOrderPreCutAudit({
            order: { id: 'o-gift', type: 'b2b', logistics_data: { is_gift_remission: true } },
            profile: { id: 'p2', role: 'b2b_client', company_name: 'MATRIZ OBSEQUIOS' },
            parentProfile: null,
            agreementSourceLabel: null,
            agreementPrices: basePrices,
            items: baseItems,
        }).semaphore,
        'green'
    );

    // Replacement
    assert.equal(
        evaluateOrderPreCutAudit({
            order: { id: 'o-rep', type: 'b2b', origin_source: 'customer_service' },
            profile: { id: 'p3', role: 'b2b_client', company_name: 'EMPRESA SAS' },
            parentProfile: null,
            agreementSourceLabel: null,
            agreementPrices: basePrices,
            items: baseItems,
        }).semaphore,
        'green'
    );

    // Open Consumption
    assert.equal(
        evaluateOrderPreCutAudit({
            order: { id: 'o-open', type: 'b2b', admin_notes: 'CONSUMO ABIERTO' },
            profile: { id: 'p4', role: 'b2b_client', company_name: 'EMPRESA SAS' },
            parentProfile: null,
            agreementSourceLabel: null,
            agreementPrices: basePrices,
            items: baseItems,
        }).semaphore,
        'green'
    );

    // Off-Agreement Priced
    assert.equal(
        evaluateOrderPreCutAudit({
            order: { id: 'o-off', type: 'b2b', logistics_data: { is_off_agreement_split: true, off_agreement_priced: true } },
            profile: { id: 'p5', role: 'b2b_client', company_name: 'EMPRESA SAS' },
            parentProfile: null,
            agreementSourceLabel: null,
            agreementPrices: basePrices,
            items: baseItems,
        }).semaphore,
        'green'
    );
});

test('Escenario 639 GC-1: Caso real #3124 RESTAURANTES WOK (acuerdo modificado después de crear pedido) expone orderCreatedAt y warningDiscrepancies', () => {
    const wokPrices = new Map([
        ['prod-106', { unitPrice: 4900, updatedAt: '2026-12-12T13:58:01.839Z' }],
    ]);

    const res = evaluateOrderPreCutAudit({
        order: {
            id: 'order-3124',
            sequence_id: 3124,
            created_at: '2026-12-11T21:03:25.000Z',
            type: 'b2b',
        },
        profile: { id: 'wok-id', role: 'b2b_client', company_name: 'RESTAURANTES WOK' },
        parentProfile: null,
        agreementSourceLabel: 'Acuerdo #195',
        agreementPrices: wokPrices,
        items: [
            {
                id: 'item-106',
                product_id: 'prod-106',
                unit_price: 4800,
                products: { id: 'prod-106', name: 'Cebolla cabezona blanca', accounting_id: 106 },
            },
        ],
    });

    assert.equal(res.semaphore, 'yellow');
    assert.equal(res.orderCreatedAt, '2026-12-11T21:03:25.000Z');
    assert.equal(res.blockingDiscrepancies.length, 0);
    assert.equal(res.warningDiscrepancies.length, 1);
    assert.equal(res.warningDiscrepancies[0].agreementUpdatedAt, '2026-12-12T13:58:01.839Z');
    assert.equal(res.warningDiscrepancies[0].diffAmount, -100);
});

test('Escenario 639 GC-2: Confirmación consciente de precio de remisión desbloquea corte y detecta drift si cambia el precio', () => {
    const wokPrices = new Map([
        ['prod-106', { unitPrice: 4900, updatedAt: '2026-12-12T13:58:01.839Z' }],
    ]);

    const persistedConfirm = {
        status: 'approved_by_commercial' as const,
        action: 'confirm_remission_price' as const,
        discrepancies: [],
        approved_prices_snapshot: { 'item-106': 4800 },
    };

    const validated = evaluateOrderPreCutAudit({
        order: {
            id: 'order-3124',
            sequence_id: 3124,
            created_at: '2026-12-11T21:03:25.000Z',
            type: 'b2b',
            logistics_data: { pre_cut_price_audit: persistedConfirm },
        },
        profile: { id: 'wok-id', role: 'b2b_client', company_name: 'RESTAURANTES WOK' },
        parentProfile: null,
        agreementSourceLabel: 'Acuerdo #195',
        agreementPrices: wokPrices,
        items: [
            {
                id: 'item-106',
                product_id: 'prod-106',
                unit_price: 4800,
                products: { id: 'prod-106', name: 'Cebolla cabezona blanca', accounting_id: 106 },
            },
        ],
    });

    assert.equal(validated.semaphore, 'validated_commercial');
    assert.match(validated.reason || '', /Confirmado por Facturación/);
    assert.equal(validated.approvalInvalidatedByDrift, false);

    // Drift: si el precio del ítem cambia a $4.700 después de confirmar, vuelve a bloquear ('yellow')
    const drifted = evaluateOrderPreCutAudit({
        order: {
            id: 'order-3124',
            sequence_id: 3124,
            created_at: '2026-12-11T21:03:25.000Z',
            type: 'b2b',
            logistics_data: { pre_cut_price_audit: persistedConfirm },
        },
        profile: { id: 'wok-id', role: 'b2b_client', company_name: 'RESTAURANTES WOK' },
        parentProfile: null,
        agreementSourceLabel: 'Acuerdo #195',
        agreementPrices: wokPrices,
        items: [
            {
                id: 'item-106',
                product_id: 'prod-106',
                unit_price: 4700,
                products: { id: 'prod-106', name: 'Cebolla cabezona blanca', accounting_id: 106 },
            },
        ],
    });

    assert.equal(drifted.semaphore, 'yellow');
    assert.equal(drifted.approvalInvalidatedByDrift, true);
});
