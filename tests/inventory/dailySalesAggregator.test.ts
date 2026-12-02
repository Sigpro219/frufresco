import test from 'node:test';
import assert from 'node:assert/strict';
import { aggregateDailyOrderSales } from '../../src/lib/inventory/dailySalesAggregator';

test('Escenario 529: aggregates pure KG, unit presentations, and post-cutoff Venta Adicional using Bogota cutoff', () => {
    const orders = [
        // 2026-11-29 19:00 COT (00:00Z on Nov 30) -> BEFORE 23:00 COT cutoff
        {
            id: 'ord-1',
            sequence_id: 101,
            created_at: '2026-11-30T00:00:00.000Z',
            profiles: { company_name: 'Cliente A' },
        },
        // 2026-11-29 23:30 COT (04:30Z on Nov 30) -> AFTER 23:00 COT cutoff (Venta Adicional)
        {
            id: 'ord-2',
            sequence_id: 102,
            created_at: '2026-11-30T04:30:00.000Z',
            profiles: { company_name: 'Cliente B' },
        },
    ];

    const orderItems = [
        { id: 'i1', order_id: 'ord-1', product_id: 'prod-kg', quantity: 12.5, unit: 'Kg', variant_label: null, selected_options: null },
        {
            id: 'i2',
            order_id: 'ord-1',
            product_id: 'prod-un',
            quantity: 3,
            unit: 'Kg',
            variant_label: '2 Unidades 1500 gr',
            selected_options: { _original_unit: 'Unidad', _original_qty: 2, _physical_instruction: '2 und de 1500 gr' },
        },
        { id: 'i3', order_id: 'ord-2', product_id: 'prod-kg', quantity: 6, unit: 'Kg', variant_label: null, selected_options: null },
    ];

    const res = aggregateDailyOrderSales({
        date: '2026-11-30',
        orders,
        orderItems,
        cutoffHour: 23,
        enableCutoffRules: true,
    });

    assert.equal(res.committedSales['prod-kg'].pureKg, 12.5);
    assert.equal(res.committedSales['prod-un'].totalUnits, 2);
    assert.equal(res.committedSales['prod-un'].totalUnitWeightKg, 3);
    assert.deepEqual(res.committedSales['prod-un'].unitGroups['1500 gr'], { units: 2, weightKg: 3 });

    assert.equal(res.postCutoffSales['prod-kg'].pureKg, 6);
    assert.equal(res.postCutoffSales['prod-kg'].details.length, 1);
    assert.equal(res.postCutoffSales['prod-kg'].details[0].clientName, 'Cliente B');

    // Must be 100% JSON-serializable without Map data loss
    const roundTrip = JSON.parse(JSON.stringify(res));
    assert.deepEqual(roundTrip.committedSales['prod-un'].unitGroups['1500 gr'], { units: 2, weightKg: 3 });
    assert.equal(roundTrip.meta.ordersCount, 2);
    assert.equal(roundTrip.meta.itemsCount, 3);
});
