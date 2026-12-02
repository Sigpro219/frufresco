import test from 'node:test';
import assert from 'node:assert/strict';
import {
    computeRebalancedStagingSpaces,
    isOrderSpaceLocked,
} from '../../src/lib/stagingSpaceAllocator';

test('Escenario 527: CESAP case - late heavy pending_approval order inserts by weight and shifts lighter orders down', () => {
    const orders = [
        { id: 'carnal', sequence_id: 2644, status: 'pending_approval', total_weight_kg: 1386, warehouse_spaces: [1, 2, 3, 4] },
        { id: 'wok', sequence_id: 2625, status: 'pending_approval', total_weight_kg: 618, warehouse_spaces: [5, 6] },
        { id: 'colsub', sequence_id: 2623, status: 'pending_approval', total_weight_kg: 437.5, warehouse_spaces: [7] },
        // CESAP arrives later (837.5 kg -> 67 crates -> 2 spaces)
        { id: 'cesap', sequence_id: 2647, status: 'pending_approval', total_weight_kg: 837.5, warehouse_spaces: null },
    ];

    const { spacesMap, updates } = computeRebalancedStagingSpaces(orders);
    assert.deepEqual(spacesMap.carnal, [1, 2, 3, 4]);
    assert.deepEqual(spacesMap.cesap, [5, 6]);
    assert.deepEqual(spacesMap.wok, [7, 8]);
    assert.deepEqual(spacesMap.colsub, [9]);

    const updatedIds = new Set(updates.map((u) => u.id));
    assert.equal(updatedIds.has('carnal'), false); // unchanged
    assert.equal(updatedIds.has('cesap'), true);
    assert.equal(updatedIds.has('wok'), true);
    assert.equal(updatedIds.has('colsub'), true);
});

test('Escenario 527: launched orders (status !== pending_approval) remain frozen even if heavier pending_approval arrives', () => {
    const orders = [
        { id: 'tanda1-a', sequence_id: 100, status: 'para_compra', total_weight_kg: 200, warehouse_spaces: [1] },
        { id: 'tanda1-b', sequence_id: 101, status: 'picking', total_weight_kg: 300, warehouse_spaces: [2, 3] },
        { id: 'new-heavy', sequence_id: 200, status: 'pending_approval', total_weight_kg: 900, warehouse_spaces: null },
    ];

    const { spacesMap, updates } = computeRebalancedStagingSpaces(orders);
    assert.deepEqual(spacesMap['tanda1-a'], [1]);
    assert.deepEqual(spacesMap['tanda1-b'], [2, 3]);
    assert.deepEqual(spacesMap['new-heavy'], [4, 5]);
    assert.equal(updates.length, 1);
    assert.equal(updates[0].id, 'new-heavy');
});

test('Escenario 527: pending_approval order with spaces_locked_at (already printed) is immutable', () => {
    const printedOrder = {
        id: 'printed-pending',
        sequence_id: 10,
        status: 'pending_approval',
        total_weight_kg: 150,
        warehouse_spaces: [1],
        logistics_data: { spaces_locked_at: '2026-12-01T18:00:00.000Z', spaces_locked_reason: 'contingency_print' },
    };
    assert.equal(isOrderSpaceLocked(printedOrder), true);

    const lateHeavy = {
        id: 'late-heavy',
        sequence_id: 11,
        status: 'pending_approval',
        total_weight_kg: 1000,
        warehouse_spaces: null,
    };
    const { spacesMap } = computeRebalancedStagingSpaces([printedOrder, lateHeavy]);
    assert.deepEqual(spacesMap['printed-pending'], [1]);
    assert.deepEqual(spacesMap['late-heavy'], [2, 3, 4]);
});

test('Escenario 527: cancelled order clears warehouse_spaces = null and frees slot for live queue', () => {
    const orders = [
        { id: 'cancelled-1', sequence_id: 1, status: 'cancelled', total_weight_kg: 500, warehouse_spaces: [1, 2] },
        { id: 'live-1', sequence_id: 2, status: 'pending_approval', total_weight_kg: 100, warehouse_spaces: [3] },
    ];
    const { spacesMap, updates } = computeRebalancedStagingSpaces(orders);
    assert.deepEqual(spacesMap['live-1'], [1]);
    const cancelledUpdate = updates.find((u) => u.id === 'cancelled-1');
    assert.ok(cancelledUpdate);
    assert.equal(cancelledUpdate.warehouse_spaces, null);
});

test('Escenario 527: split Parent + $0 Child combine weights, share spaces, and update assigned_space_label (XA/XB)', () => {
    const orders = [
        { id: 'parent-1', sequence_id: 50, status: 'pending_approval', total_weight_kg: 400, warehouse_spaces: [2] },
        {
            id: 'child-1',
            sequence_id: 51,
            status: 'pending_approval',
            total_weight_kg: 100,
            warehouse_spaces: [2],
            logistics_data: { is_off_agreement_split: true, parent_order_id: 'parent-1', assigned_space_label: '2B' },
        },
        { id: 'lighter', sequence_id: 52, status: 'pending_approval', total_weight_kg: 200, warehouse_spaces: [1] },
    ];
    // 400 + 100 = 500 kg -> 40 crates -> 2 spaces ([1, 2]), lighter -> [3]
    const { spacesMap, updates } = computeRebalancedStagingSpaces(orders);
    assert.deepEqual(spacesMap['parent-1'], [1, 2]);
    assert.deepEqual(spacesMap['child-1'], [1, 2]);
    assert.deepEqual(spacesMap['lighter'], [3]);
    const pUpd = updates.find((u) => u.id === 'parent-1');
    const cUpd = updates.find((u) => u.id === 'child-1');
    assert.equal(pUpd?.logistics_data?.assigned_space_label, '1-2A');
    assert.equal(cUpd?.logistics_data?.assigned_space_label, '1-2B');
});

test('Escenario 527: resolves weight from order_items fallback when total_weight_kg is null', () => {
    const orders = [
        {
            id: 'b2b-null-weight',
            sequence_id: 1,
            status: 'pending_approval',
            total_weight_kg: null,
            order_items: [{ quantity: 600, unit: 'Kg', products: { unit_of_measure: 'Kg', weight_kg: 1 } }],
        },
        { id: 'light', sequence_id: 2, status: 'pending_approval', total_weight_kg: 100 },
    ];
    const { spacesMap } = computeRebalancedStagingSpaces(orders);
    assert.deepEqual(spacesMap['b2b-null-weight'], [1, 2]);
    assert.deepEqual(spacesMap['light'], [3]);
});
