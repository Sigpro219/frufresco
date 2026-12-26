import test from 'node:test';
import assert from 'node:assert/strict';
import { aggregateDailyOrderSales } from '../../src/lib/inventory/dailySalesAggregator';
import {
    computeDedupedPostCutoffKg,
    isOrderLaunchedForEditGuard,
    validateLaunchedOrderEditReason,
} from '../../src/lib/orders/dispatchSnapshot';
import { findSameDayProductCollisions } from '../../src/lib/orderDuplicates';

test('Escenario 669 GC-1: Caso #1591 Brotes mix verde x 50 grs reporta units exactas (40 + 40 = 80)', () => {
    const productId = 'b06c9321-16d4-47bd-b041-24fb2c84016a';
    const result = aggregateDailyOrderSales({
        date: '2026-12-23',
        cutoffHour: 20,
        enableCutoffRules: true,
        launchCutoffIso: '2026-12-22T23:32:59.557Z',
        orders: [
            {
                id: 'order-3603',
                sequence_id: 3603,
                created_at: '2026-12-22T20:16:45.514Z',
                profiles: { company_name: 'COLSUBSIDIO - BOSQUES DE ATHAN' },
                logistics_data: {
                    dispatch_snapshot: {
                        version: 1,
                        frozen_at: '2026-12-22T23:32:59.557Z',
                        frozen_by_id: 'fabian',
                        frozen_by_name: 'Fabian Amaya',
                        frozen_reason: 'launch_operation',
                        total: 8900950,
                        subtotal: 8900950,
                        tax: 0,
                        total_weight_kg: 1447,
                        items: [],
                    },
                    post_launch_adjustments: [
                        {
                            adjusted_at: '2026-12-23T20:16:10.933Z',
                            adjusted_by_id: 'estefania',
                            adjusted_by_name: 'Estefania Cuervo',
                            reason: 'Adición solicitada por correo OC 4506442690',
                            diffs: [
                                {
                                    order_item_id: 'item-3603',
                                    product_id: productId,
                                    old_qty: 0,
                                    new_qty: 40,
                                    delta: 40,
                                },
                            ],
                        },
                    ],
                },
            },
            {
                id: 'order-3652',
                sequence_id: 3652,
                created_at: '2026-12-23T20:22:35.259Z',
                profiles: { company_name: 'COLSUBSIDIO - BOSQUES DE ATHAN' },
                logistics_data: {
                    promoted_to_purchase_at: '2026-12-23T20:22:44.077Z',
                },
            },
        ],
        orderItems: [
            {
                id: 'item-3603',
                order_id: 'order-3603',
                product_id: productId,
                quantity: 40,
                unit: 'Unidad',
                selected_options: {
                    _original_qty: 40,
                    _original_unit: 'Unidad',
                    _conversion_factor: 0.05,
                },
                products: { unit_of_measure: 'Unidad', weight_kg: 0.05 },
            },
            {
                id: 'item-3652',
                order_id: 'order-3652',
                product_id: productId,
                quantity: 40,
                unit: 'Unidad',
                variant_label: 'Bandeja 50 gr (50 gr)',
                selected_options: {
                    Presentación: 'Bandeja 50 gr|50',
                    _original_qty: 40,
                    _original_unit: 'Bandeja',
                    _unit_weight_gr: 50,
                    _conversion_factor: 0.05,
                    _physical_instruction: '40 Bandejas 50 gr',
                },
                products: { unit_of_measure: 'Unidad', weight_kg: 0.05 },
            },
        ],
    });

    const entry = result.postCutoffSales[productId];
    assert.ok(entry);
    assert.equal(entry.totalUnits, 80);
    const d3603 = entry.details.find((d) => d.orderSeq === 3603);
    const d3652 = entry.details.find((d) => d.orderSeq === 3652);
    assert.ok(d3603 && d3652);
    assert.equal(d3603.units, 40);
    assert.equal(d3652.units, 40);
    assert.equal(d3603.kg, 2);
    assert.equal(d3652.kg, 2);
});

