import assert from 'node:assert/strict';
import { getBogotaHour } from '@/lib/dateUtils';
import {
    aggregateConsumptionHistory,
    buildMonotoneCubicSvgPath,
    computeAvgDaysBetweenDates,
    computeParetoAbcProducts,
    isConsolidatedBulkBillingOrder,
    resolveCategoryDisplayName,
    resolveConsumptionGranularity,
} from '@/lib/b2b/b2bConsumptionAnalytics';

// 1. computeAvgDaysBetweenDates
assert.equal(computeAvgDaysBetweenDates([]), null, 'Empty dates should return null');
assert.equal(computeAvgDaysBetweenDates(['2026-12-10']), null, 'Single date should return null');
assert.equal(
    computeAvgDaysBetweenDates(['2026-12-10', '2026-12-10']),
    null,
    'Duplicate same-day dates should return null'
);
assert.equal(
    computeAvgDaysBetweenDates(['2026-12-15', '2026-12-10', '2026-12-12', '2026-12-10']),
    2.5,
    'Should sort unique dates and compute exact Bogota day cadence (2 + 3) / 2 = 2.5'
);

// 2. resolveConsumptionGranularity
assert.equal(resolveConsumptionGranularity('30days', 25), 'day');
assert.equal(resolveConsumptionGranularity('3months', 40), 'week');
assert.equal(resolveConsumptionGranularity('1year', 60), 'month');
assert.equal(resolveConsumptionGranularity('all', 60), 'month');
assert.equal(resolveConsumptionGranularity('all', 12), 'day', '<= 15 distinct days should stay daily');

// 3. aggregateConsumptionHistory (multi-year + outlier detection)
const dailyBuckets = [
    { rawDate: '2025-12-01', cop: 1_000_000, kg: 200, ordersCount: 1, hasBulkImport: false },
    { rawDate: '2025-12-08', cop: 1_200_000, kg: 220, ordersCount: 1, hasBulkImport: false },
    { rawDate: '2026-12-01', cop: 1_100_000, kg: 210, ordersCount: 1, hasBulkImport: false },
    { rawDate: '2026-12-14', cop: 25_000_000, kg: 4500, ordersCount: 4, hasBulkImport: true },
];
const monthly = aggregateConsumptionHistory(dailyBuckets, 'month');
assert.equal(monthly.length, 2, '2025-12 and 2026-12 must stay separate keys');
assert.equal(monthly[0].key, 'M:2025-12');
assert.equal(monthly[1].key, 'M:2026-12');
assert.equal(monthly[1].hasBulkImport, true);

const dailyWithOutlier = aggregateConsumptionHistory(dailyBuckets, 'day');
assert.equal(dailyWithOutlier.length, 4);
assert.notEqual(dailyWithOutlier[0].key, dailyWithOutlier[2].key, 'Multi-year daily keys must be unique');
assert.equal(dailyWithOutlier[3].isOutlier, true, '25M vs ~1.15M median should be flagged as outlier');
assert.equal(dailyWithOutlier[0].isOutlier, false);

// 4. computeParetoAbcProducts (100% revenue closure, Kg share, alias preservation)
const pareto = computeParetoAbcProducts(
    [
        {
            id: 'p1',
            accounting_id: 101,
            name: 'Papa Pastusa',
            image: '',
            unit: 'Kg',
            categoryCode: 'TU',
            totalQuantity: 1000,
            totalKg: 1000,
            totalRevenue: 8_000_000,
            ordersCount: 10,
            product: { id: 'p1', accounting_id: 101, name: 'Papa Pastusa', unit_of_measure: 'Kg', category: 'TU' },
        },
        {
            id: 'p2',
            accounting_id: 102,
            name: 'Tomate',
            image: '',
            unit: 'Kg',
            categoryCode: 'VE',
            totalQuantity: 300,
            totalKg: 300,
            totalRevenue: 1_500_000,
            ordersCount: 6,
            product: { id: 'p2', accounting_id: 102, name: 'Tomate', unit_of_measure: 'Kg', category: 'VE' },
        },
        {
            id: 'p3',
            accounting_id: 103,
            name: 'Cilantro',
            image: '',
            unit: 'Atado',
            categoryCode: 'HO',
            totalQuantity: 100,
            totalKg: 50,
            totalRevenue: 500_000,
            ordersCount: 2,
            product: { id: 'p3', accounting_id: 103, name: 'Cilantro', unit_of_measure: 'Atado', category: 'HO' },
        },
    ],
    10_000_000,
    1350
);
assert.equal(pareto[0].paretoClass, 'A');
assert.equal(pareto[1].paretoClass, 'B');
assert.equal(pareto[2].paretoClass, 'C');
assert.equal(Math.round(pareto[2].cumulativeRevenuePct), 100);
assert.equal(pareto[2].shareKgPct, pareto[2].shareQtyPct, 'Alias shareQtyPct must match shareKgPct');
assert.equal(pareto[0].category, 'Tubérculos');
assert.equal(pareto[1].category, 'Verduras');

// 5. resolveCategoryDisplayName
assert.equal(resolveCategoryDisplayName('FR'), 'Frutas');
assert.equal(resolveCategoryDisplayName('XX'), 'Otros');
assert.equal(resolveCategoryDisplayName(null), 'Otros');

