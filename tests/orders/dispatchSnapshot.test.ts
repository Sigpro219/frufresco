import test from 'node:test';
import assert from 'node:assert/strict';
import {
    buildOrderDispatchSnapshot,
    computeDedupedPostCutoffKg,
    computePostLaunchItemDiffs,
    extractDispatchSnapshot,
    projectOrderFromDispatchSnapshot,
} from '../../src/lib/orders/dispatchSnapshot';

test('GC-1: buildOrderDispatchSnapshot & projectOrderFromDispatchSnapshot preserve frozen remission values', () => {
    const snap = buildOrderDispatchSnapshot(
        {
            total: 5183300,
            subtotal: 5183300,
            tax: 0,
            total_weight_kg: 1386,
        },
        [
            {
                id: 'item-lechuga',
                product_id: 'prod-44',
                quantity: 210,
                unit: 'Kg',
                unit_price: 2990,
                variant_label: 'und de 700 gr',
                nickname: 'und de 700 gr',
                selected_options: { Presentación: 'Unidad 700 gr' },
            },
        ],
        { id: 'user-fabian', name: 'AMAYA CAICEDO FABIAN ALONSO' },
        'launch_operation',
        '2026-12-02T03:50:00.000Z'
    );

    assert.equal(snap.version, 1);
    assert.equal(snap.frozen_reason, 'launch_operation');
    assert.equal(snap.total, 5183300);
    assert.equal(snap.items.length, 1);
    assert.equal(snap.items[0].quantity, 210);

    // Mutated live order after billing adjustment (210 -> 301 Kg, total 5.464.840)
    const liveMutatedOrder = {
        id: 'order-2644',
        total: 5464840,
        subtotal: 5464840,
        tax: 0,
        total_weight_kg: 1480.5,
        logistics_data: {
            dispatch_snapshot: snap,
        },
        order_items: [
            {
                id: 'item-lechuga',
                product_id: 'prod-44',
                quantity: 301,
                unit: 'Kg',
                unit_price: 2990,
                variant_label: 'und de 700 gr',
                products: { accounting_id: 44, name: 'Lechuga batavia' },
            },
            {
                id: 'item-extra',
                product_id: 'prod-999',
                quantity: 10,
                unit: 'Kg',
                unit_price: 5000,
                products: { accounting_id: 999, name: 'Extra post-cierre' },
            },
        ],
    };

    const projected = projectOrderFromDispatchSnapshot(liveMutatedOrder);
    assert.equal(projected.total, 5183300);
    assert.equal(projected.subtotal, 5183300);
    assert.equal(projected.order_items?.length, 1);
    assert.equal(projected.order_items?.[0].quantity, 210);
    assert.equal((projected.order_items?.[0].products as { accounting_id: number }).accounting_id, 44);
    assert.ok(extractDispatchSnapshot(projected.logistics_data));
});

test('computePostLaunchItemDiffs captures modified, added, and deleted items accurately', () => {
    const prev = [
        { id: 'i1', product_id: 'p1', quantity: 210 },
        { id: 'i2', product_id: 'p2', quantity: 32 },
        { id: 'i3', product_id: 'p3', quantity: 15 },
    ];
    const next = [
        { id: 'i1', product_id: 'p1', quantity: 301 },
        { id: 'i2', product_id: 'p2', quantity: 32 },
        { id: 'i4', product_id: 'p4', quantity: 8 },
    ];

    const diffs = computePostLaunchItemDiffs(prev, next);
    assert.equal(diffs.length, 3);
    assert.deepEqual(diffs[0], {
        order_item_id: 'i1',
        product_id: 'p1',
        old_qty: 210,
        new_qty: 301,
        delta: 91,
    });
    assert.deepEqual(diffs[1], {
        order_item_id: 'i4',
        product_id: 'p4',
        old_qty: 0,
        new_qty: 8,
        delta: 8,
    });
    assert.deepEqual(diffs[2], {
        order_item_id: 'i3',
        product_id: 'p3',
        old_qty: 15,
        new_qty: 0,
        delta: -15,
    });
});

test('GC-5: computeDedupedPostCutoffKg prevents double count with Escenario 488 manual additional_sale', () => {
    const result = computeDedupedPostCutoffKg(
        {
            pureKg: 96, // 91 Kg post_launch_delta + 5 Kg order_post_cutoff
            totalUnits: 0,
            totalUnitWeightKg: 0,
            details: [
                {
                    orderId: 'order-2644',
                    orderItemId: 'item-lechuga',
                    orderSeq: 2644,
                    clientName: 'EL CARNAL',
                    kg: 91,
                    reason: 'post_launch_delta',
                },
                {
                    orderId: 'order-2690',
                    orderItemId: 'item-new-order',
                    orderSeq: 2690,
                    clientName: 'WOK',
                    kg: 5,
                    reason: 'order_post_cutoff',
                },
            ],
        },
        1,
        new Set(['item-lechuga'])
    );

    assert.equal(result.effectiveKg, 5);
    assert.equal(result.skippedDupDetails.length, 1);
    assert.equal(result.activeDetails.length, 1);
    assert.equal(result.activeDetails[0].orderSeq, 2690);
});