test('Escenario 669 GC-2: computeDedupedPostCutoffKg descuenta en unidades para SKU discreto', () => {
    const res = computeDedupedPostCutoffKg(
        {
            pureKg: 0,
            totalUnits: 80,
            totalUnitWeightKg: 4,
            details: [
                {
                    orderId: 'order-3603',
                    orderItemId: 'item-3603',
                    orderSeq: 3603,
                    clientName: 'Colsubsidio',
                    kg: 2,
                    units: 40,
                    reason: 'post_launch_delta',
                },
                {
                    orderId: 'order-3652',
                    orderItemId: 'item-3652',
                    orderSeq: 3652,
                    clientName: 'Colsubsidio',
                    kg: 2,
                    units: 40,
                    reason: 'order_post_cutoff',
                },
            ],
        },
        0.05,
        new Set(['item-3603']),
        true
    );
    assert.equal(res.effectiveKg, 40);
    assert.equal(res.skippedDupDetails.length, 1);
    assert.equal(res.activeDetails.length, 1);
    assert.equal(res.activeDetails[0].orderSeq, 3652);
});

test('Escenario 669 GC-3: order_post_cutoff editado varias veces no duplica masa y preserva history[]', () => {
    const productId = 'prod-brotes';
    const result = aggregateDailyOrderSales({
        date: '2026-12-23',
        cutoffHour: 20,
        enableCutoffRules: true,
        launchCutoffIso: '2026-12-22T23:30:00.000Z',
        orders: [
            {
                id: 'order-post',
                sequence_id: 3700,
                created_at: '2026-12-23T14:00:00.000Z',
                profiles: { company_name: 'Cliente Prueba' },
                logistics_data: {
                    post_launch_adjustments: [
                        {
                            adjusted_at: '2026-12-23T14:20:00.000Z',
                            adjusted_by_id: 'u1',
                            adjusted_by_name: 'Ana',
                            reason: 'Cliente subió pedido a 50',
                            diffs: [{ order_item_id: 'it-1', product_id: productId, old_qty: 40, new_qty: 50, delta: 10 }],
                        },
                        {
                            adjusted_at: '2026-12-23T14:35:00.000Z',
                            adjusted_by_id: 'u2',
                            adjusted_by_name: 'Estefania',
                            reason: 'Cliente corrigió a 45',
                            diffs: [{ order_item_id: 'it-1', product_id: productId, old_qty: 50, new_qty: 45, delta: -5 }],
                        },
                    ],
                },
            },
        ],
        orderItems: [
            {
                id: 'it-1',
                order_id: 'order-post',
                product_id: productId,
                quantity: 45,
                unit: 'Unidad',
                products: { unit_of_measure: 'Unidad', weight_kg: 0.05 },
            },
        ],
    });

    const entry = result.postCutoffSales[productId];
    assert.equal(entry.totalUnits, 45);
    assert.equal(entry.details.length, 1);
    assert.equal(entry.details[0].history?.length, 2);
    assert.equal(entry.details[0].history?.[0].oldQty, 40);
    assert.equal(entry.details[0].history?.[0].newQty, 50);
    assert.equal(entry.details[0].history?.[1].oldQty, 50);
    assert.equal(entry.details[0].history?.[1].newQty, 45);

    // También validar pedido con dispatch_snapshot (10 -> 18 -> 15): Venta Inicial = 10, Vta. Adicional = 5, history completo con delta -3
    const snapResult = aggregateDailyOrderSales({
        date: '2026-12-23',
        cutoffHour: 20,
        enableCutoffRules: true,
        launchCutoffIso: '2026-12-22T23:30:00.000Z',
        orders: [
            {
                id: 'order-snap',
                sequence_id: 3701,
                created_at: '2026-12-22T18:00:00.000Z',
                profiles: { company_name: 'Cliente Snapshot' },
                logistics_data: {
                    dispatch_snapshot: {
                        version: 1,
                        frozen_at: '2026-12-22T23:30:00.000Z',
                        frozen_by_id: 'fabian',
                        frozen_by_name: 'Fabian',
                        frozen_reason: 'launch_operation',
                        total: 1000,
                        subtotal: 1000,
                        tax: 0,
                        total_weight_kg: 10,
                        items: [{ order_item_id: 'it-s1', product_id: 'prod-kg', quantity: 10, unit: 'Kg', unit_price: 100, variant_label: null, nickname: null, selected_options: null }],
                    },
                    post_launch_adjustments: [
                        {
                            adjusted_at: '2026-12-23T10:00:00.000Z',
                            adjusted_by_id: 'u1',
                            adjusted_by_name: 'Ana',
                            reason: 'Subió a 18 kg por correo',
                            diffs: [{ order_item_id: 'it-s1', product_id: 'prod-kg', old_qty: 10, new_qty: 18, delta: 8 }],
                        },
                        {
                            adjusted_at: '2026-12-23T11:00:00.000Z',
                            adjusted_by_id: 'u2',
                            adjusted_by_name: 'Estefania',
                            reason: 'Corrigió a 15 kg por llamada',
                            diffs: [{ order_item_id: 'it-s1', product_id: 'prod-kg', old_qty: 18, new_qty: 15, delta: -3 }],
                        },
                    ],
                },
            },
        ],
        orderItems: [
            {
                id: 'it-s1',
                order_id: 'order-snap',
                product_id: 'prod-kg',
                quantity: 15,
                unit: 'Kg',
                products: { unit_of_measure: 'Kg', weight_kg: 1 },
            },
        ],
    });
    assert.equal(snapResult.committedSales['prod-kg'].pureKg, 10);
    assert.equal(snapResult.postCutoffSales['prod-kg'].pureKg, 5);
    assert.equal(snapResult.postCutoffSales['prod-kg'].details[0].history?.length, 2);
    assert.equal(snapResult.postCutoffSales['prod-kg'].details[0].history?.[1].delta, -3);
});

