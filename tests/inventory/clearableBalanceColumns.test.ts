import test from 'node:test';
import assert from 'node:assert/strict';
import {
    ClearableMovementLike,
    extractSheetBatchInfo,
    groupMovementsByClearableBatch,
    isClearableBalanceColumn,
    MANUAL_BATCH_KEY,
    matchesClearableBalanceColumn,
} from '../../src/lib/inventory/clearableBalanceColumns';

test('isClearableBalanceColumn permits only F, G, Q, T', () => {
    assert.equal(isClearableBalanceColumn('F'), true);
    assert.equal(isClearableBalanceColumn('G'), true);
    assert.equal(isClearableBalanceColumn('Q'), true);
    assert.equal(isClearableBalanceColumn('T'), true);

    assert.equal(isClearableBalanceColumn('E'), false);
    assert.equal(isClearableBalanceColumn('H'), false);
    assert.equal(isClearableBalanceColumn('M'), false);
    assert.equal(isClearableBalanceColumn('S'), false);
});

test('extractSheetBatchInfo normalizes multi-page CamScanner batches and manual adjustments', () => {
    const p1 = extractSheetBatchInfo('[ORIGEN: PHYSICAL_SHEET_OCR] Col G: 688 [Archivo: CamScanner 5-12-26 14.22 - Pág 4.jpg]');
    const p5 = extractSheetBatchInfo('[ORIGEN: PHYSICAL_SHEET_OCR] Col G: 565 [Archivo: CamScanner 5-12-26 14.22 - Pág 5.jpg]');
    assert.equal(p1.batchKey, p5.batchKey);
    assert.equal(p1.batchLabel, 'CamScanner 5-12-26 14.22');
    assert.equal(p1.isManual, false);

    const manual = extractSheetBatchInfo('[AJUSTE AUTORIZADO - YINA] Columna G: 300,00');
    assert.equal(manual.batchKey, MANUAL_BATCH_KEY);
    assert.equal(manual.isManual, true);
});

test('groupMovementsByClearableBatch isolates CamScanner vs WhatsApp Scan vs manual in Col G without touching Col T', () => {
    const movs: ClearableMovementLike[] = [
        {
            id: 'm1',
            type: 'entry',
            reference_type: 'purchase_reception',
            quantity: 565,
            notes: '[ORIGEN: PHYSICAL_SHEET_OCR] Col G: 565 [Archivo: CamScanner 5-12-26 14.22 - Pág 5.jpg]',
        },
        {
            id: 'm2',
            type: 'entry',
            reference_type: 'purchase_reception',
            quantity: 0.7,
            notes: '[ORIGEN: PHYSICAL_SHEET_OCR] Col G: 0.7 [Archivo: CamScanner 5-12-26 14.22 - Pág 7.jpg]',
        },
        {
            id: 'm3',
            type: 'entry',
            reference_type: 'purchase_reception',
            quantity: 20,
            notes: '[ORIGEN: PHYSICAL_SHEET_OCR] Col G: 20 [Archivo: WhatsApp Scan 2026-12-05 at 12.54.54 - Pág 1.jpg]',
        },
        {
            id: 'm4',
            type: 'entry',
            reference_type: 'purchase_reception',
            quantity: 300,
            notes: '[AJUSTE AUTORIZADO] Columna G: 300,00',
        },
        {
            id: 'm5',
            type: 'adjustment',
            reference_type: 'blind_count_shift_close',
            quantity: 0,
            notes: '[ORIGEN: PHYSICAL_SHEET_OCR] Col T: 565 [Archivo: CamScanner 5-12-26 14.22 - Pág 5.jpg] [BLIND_COUNT_META: {"counted_quantity":565}]',
        },
        {
            id: 'm6',
            type: 'entry',
            reference_type: 'purchase_reception',
            status_to: 'in_process',
            quantity: 99,
            notes: 'Excedente en cuarentena',
        },
    ];

    const colGBatches = groupMovementsByClearableBatch(movs, 'G', false);
    assert.equal(colGBatches.length, 3);
    assert.equal(colGBatches[0].batchLabel, 'CamScanner 5-12-26 14.22');
    assert.equal(colGBatches[0].count, 2);
    assert.equal(colGBatches[0].totalQuantity, 565.7);
    assert.deepEqual(colGBatches[0].movementIds, ['m1', 'm2']);

    assert.equal(colGBatches[1].batchLabel, 'WhatsApp Scan 2026-12-05 at 12.54.54');
    assert.equal(colGBatches[1].count, 1);

    assert.equal(colGBatches[2].batchKey, MANUAL_BATCH_KEY);
    assert.equal(colGBatches[2].totalQuantity, 300);
});

test('Sandbox isolation and sandbox_ prefix normalization work across F, G, Q, and T (including legacy Cruce a ciegas)', () => {
    const movs: ClearableMovementLike[] = [
        { id: 'f_sb', type: 'adjustment', reference_type: 'sandbox_correction', quantity: 5, notes: '[SANDBOX] test' },
        { id: 'f_prod', type: 'adjustment', reference_type: 'correction', quantity: 5, notes: 'prod' },
        { id: 'g_sb', type: 'entry', reference_type: 'sandbox_purchase_reception', quantity: 10, notes: '[SANDBOX]' },
        { id: 'q_sb', type: 'exit', reference_type: 'sandbox_waste_damage', quantity: -2, notes: '[SANDBOX]' },
        { id: 't_sb', type: 'adjustment', reference_type: 'sandbox_blind_count_shift_close', quantity: 0, notes: '[SANDBOX] [BLIND_COUNT_META: {"counted_quantity":42}]' },
        { id: 't_legacy', type: 'adjustment', reference_type: 'manual', quantity: 0, notes: 'Cruce a ciegas fin de turno | Contado: 15,00' },
    ];

    assert.equal(matchesClearableBalanceColumn(movs[0], 'F', true), true);
    assert.equal(matchesClearableBalanceColumn(movs[0], 'F', false), false);
    assert.equal(matchesClearableBalanceColumn(movs[1], 'F', true), false);

    assert.equal(matchesClearableBalanceColumn(movs[2], 'G', true), true);
    assert.equal(matchesClearableBalanceColumn(movs[3], 'Q', true), true);

    const tSandbox = groupMovementsByClearableBatch(movs, 'T', true);
    assert.equal(tSandbox.length, 1);
    assert.equal(tSandbox[0].totalQuantity, 42);

    const tProd = groupMovementsByClearableBatch(movs, 'T', false);
    assert.equal(tProd.length, 1);
    assert.deepEqual(tProd[0].movementIds, ['t_legacy']);
});
