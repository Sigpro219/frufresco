import test from 'node:test';
import assert from 'node:assert/strict';
import {
    formatCompactCopMoney,
    normalizeItemWeightKg,
    getBogotaBiDateRanges,
    computeCostedMarginSummary,
} from '@/lib/commercial/commercialBiUtils';

test('formatCompactCopMoney formats Colombian COP without English B suffix', () => {
    assert.equal(formatCompactCopMoney(1_270_000_000), '$1.270M');
    assert.equal(formatCompactCopMoney(999_600_000), '$1.000M');
    assert.equal(formatCompactCopMoney(66_100_000), '$66,1M');
    assert.equal(formatCompactCopMoney(3_840_397), '$3,84M');
    assert.equal(formatCompactCopMoney(-28_803_662), '-$28,8M');
    assert.equal(formatCompactCopMoney(1_500_000_000_000), '$1,50 Bill.');
    assert.equal(formatCompactCopMoney(null), '$0');
    assert.equal(formatCompactCopMoney(Number.NaN), '$0');
});

test('normalizeItemWeightKg respects fixed weight units and separates unweighed units', () => {
    assert.deepEqual(normalizeItemWeightKg(10, 'Kg', 5), { kg: 10, nonWeightUnits: 0 });
    assert.deepEqual(normalizeItemWeightKg(4, 'Libras', 12), { kg: 2, nonWeightUnits: 0 });
    assert.deepEqual(normalizeItemWeightKg(3, 'Paquete 500 gramos', null), { kg: 1.5, nonWeightUnits: 0 });
    assert.deepEqual(normalizeItemWeightKg(4, 'Paquete 250 gramos', null), { kg: 1, nonWeightUnits: 0 });
    assert.deepEqual(normalizeItemWeightKg(2, '500 gr', null), { kg: 1, nonWeightUnits: 0 });
    assert.deepEqual(normalizeItemWeightKg(5, 'Unidad', 2), { kg: 10, nonWeightUnits: 0 });
    assert.deepEqual(normalizeItemWeightKg(7, 'Cubeta', null), { kg: 0, nonWeightUnits: 7 });
    assert.deepEqual(normalizeItemWeightKg(0, 'Kg', 1), { kg: 0, nonWeightUnits: 0 });
    assert.deepEqual(normalizeItemWeightKg(-3, 'Kg', 1), { kg: 0, nonWeightUnits: 0 });
});

test('getBogotaBiDateRanges computes Bogota calendar windows cleanly', () => {
    const today = '2027-01-02';
    assert.deepEqual(getBogotaBiDateRanges('today', today), {
        startDate: '2027-01-02',
        endDate: '2027-01-02',
        prevStartDate: '2027-01-01',
        prevEndDate: '2027-01-01',
        isAll: false,
    });
    assert.deepEqual(getBogotaBiDateRanges('7d', today), {
        startDate: '2026-12-27',
        endDate: '2027-01-02',
        prevStartDate: '2026-12-20',
        prevEndDate: '2026-12-26',
        isAll: false,
    });
    assert.deepEqual(getBogotaBiDateRanges('30d', today), {
        startDate: '2026-12-04',
        endDate: '2027-01-02',
        prevStartDate: '2026-11-04',
        prevEndDate: '2026-12-03',
        isAll: false,
    });
    assert.deepEqual(getBogotaBiDateRanges('all', today), {
        startDate: '2020-01-01',
        endDate: '2027-01-02',
        prevStartDate: '2019-01-01',
        prevEndDate: '2019-12-31',
        isAll: true,
    });
});

test('computeCostedMarginSummary calculates margin, profit, and cost coverage', () => {
    const matrix = new Map<string, number>([['p1', 3000]]);
    const purchases = new Map<string, number>([['p2', 4000]]);

    const summary = computeCostedMarginSummary(
        [
            { product_id: 'p1', quantity: 10, unit_price: 5000 }, // 50k sale, 30k cost
            { product_id: 'p2', quantity: 5, unit_price: 6000 },  // 30k sale, 20k cost
            { product_id: 'p3', quantity: 2, unit_price: 10000 }, // 20k uncosted
            { product_id: 'p1', quantity: 3, unit_price: 0 },     // $0 ignored
        ],
        matrix,
        purchases
    );

    assert.equal(summary.costedSales, 80000);
    assert.equal(summary.uncostedSales, 20000);
    assert.equal(summary.totalCost, 50000);
    assert.equal(summary.grossProfit, 30000);
    assert.equal(summary.marginPct, 37.5);
    assert.equal(summary.costCoveragePct, 80);

    const empty = computeCostedMarginSummary([], matrix, purchases);
    assert.equal(empty.marginPct, null);
    assert.equal(empty.costCoveragePct, 0);
});