// 6. buildMonotoneCubicSvgPath
assert.equal(buildMonotoneCubicSvgPath([], 200), '');
assert.ok(buildMonotoneCubicSvgPath([{ x: 10, y: 100 }], 200).startsWith('M 10.00 100.00'));
const curvePath = buildMonotoneCubicSvgPath(
    [
        { x: 10, y: 190 },
        { x: 110, y: 40 },
        { x: 210, y: 190 },
    ],
    190
);
assert.ok(curvePath.includes(' C '), 'Should generate cubic Bezier segments');
assert.ok(!curvePath.includes('195.'), 'Control points must stay clamped <= baselineY');

// 7. getBogotaHour & isConsolidatedBulkBillingOrder (Escenario 691)
assert.equal(getBogotaHour(undefined), null, 'undefined must return null, never current hour');
assert.equal(getBogotaHour(null), null);
assert.equal(getBogotaHour(''), null);
assert.equal(getBogotaHour('  2026-12-14  '), null, 'Date-only string must return null');
assert.equal(getBogotaHour('2026-12-14T16:59:59Z'), 11);
assert.equal(getBogotaHour('2026-12-14T17:00:00Z'), 12);
assert.equal(getBogotaHour('2026-12-14T20:02:22.977Z'), 15);

// CESAP #3219: file_upload, pending_approval, FV-70941, 88 items, uploaded 14 dic 15:02 COT for delivery 14 dic
assert.equal(
    isConsolidatedBulkBillingOrder({
        originSource: 'file_upload',
        status: 'pending_approval',
        hasValidInvoice: true,
        itemCount: 88,
        createdAt: '2026-12-14T20:02:22.977Z',
        effectiveDate: '2026-12-14',
        hasExplicitDeliveryDate: true,
    }),
    true,
    'CESAP #3219 bulk billing import must be detected'
);

// Hour boundary 11:59 COT vs 12:00 COT
assert.equal(
    isConsolidatedBulkBillingOrder({
        originSource: 'file_upload',
        status: 'pending_approval',
        hasValidInvoice: true,
        itemCount: 88,
        createdAt: '2026-12-14T16:59:59Z',
        effectiveDate: '2026-12-14',
        hasExplicitDeliveryDate: true,
    }),
    false,
    '11:59 COT must not trigger bulk billing'
);
assert.equal(
    isConsolidatedBulkBillingOrder({
        originSource: 'file_upload',
        status: 'pending_approval',
        hasValidInvoice: true,
        itemCount: 88,
        createdAt: '2026-12-14T17:00:00Z',
        effectiveDate: '2026-12-14',
        hasExplicitDeliveryDate: true,
    }),
    true,
    '12:00 COT must trigger bulk billing'
);

// Colsubsidio #3270: para_compra, uploaded day before (14 dic 18:01 COT) for 15 dic
assert.equal(
    isConsolidatedBulkBillingOrder({
        originSource: 'file_upload',
        status: 'para_compra',
        hasValidInvoice: true,
        itemCount: 65,
        createdAt: '2026-12-14T23:01:00.000Z',
        effectiveDate: '2026-12-15',
        hasExplicitDeliveryDate: true,
    }),
    false,
    'Colsubsidio #3270 normal day-before Excel order must NOT be excluded'
);

// Hotel Capital #3742: pending_approval, uploaded day before (27 dic 16:50 COT) for 28 dic
assert.equal(
    isConsolidatedBulkBillingOrder({
        originSource: 'file_upload',
        status: 'pending_approval',
        hasValidInvoice: true,
        itemCount: 74,
        createdAt: '2026-12-27T21:50:00.000Z',
        effectiveDate: '2026-12-28',
        hasExplicitDeliveryDate: true,
    }),
    false,
    'Hotel Capital #3742 day-before Excel order must NOT be excluded'
);

// Hotel Tequendama #1884: morning upload 11:15 COT
assert.equal(
    isConsolidatedBulkBillingOrder({
        originSource: 'file_upload',
        status: 'pending_approval',
        hasValidInvoice: true,
        itemCount: 47,
        createdAt: '2026-11-18T16:15:00.000Z',
        effectiveDate: '2026-11-18',
        hasExplicitDeliveryDate: true,
    }),
    false,
    'Hotel Tequendama #1884 morning order must NOT be excluded'
);

// CESNE #3353: 30 items (< 40)
assert.equal(
    isConsolidatedBulkBillingOrder({
        originSource: 'file_upload',
        status: 'pending_approval',
        hasValidInvoice: true,
        itemCount: 30,
        createdAt: '2026-12-16T21:10:00.000Z',
        effectiveDate: '2026-12-16',
        hasExplicitDeliveryDate: true,
    }),
    false,
    'CESNE #3353 with < 40 items must NOT be excluded'
);

// Missing explicit delivery_date must not false-positive
assert.equal(
    isConsolidatedBulkBillingOrder({
        originSource: 'file_upload',
        status: 'pending_approval',
        hasValidInvoice: true,
        itemCount: 88,
        createdAt: '2026-12-14T20:02:22.977Z',
        effectiveDate: '2026-12-14',
        hasExplicitDeliveryDate: false,
    }),
    false,
    'Orders without explicit delivery_date must NOT trigger bulk billing'
);

// Explicit logistics flag override
assert.equal(
    isConsolidatedBulkBillingOrder({
        originSource: 'email',
        status: 'para_compra',
        hasValidInvoice: false,
        itemCount: 5,
        createdAt: '2026-12-10T10:00:00.000Z',
        effectiveDate: '2026-12-11',
        logisticsData: { is_bulk_billing_import: true },
    }),
    true,
    'Explicit logisticsData.is_bulk_billing_import flag must return true'
);

console.log('✅ b2bConsumption688.test.ts passed all assertions');