test('Escenario 669 GC-4: validateLaunchedOrderEditReason & isOrderLaunchedForEditGuard', () => {
    assert.equal(validateLaunchedOrderEditReason('').ok, false);
    assert.equal(validateLaunchedOrderEditReason('ok').ok, false);
    assert.equal(validateLaunchedOrderEditReason('Edición manual en Control Tower').ok, false);
    assert.equal(validateLaunchedOrderEditReason('Ajuste manual').ok, false);
    assert.equal(validateLaunchedOrderEditReason('Cliente solicitó 40 bandejas extra OC 4506455644').ok, true);

    assert.equal(isOrderLaunchedForEditGuard({ invoice_id: 'inv-1' }), true);
    assert.equal(isOrderLaunchedForEditGuard({ logistics_data: { spaces_locked_at: '2026-12-22T23:32:59Z' } }), true);
    assert.equal(isOrderLaunchedForEditGuard({ status: 'pending_approval', logistics_data: {} } as any), false);
});

test('Escenario 669 GC-5: findSameDayProductCollisions detecta #3603 y excluye cancelados/reposiciones/splits', () => {
    const collisions = findSameDayProductCollisions({
        profileId: 'cli-1',
        deliveryDate: '2026-12-23',
        productIds: ['p-1591'],
        excludeOrderId: 'order-3652',
        orders: [
            {
                id: 'order-3603',
                sequence_id: 3603,
                profile_id: 'cli-1',
                delivery_date: '2026-12-23',
                status: 'para_compra',
                purchase_order_number: '4506442690',
                order_items: [{ product_id: 'p-1591', quantity: 40, unit: 'Unidad', products: { name: 'Brotes mix' } }],
            },
            {
                id: 'order-cancelled',
                sequence_id: 3604,
                profile_id: 'cli-1',
                delivery_date: '2026-12-23',
                status: 'cancelled',
                order_items: [{ product_id: 'p-1591', quantity: 10, unit: 'Unidad' }],
            },
            {
                id: 'order-rep',
                sequence_id: 3605,
                profile_id: 'cli-1',
                delivery_date: '2026-12-23',
                status: 'para_compra',
                logistics_data: { is_replacement: true },
                order_items: [{ product_id: 'p-1591', quantity: 5, unit: 'Unidad' }],
            },
        ],
    });
    assert.equal(collisions.length, 1);
    assert.equal(collisions[0].sequenceId, 3603);
    assert.equal(collisions[0].quantity, 40);
});