test('GC-6: extractDispatchSnapshot & projectOrderFromDispatchSnapshot ignore foreign parent snapshot frozen before order.created_at', () => {
    const foreignParentSnap = buildOrderDispatchSnapshot(
        { total: 4500000, subtotal: 4500000, tax: 0, total_weight_kg: 320 },
        [
            {
                id: 'parent-item-aguacate',
                product_id: 'prod-211',
                quantity: 80,
                unit: 'Lb',
                unit_price: 5500,
                variant_label: null,
                nickname: null,
                selected_options: null,
            },
        ],
        { id: 'user-print', name: 'Impresión Contingencia' },
        'contingency_print',
        '2026-12-07T16:43:08.017Z'
    );

    const childReplacementOrder = {
        id: 'order-2972',
        created_at: '2026-12-09T14:12:51.677Z',
        total: 0,
        subtotal: 0,
        tax: 0,
        total_weight_kg: 3,
        logistics_data: {
            is_replacement: true,
            parent_order_sequence_id: 2896,
            dispatch_snapshot: foreignParentSnap,
        },
        order_items: [
            {
                id: 'child-item-yuca',
                product_id: 'prod-1668',
                quantity: 3,
                unit: 'Kg',
                unit_price: 0,
                products: { accounting_id: 1668, name: 'Yuca Armenia' },
            },
        ],
    };

    assert.equal(extractDispatchSnapshot(childReplacementOrder.logistics_data, childReplacementOrder.created_at), null);
    const projected = projectOrderFromDispatchSnapshot(childReplacementOrder);
    assert.equal(projected.order_items?.length, 1);
    assert.equal(projected.order_items?.[0].id, 'child-item-yuca');
    assert.equal(projected.order_items?.[0].quantity, 3);
    assert.equal(projected.total, 0);

    // Tolerancia anti-clock-skew (< 60s): snapshot 15s antes de created_at sí se acepta
    const skewedOrder = {
        ...childReplacementOrder,
        created_at: '2026-12-07T16:43:23.017Z',
    };
    assert.ok(extractDispatchSnapshot(skewedOrder.logistics_data, skewedOrder.created_at));

    // Retrocompatibilidad sin orderCreatedAt
    assert.ok(extractDispatchSnapshot(childReplacementOrder.logistics_data));
});

test('Escenario 590 GC-2: buildOrderDispatchSnapshot y projectOrderFromDispatchSnapshot omiten ítems con quantity <= 0', () => {
    const snap = buildOrderDispatchSnapshot(
        { total: 30000, subtotal: 30000, tax: 0, total_weight_kg: 2 },
        [
            {
                id: 'item-valid',
                product_id: 'prod-aguacate',
                quantity: 2,
                unit: 'Kg',
                unit_price: 15000,
                variant_label: null,
                nickname: null,
                selected_options: null,
            },
            {
                id: 'item-zero',
                product_id: 'prod-champinon',
                quantity: 0,
                unit: 'Kg',
                unit_price: 39000,
                variant_label: 'entero',
                nickname: null,
                selected_options: null,
            },
        ],
        { id: 'u1', name: 'Operador' },
        'contingency_print',
        '2026-12-09T12:00:00.000Z'
    );

    assert.equal(snap.items.length, 1);
    assert.equal(snap.items[0].product_id, 'prod-aguacate');

    // Simular snapshot histórico ya congelado en BD con quantity: 0 (como #2954)
    const legacyCorruptSnap = {
        ...snap,
        items: [
            ...snap.items,
            {
                order_item_id: 'legacy-zero',
                product_id: 'prod-champinon',
                quantity: 0,
                unit: 'Kg',
                unit_price: 39000,
                variant_label: 'entero',
                nickname: null,
                selected_options: null,
            },
        ],
    };

    const projected = projectOrderFromDispatchSnapshot({
        id: 'order-2954',
        created_at: '2026-12-08T23:07:35.000Z',
        total: 30000,
        subtotal: 30000,
        tax: 0,
        total_weight_kg: 2,
        logistics_data: { dispatch_snapshot: legacyCorruptSnap },
        order_items: [],
    });

    assert.equal(projected.order_items?.length, 1);
    assert.equal(projected.order_items?.[0].product_id, 'prod-aguacate');
});

test('Escenario 664: resolveInitialOrderStatusForDeliveryDate clasifica HOY, Express y post-cierre en para_compra y futuro sin corte en pending_approval', () => {
    const { resolveInitialOrderStatusForDeliveryDate } = require('../../src/lib/orders/dispatchSnapshot');

    assert.equal(
        resolveInitialOrderStatusForDeliveryDate({
            deliveryDate: '2026-12-23',
            todayBogota: '2026-12-22',
            isSameDayExpress: false,
            hasLaunchCutoffForDate: false,
        }),
        'pending_approval'
    );

    assert.equal(
        resolveInitialOrderStatusForDeliveryDate({
            deliveryDate: '2026-12-22',
            todayBogota: '2026-12-22',
            isSameDayExpress: false,
            hasLaunchCutoffForDate: false,
        }),
        'para_compra'
    );

    assert.equal(
        resolveInitialOrderStatusForDeliveryDate({
            deliveryDate: '2026-12-23',
            todayBogota: '2026-12-22',
            isSameDayExpress: true,
            hasLaunchCutoffForDate: false,
        }),
        'para_compra'
    );

    assert.equal(
        resolveInitialOrderStatusForDeliveryDate({
            deliveryDate: '2026-12-23',
            todayBogota: '2026-12-22',
            isSameDayExpress: false,
            hasLaunchCutoffForDate: true,
        }),
        'para_compra'
    );
});
