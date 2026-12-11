import test from 'node:test';
import assert from 'node:assert/strict';
import {
    consolidateUnifiedInvoiceItems,
    consolidateWorldOfficeFvRows,
} from '../../src/lib/commercial/billingOrderUtils';

test('Escenario 604 GC-1: consolidateUnifiedInvoiceItems merges identical products across remissions, applies overweight & deducts billing_returns', () => {
    const orders = [
        {
            id: 'ord-1',
            sequence_id: 3090,
            logistics_data: { agreement_discount_pct: 0 },
            order_items: [
                {
                    id: 'it-1',
                    product_id: 'prod-platano',
                    quantity: 10,
                    picked_quantity: 12,
                    unit_price: 4000,
                    unit: 'Kg',
                    selected_options: { _charge_overweight: true },
                    products: { id: 'prod-platano', name: 'Plátano maduro', accounting_id: 158, iva_rate: 0, unit_of_measure: 'Kg' },
                },
                {
                    id: 'it-2',
                    product_id: 'prod-tomate',
                    quantity: 5,
                    unit_price: 5000,
                    unit: 'Kg',
                    products: { id: 'prod-tomate', name: 'Tomate chonto', accounting_id: 210, iva_rate: 0, unit_of_measure: 'Kg' },
                },
            ],
            billing_returns: [
                { id: 'ret-1', product_id: 'prod-tomate', quantity_returned: 2, status: 'approved', credit_note_number: null },
            ],
        },
        {
            id: 'ord-2',
            sequence_id: 3037,
            logistics_data: { agreement_discount_pct: 0 },
            order_items: [
                {
                    id: 'it-3',
                    product_id: 'prod-platano',
                    quantity: 8,
                    unit_price: 4000,
                    unit: 'Kg',
                    products: { id: 'prod-platano', name: 'Plátano maduro', accounting_id: 158, iva_rate: 0, unit_of_measure: 'Kg' },
                },
            ],
            billing_returns: [],
        },
    ];

    const consolidated = consolidateUnifiedInvoiceItems(orders);
    assert.equal(consolidated.length, 2);

    const platano = consolidated.find((l) => l.productId === 'prod-platano');
    assert.ok(platano);
    assert.equal(platano.accountingId, 158);
    assert.equal(platano.quantity, 20); // 12 (overweight) + 8
    assert.equal(platano.total, 80000);
    assert.deepEqual(platano.sourceOrderSeqs, [3090, 3037]);

    const tomate = consolidated.find((l) => l.productId === 'prod-tomate');
    assert.ok(tomate);
    assert.equal(tomate.quantity, 3); // 5 - 2 returned
    assert.equal(tomate.total, 15000);
});

test('Escenario 604 GC-2: consolidateWorldOfficeFvRows merges repeated FV lines sharing the same unified invoice number', () => {
    const rows = [
        { tipoDocumento: 'FV', numero: 1050, codigoProducto: 158, valorUnitario: 4000, unidadMedida: 'Kg', tarifaIva: 0, descuento: 0, cantidad: 12, valorBase: 48000, valorIva: 0, totalLinea: 48000 },
        { tipoDocumento: 'FV', numero: 1050, codigoProducto: 158, valorUnitario: 4000, unidadMedida: 'Kg', tarifaIva: 0, descuento: 0, cantidad: 8, valorBase: 32000, valorIva: 0, totalLinea: 32000 },
        { tipoDocumento: 'FV', numero: 1051, codigoProducto: 158, valorUnitario: 4000, unidadMedida: 'Kg', tarifaIva: 0, descuento: 0, cantidad: 5, valorBase: 20000, valorIva: 0, totalLinea: 20000 },
    ];

    const merged = consolidateWorldOfficeFvRows(rows);
    assert.equal(merged.length, 2);
    assert.equal(merged[0].numero, 1050);
    assert.equal(merged[0].cantidad, 20);
    assert.equal(merged[0].totalLinea, 80000);
    assert.equal(merged[1].numero, 1051);
    assert.equal(merged[1].cantidad, 5);
});
