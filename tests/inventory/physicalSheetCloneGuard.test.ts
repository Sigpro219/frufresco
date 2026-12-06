import test from 'node:test';
import assert from 'node:assert/strict';
import {
    detectCrossColumnClone,
    extractOppositeColumnQuantities,
    getSheetCommitButtonLabel,
} from '../../src/lib/inventory/physicalSheetCloneGuard';

test('GC-2: getSheetCommitButtonLabel renders explicit destination column labels', () => {
    assert.equal(getSheetCommitButtonLabel(null, 5, false), 'Elige arriba el tipo de planilla');
    assert.equal(getSheetCommitButtonLabel('entrada', 116, false), 'Inyectar 116 filas en COMPRAS (Col G)');
    assert.equal(getSheetCommitButtonLabel('inv_manual', 116, false), 'Inyectar 116 filas en CONTEO FÍSICO (Col T)');
    assert.equal(
        getSheetCommitButtonLabel('desperdicio', 4, false),
        'Inyectar 4 filas en DESPERDICIO / BASURA (Cols Q-R)'
    );
    assert.equal(getSheetCommitButtonLabel('donaciones', 2, false), 'Inyectar 2 filas en DONACIONES (Col X)');
});

test('GC-3a: detects clone when Col G already has identical quantities and operator submits Col T', () => {
    const oppMap = extractOppositeColumnQuantities(
        [
            { product_id: 'p-663', reference_type: 'purchase_reception', quantity: 202, notes: 'Col G: 202' },
            { product_id: 'p-3', reference_type: 'purchase_reception', quantity: 0.7, notes: 'Col G: 0.7' },
            { product_id: 'p-4', reference_type: 'purchase_reception', quantity: 1, notes: 'Col G: 1' },
            { product_id: 'p-sb', reference_type: 'sandbox_purchase_reception', quantity: 99, notes: '[SANDBOX]' },
        ],
        'G'
    );

    const res = detectCrossColumnClone({
        targetColumn: 'T',
        oppositeQuantitiesByProductId: oppMap,
        items: [
            { productId: 'p-663', targetColumn: 'T', totalQuantity: 202 },
            { productId: 'p-3', targetColumn: 'T', totalQuantity: 0.7 },
            { productId: 'p-4', targetColumn: 'T', totalQuantity: 1 },
            { productId: 'p-9', targetColumn: 'T', totalQuantity: 5 },
        ],
    });

    assert.equal(res.isSuspicious, true);
    assert.equal(res.matchedCount, 3);
    assert.equal(res.evaluatedCount, 4);
    assert.equal(res.oppositeColumn, 'G');
});

test('GC-3b: reads Col T from BLIND_COUNT_META even though SQL quantity is 0', () => {
    const oppMap = extractOppositeColumnQuantities(
        [
            {
                product_id: 'p-663',
                reference_type: 'blind_count_shift_close',
                quantity: 0,
                notes: '[ORIGEN: PHYSICAL_SHEET_OCR] Col T: 202.00 [BLIND_COUNT_META: {"counted_quantity":202}]',
            },
            {
                product_id: 'p-3',
                reference_type: 'blind_count_shift_close',
                quantity: 0,
                notes: '[ORIGEN: PHYSICAL_SHEET_OCR] Col T: 0.70 [BLIND_COUNT_META: {"counted_quantity":0.7}]',
            },
            {
                product_id: 'p-4',
                reference_type: 'blind_count_shift_close',
                quantity: 0,
                notes: '[ORIGEN: PHYSICAL_SHEET_OCR] Col T: 1.00 [BLIND_COUNT_META: {"counted_quantity":1}]',
            },
        ],
        'T'
    );

    const res = detectCrossColumnClone({
        targetColumn: 'G',
        oppositeQuantitiesByProductId: oppMap,
        items: [
            { productId: 'p-663', targetColumn: 'G', totalQuantity: 202 },
            { productId: 'p-3', targetColumn: 'G', totalQuantity: 0.7 },
            { productId: 'p-4', targetColumn: 'G', totalQuantity: 1 },
        ],
    });

    assert.equal(res.isSuspicious, true);
    assert.equal(res.matchedCount, 3);
});

test('GC-4: does not trigger false positive when quantities differ (e.g. 2/5 match)', () => {
    const oppMap = extractOppositeColumnQuantities(
        [
            { product_id: 'p-1', reference_type: 'purchase_reception', quantity: 10, notes: '' },
            { product_id: 'p-2', reference_type: 'purchase_reception', quantity: 20, notes: '' },
            { product_id: 'p-3', reference_type: 'purchase_reception', quantity: 30, notes: '' },
            { product_id: 'p-4', reference_type: 'purchase_reception', quantity: 40, notes: '' },
            { product_id: 'p-5', reference_type: 'purchase_reception', quantity: 50, notes: '' },
        ],
        'G'
    );

    const res = detectCrossColumnClone({
        targetColumn: 'T',
        oppositeQuantitiesByProductId: oppMap,
        items: [
            { productId: 'p-1', targetColumn: 'T', totalQuantity: 10 },
            { productId: 'p-2', targetColumn: 'T', totalQuantity: 20 },
            { productId: 'p-3', targetColumn: 'T', totalQuantity: 12 },
            { productId: 'p-4', targetColumn: 'T', totalQuantity: 8 },
            { productId: 'p-5', targetColumn: 'T', totalQuantity: 5 },
        ],
    });

    assert.equal(res.isSuspicious, false);
    assert.equal(res.matchedCount, 2);
});
