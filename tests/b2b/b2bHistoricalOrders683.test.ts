import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
    buildHistoricalOrderSummaries,
    filterHistoricalOrdersByWeekday,
    getAvailableWeekdays,
    summarizeHistoricalOrder,
    type HistoricalOrderRaw,
} from '../../src/lib/b2b/b2bHistoricalOrders';

describe('b2bHistoricalOrders (Escenario 683)', () => {
    it('excludes cancelled orders and computes fallbackIndex sequentially', () => {
        const orders: HistoricalOrderRaw[] = [
            { id: 'o1', status: 'cancelled', created_at: '2026-12-28T10:00:00-05:00', order_items: [] },
            { id: 'o2', status: 'pending', created_at: '2026-12-28T10:00:00-05:00', order_items: [] },
            { id: 'o3', status: 'delivered', created_at: '2026-12-27T10:00:00-05:00', order_items: [] },
        ];
        const summaries = buildHistoricalOrderSummaries(orders, 'es');
        assert.equal(summaries.length, 2);
        assert.equal(summaries[0].id, 'o2');
        assert.equal(summaries[0].orderNumberLabel, '#2');
        assert.equal(summaries[1].id, 'o3');
        assert.equal(summaries[1].orderNumberLabel, '#1');
    });

    it('prioritizes trimmed delivery_date over created_at and handles Bogota late-night UTC boundary', () => {
        const withDelivery = summarizeHistoricalOrder(
            {
                id: 'o-del',
                sequence_id: 3792,
                delivery_date: ' 2026-12-28 ',
                created_at: '2026-12-27T15:00:00Z',
                total: 2934350,
                order_items: [],
            },
            1,
            'es'
        );
        assert.equal(withDelivery.effectiveDateIso, '2026-12-28');
        assert.equal(withDelivery.weekday, 1); // Monday
        assert.equal(withDelivery.weekdayShort, 'Lun');
        assert.equal(withDelivery.orderNumberLabel, '#3792');

        const lateNightFallback = summarizeHistoricalOrder(
            {
                id: 'o-late',
                sequence_id: 3793,
                delivery_date: '   ',
                created_at: '2026-12-29T04:59:59Z', // 2026-12-28 23:59:59-05:00 (Monday)
                order_items: [],
            },
            1,
            'en'
        );
        assert.equal(lateNightFallback.effectiveDateIso, '2026-12-28');
        assert.equal(lateNightFallback.weekday, 1);
        assert.equal(lateNightFallback.weekdayShort, 'Mon');
        assert.equal(lateNightFallback.dateShort, '28 Dec');
    });

    it('rejects invalid calendar dates without silent rollover in both es and en', () => {
        const invalidFebEs = summarizeHistoricalOrder(
            { id: 'bad1', delivery_date: '2026-02-31', created_at: '2026-12-28T12:00:00-05:00', order_items: [] },
            1,
            'es'
        );
        assert.equal(invalidFebEs.weekday, null);
        assert.equal(invalidFebEs.weekdayShort, '');
        assert.equal(invalidFebEs.dateShort, '');

        const invalidFebEn = summarizeHistoricalOrder(
            { id: 'bad2', delivery_date: '2026-02-31', order_items: [] },
            1,
            'en'
        );
        assert.equal(invalidFebEn.weekday, null);
        assert.equal(invalidFebEn.weekdayShort, '');
        assert.equal(invalidFebEn.dateShort, '');

        const invalidMonth = summarizeHistoricalOrder(
            { id: 'bad3', delivery_date: '2026-13-45', order_items: [] },
            1,
            'es'
        );
        assert.equal(invalidMonth.weekday, null);
        assert.equal(invalidMonth.weekdayShort, '');
        assert.equal(invalidMonth.dateShort, '');
    });

    it('calculates totalCop fallback, products object/array, deduplicated previewNames and isZeroTotal', () => {
        const summaryEs = summarizeHistoricalOrder(
            {
                id: 'o-items',
                sequence_id: 4001,
                delivery_date: '2026-12-24',
                total: 0,
                subtotal: 0,
                order_items: [
                    { quantity: 0, unit_price: 5000, products: { name: 'Ignorado Cero' } },
                    { quantity: 2, unit_price: 3000, products: { name: 'Papa Pastusa', name_en: 'Pastusa Potato' } },
                    { quantity: 1, unit_price: 4000, products: [{ name: '  papa pastusa ', name_en: 'Pastusa Potato' }] },
                    { quantity: 3, unit_price: 2000, products: [{ name: 'Aguacate Hass', name_en: 'Hass Avocado' }] },
                    { quantity: 1, unit_price: 1500, product_name: 'Cilantro', product_name_en: 'Cilantro' },
                    { quantity: 2, unit_price: 1000, nickname: 'Limón Tahití' },
                ],
            },
            1,
            'es'
        );
        assert.equal(summaryEs.itemCount, 5);
        assert.equal(summaryEs.totalCop, 19500);
        assert.equal(summaryEs.isZeroTotal, false);
        assert.deepEqual(summaryEs.previewNames, ['Papa Pastusa', 'Aguacate Hass', 'Cilantro']);
        assert.equal(summaryEs.remainingNamesCount, 1);

        const summaryEn = summarizeHistoricalOrder(
            {
                id: 'o-items-en',
                delivery_date: '2026-12-24',
                total: NaN,
                order_items: [
                    { quantity: 2, unit_price: 0, products: [{ name: 'Papa', name_en: 'Potato' }] },
                ],
            },
            1,
            'en'
        );
        assert.equal(summaryEn.totalCop, 0);
        assert.equal(summaryEn.isZeroTotal, true);
        assert.deepEqual(summaryEn.previewNames, ['Potato']);
    });

    it('orders available weekdays Lun..Dom excluding empty days and filters cleanly', () => {
        const summaries = buildHistoricalOrderSummaries(
            [
                { id: 'sun', delivery_date: '2026-12-27', order_items: [] }, // 0 Sun
                { id: 'mon', delivery_date: '2026-12-28', order_items: [] }, // 1 Mon
                { id: 'thu1', delivery_date: '2026-12-24', order_items: [] }, // 4 Thu
                { id: 'thu2', delivery_date: '2026-12-17', order_items: [] }, // 4 Thu
            ],
            'es'
        );
        const weekdays = getAvailableWeekdays(summaries, 'es');
        assert.deepEqual(weekdays, [
            { key: 1, label: 'Lun', count: 1 },
            { key: 4, label: 'Jue', count: 2 },
            { key: 0, label: 'Dom', count: 1 },
        ]);

        assert.equal(filterHistoricalOrdersByWeekday(summaries, 'ALL').length, 4);
        assert.deepEqual(
            filterHistoricalOrdersByWeekday(summaries, 4).map((s) => s.id),
            ['thu1', 'thu2']
        );
    });
});
