import test from 'node:test';
import assert from 'node:assert/strict';
import {
    computeSkuMassBalance,
    computeFamilyBoundedMassBalance,
    resolveCanonicalMovementWrite,
} from '@/lib/inventory/massBalanceEngine';
import { INVENTORY_MOVEMENT_SUBTYPES } from '@/lib/constants';
import { buildReconciledSheetRows } from '@/lib/inventory/physical-sheet-parser';

test('Escenario 633 GC-1: computeSkuMassBalance conserva masa con M (Vta. Adicional) y SP (Peso Adic. Envío) desacoplados', () => {
    const res = computeSkuMassBalance({
        initialStock: 100,
        corrections: 5,
        purchases: 200,
        purchaseReturns: 10,
        salesKg: 120,
        weightSalesUnits: 15,
        additionalSales: 70, // M (post-corte automático)
        overweightSales: 8,  // SP (sobrepeso remisión física)
        unremissionedSales: 2,
        employeeSales: 5,
        shortage: 4,
        unshipped: 6,
        returns: 3,
        returnShortage: 1,
        weighingWaste: 2,
        damageWaste: 3,
        cleaningWaste: 4,
        foodBank: 1,
        physicalCount: 70,
    });

    // GR = 200 - 10 = 190
    assert.equal(res.gr_realPurchases, 190);
    // VT = 120 + 15 + 70 + 8 + 2 + 5 = 220
    assert.equal(res.vt_totalSales, 220);
    // S = 100 + 5 + 190 - 220 + 4 + 6 + 3 - 1 - 2 - 3 - 4 - 1 = 77
    assert.equal(res.calculatedStock, 77);
    // Escenario 654: U = T + max(0, O - O2) = 70 + (3 - 1) = 72
    assert.equal(res.bodegaPost10, 72);
    // diff = 72 - 77 = -5 -> missing = 5, surplus = 0
    assert.equal(res.missing, 5);
    assert.equal(res.surplus, 0);
});

test('Escenario 633 GC-2: computeSkuMassBalance calcula sobrante y respeta tolerancia 0.001', () => {
    const exact = computeSkuMassBalance({
        initialStock: 50,
        corrections: 0,
        purchases: 0,
        purchaseReturns: 0,
        salesKg: 20,
        weightSalesUnits: 0,
        additionalSales: 0,
        overweightSales: 0,
        unremissionedSales: 0,
        employeeSales: 0,
        shortage: 0,
        unshipped: 0,
        returns: 0,
        returnShortage: 0,
        weighingWaste: 0,
        damageWaste: 0,
        cleaningWaste: 0,
        foodBank: 0,
        physicalCount: 30.0005,
    });
    assert.equal(exact.missing, 0);
    assert.equal(exact.surplus, 0);

    const surplusCase = computeSkuMassBalance({
        initialStock: 50,
        corrections: 0,
        purchases: 0,
        purchaseReturns: 0,
        salesKg: 20,
        weightSalesUnits: 0,
        additionalSales: 0,
        overweightSales: 0,
        unremissionedSales: 0,
        employeeSales: 0,
        shortage: 0,
        unshipped: 0,
        returns: 0,
        returnShortage: 0,
        weighingWaste: 0,
        damageWaste: 0,
        cleaningWaste: 0,
        foodBank: 0,
        physicalCount: 34.5,
    });
    assert.equal(surplusCase.missing, 0);
    assert.equal(surplusCase.surplus, 4.5);
});

test('Escenario 633 GC-3 & 654 GC-2: computeFamilyBoundedMassBalance acota effectiveKL y concilia Col U (T + Dev. netas)', () => {
    const res = computeFamilyBoundedMassBalance({
        linearCalculatedStock: 80,
        shortage: 30,
        unshipped: 20, // rawKL = 50
        totalSales: 35, // effectiveKL = min(50, 35) = 35
        physicalCount: 60,
        returns: 4,
        returnShortage: 1,
    });

    assert.equal(res.rawKL, 50);
    assert.equal(res.effectiveKL, 35);
    // boundedCalcStock = 80 - 50 + 35 = 65; bodegaPost10 = 60 + (4 - 1) = 63
    assert.equal(res.boundedCalcStock, 65);
    assert.equal(res.bodegaPost10, 63);
    assert.equal(res.missing, 2);
    assert.equal(res.surplus, 0);
});

test('Escenario 633 GC-4 & 654 GC-1: resolveCanonicalMovementWrite bloquea escritura en Vta. Adicional (M), Col U y columnas calculadas', () => {
    for (const forbidden of ['M', 'H', 'I', 'J', 'GR', 'VT', 'S', 'U', 'V', 'W']) {
        assert.throws(
            () => resolveCanonicalMovementWrite(forbidden, 10),
            /inmutable\/calculada/
        );
    }

    const spWrite = resolveCanonicalMovementWrite('SP', 12.5);
    assert.deepEqual(spWrite, {
        column: 'SP',
        type: 'exit',
        reference_type: INVENTORY_MOVEMENT_SUBTYPES.ADDITIONAL_SALE,
        signedQuantity: -12.5,
    });

    const tWrite = resolveCanonicalMovementWrite('T', 40);
    assert.equal(tWrite.type, 'adjustment');
    assert.equal(tWrite.signedQuantity, 0);
});

test('Escenario 632 GC-1: buildReconciledSheetRows con sheetType sobrepeso enruta a SP y concilia contra opsCurrentByProductAndCol.SP', () => {
    const catalog = [
        {
            id: 'prod-147',
            name: 'Papa criolla cero',
            sku: 'SKU-147',
            accounting_id: '147',
            unit_of_measure: 'Kg',
        },
    ];
    const opsMap = new Map<string, { G: number; T: number; Q: number; R: number; X?: number; SP?: number }>([
        ['prod-147', { G: 100, T: 0, Q: 0, R: 0, X: 0, SP: 5 }],
    ]);

    const rows = buildReconciledSheetRows(
        [
            {
                rawAccountingId: '147',
                rawProductName: 'Papa criolla cero',
                rawQuantityText: '8',
                quantityKg: 8,
            },
        ],
        'sobrepeso',
        'planilla_sobrepeso.jpg',
        catalog,
        opsMap
    );

    assert.equal(rows.length, 1);
    assert.equal(rows[0].targetColumn, 'SP');
    assert.equal(rows[0].opsCurrentValue, 5);
    assert.equal(rows[0].conciliationStatus, 'discrepancy');
    assert.equal(rows[0].selected, true);
});
