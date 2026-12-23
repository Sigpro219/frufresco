import test from 'node:test';
import assert from 'node:assert/strict';
import { aggregateDailyOrderSales, isBaseDiscreteInventoryUnit } from '../../src/lib/inventory/dailySalesAggregator';
import { buildOrderDispatchSnapshot, computeDedupedPostCutoffKg } from '../../src/lib/orders/dispatchSnapshot';

test('GC-2: Caso #0112_2644 routes 210 Kg to Col H and +91 Kg delta to Col M even if _original_* stripped', () => {
    const snapshot = buildOrderDispatchSnapshot(
        { total: 5183300, subtotal: 5183300, tax: 0, total_weight_kg: 1386 },
        [
            {
                id: 'item-44',
                product_id: 'prod-44',
                quantity: 210,
                unit: 'Kg',
                unit_price: 2990,
                variant_label: 'und de 700 gr',
                nickname: 'und de 700 gr',
                selected_options: {
                    Presentación: 'Unidad 700 gr',
                    _original_qty: 300,
                    _original_unit: 'Unidad',
                    _conversion_factor: 0.7,
                },
            },
        ],
        { id: 'fabian', name: 'Fabian' },
        'launch_operation',
        '2026-12-02T03:00:00.000Z'
    );

    const payload = aggregateDailyOrderSales({
        date: '2026-12-02',
        launchCutoffIso: '2026-12-02T03:00:00.000Z',
        cutoffHour: 23,
        enableCutoffRules: true,
        orders: [
            {
                id: 'order-2644',
                sequence_id: 2644,
                created_at: '2026-12-01T22:48:40.000Z', // 17:48 COT (before launch)
                logistics_data: { dispatch_snapshot: snapshot },
                profiles: { company_name: 'EL CARNAL' },
            },
        ],
        orderItems: [
            {
                id: 'item-44',
                order_id: 'order-2644',
                product_id: 'prod-44',
                quantity: 301,
                unit: 'Kg',
                variant_label: 'und de 700 gr',
                // Simulating updateItemQuantity stripping _original_* metadata
                selected_options: { Presentación: 'Unidad 700 gr' },
            },
        ],
    });

    const committed = payload.committedSales['prod-44'];
    assert.ok(committed);
    assert.equal(committed.totalUnits, 300);
    assert.equal(committed.totalUnitWeightKg, 210);

    const post = payload.postCutoffSales['prod-44'];
    assert.ok(post);
    assert.equal(post.pureKg, 91);
    assert.equal(post.totalUnits, 0);
    assert.equal(post.details.length, 1);
    assert.equal(post.details[0].orderId, 'order-2644');
    assert.equal(post.details[0].orderItemId, 'item-44');
    assert.equal(post.details[0].reason, 'post_launch_delta');
    assert.equal(post.details[0].kg, 91);
});

test('GC-3: New order created after operational_launch_cutoff goes 100% to Col M even before 23:00 COT', () => {
    const payload = aggregateDailyOrderSales({
        date: '2026-12-02',
        launchCutoffIso: '2026-12-02T01:30:00.000Z', // 20:30 COT on Dec 1
        cutoffHour: 23,
        enableCutoffRules: true,
        orders: [
            {
                id: 'order-late',
                sequence_id: 2660,
                created_at: '2026-12-02T02:15:00.000Z', // 21:15 COT (before 23:00 COT, after 20:30 launch)
                logistics_data: {},
                profiles: { company_name: 'RESTAURANTE LATE' },
            },
        ],
        orderItems: [
            {
                id: 'item-late-1',
                order_id: 'order-late',
                product_id: 'prod-tomate',
                quantity: 45,
                unit: 'Kg',
                variant_label: null,
                selected_options: null,
            },
        ],
    });

    assert.equal(payload.committedSales['prod-tomate'], undefined);
    const post = payload.postCutoffSales['prod-tomate'];
    assert.ok(post);
    assert.equal(post.pureKg, 45);
    assert.equal(post.details[0].reason, 'order_post_cutoff');
    assert.equal(post.details[0].orderId, 'order-late');
});

test('GC-4 & 1:1 consumption: Added item goes 100% to Col M, deleted item preserves Col H, and duplicate product lines match 1:1', () => {
    const snapshot = buildOrderDispatchSnapshot(
        { total: 100000, subtotal: 100000, tax: 0, total_weight_kg: 30 },
        [
            {
                id: 'snap-a1',
                product_id: 'prod-dup',
                quantity: 10,
                unit: 'Kg',
                unit_price: 2000,
                variant_label: null,
                nickname: null,
                selected_options: null,
            },
            {
                id: 'snap-a2',
                product_id: 'prod-dup',
                quantity: 12,
                unit: 'Kg',
                unit_price: 2000,
                variant_label: null,
                nickname: null,
                selected_options: null,
            },
            {
                id: 'snap-deleted',
                product_id: 'prod-del',
                quantity: 8,
                unit: 'Kg',
                unit_price: 3000,
                variant_label: null,
                nickname: null,
                selected_options: null,
            },
        ],
        { id: 'fabian', name: 'Fabian' },
        'launch_operation',
        '2026-12-02T03:00:00.000Z'
    );

    const payload = aggregateDailyOrderSales({
        date: '2026-12-02',
        launchCutoffIso: '2026-12-02T03:00:00.000Z',
        cutoffHour: 23,
        enableCutoffRules: true,
        orders: [
            {
                id: 'order-multi',
                sequence_id: 2650,
                created_at: '2026-12-01T22:00:00.000Z',
                logistics_data: { dispatch_snapshot: snapshot },
                profiles: { company_name: 'HOTEL TEST' },
            },
        ],
        orderItems: [
            { id: 'snap-a1', order_id: 'order-multi', product_id: 'prod-dup', quantity: 10, unit: 'Kg' },
            { id: 'snap-a2', order_id: 'order-multi', product_id: 'prod-dup', quantity: 17, unit: 'Kg' }, // +5 delta
            { id: 'new-item', order_id: 'order-multi', product_id: 'prod-new', quantity: 6, unit: 'Kg' }, // +6 new
        ],
    });

    assert.equal(payload.committedSales['prod-dup'].pureKg, 22);
    assert.equal(payload.postCutoffSales['prod-dup'].pureKg, 5);
    assert.equal(payload.committedSales['prod-del'].pureKg, 8);
    assert.equal(payload.postCutoffSales['prod-del'], undefined);
    assert.equal(payload.committedSales['prod-new'], undefined);
    assert.equal(payload.postCutoffSales['prod-new'].pureKg, 6);
    assert.equal(payload.postCutoffSales['prod-new'].details[0].reason, 'post_launch_delta');
});

test('Escenario 546 GC-3: Discrete base unit prevents 30x _original_qty inflation and strips |1000 suffix', () => {
    assert.equal(isBaseDiscreteInventoryUnit('Unidad'), true);
    assert.equal(isBaseDiscreteInventoryUnit('Litro'), true);
    assert.equal(isBaseDiscreteInventoryUnit('Kg'), false);
    assert.equal(isBaseDiscreteInventoryUnit('Lb'), false);

    const payload = aggregateDailyOrderSales({
        date: '2026-12-04',
        cutoffHour: 23,
        enableCutoffRules: true,
        orders: [
            {
                id: 'order-eggs',
                sequence_id: 2700,
                created_at: '2026-12-04T01:00:00.000Z',
                logistics_data: {},
                profiles: { company_name: 'HOTEL TEST' },
            },
        ],
        orderItems: [
            {
                id: 'item-eggs',
                order_id: 'order-eggs',
                product_id: 'prod-663',
                quantity: 70,
                unit: 'Unidad',
                selected_options: {
                    Presentación: 'Cubeta 1000 gr|1000',
                    _original_qty: 2100,
                    _original_unit: 'Unidad',
                },
            },
        ],
    });

    const committed = payload.committedSales['prod-663'];
    assert.ok(committed);
    assert.equal(committed.totalUnits, 70);
    assert.ok(committed.unitGroups['Cubeta 1000 gr']);
    assert.equal(committed.unitGroups['Cubeta 1000 gr'].units, 70);
    assert.equal(committed.unitGroups['Cubeta 1000 gr|1000'], undefined);
});

test('Escenario 546 GC-4: computeDedupedPostCutoffKg with isBaseDiscreteUnit=true deducts units 1:1', () => {
    const res = computeDedupedPostCutoffKg(
        {
            pureKg: 0,
            totalUnits: 12,
            totalUnitWeightKg: 23.4, // 12 * 1.95 kg must NOT be used when base unit is discrete
            details: [],
        },
        1.95,
        new Set<string>(),
        true
    );
    assert.equal(res.effectiveKg, 12);
});

test('Escenario 597 GC-1: order with dispatch_snapshot and created_at > launchCutoffIso stays in committedSales, not order_post_cutoff', () => {
    const snapshot = buildOrderDispatchSnapshot(
        { total: 405000, subtotal: 405000, tax: 0, total_weight_kg: 90 },
        [
            {
                id: 'item-snap-1',
                product_id: 'prod-158',
                quantity: 90,
                unit: 'Kg',
                unit_price: 4500,
            },
        ],
        { id: 'ops', name: 'Ops' },
        'launch_operation',
        '2026-12-10T03:05:00.000Z'
    );

    const payload = aggregateDailyOrderSales({
        date: '2026-12-10',
        cutoffHour: 20,
        enableCutoffRules: true,
        launchCutoffIso: '2026-12-10T01:00:00.000Z',
        orders: [
            {
                id: 'order-with-snap',
                sequence_id: 2976,
                created_at: '2026-12-10T03:00:00.000Z', // > launchCutoffIso
                logistics_data: { dispatch_snapshot: snapshot },
                profiles: { company_name: 'COOPIDROGAS AUTO MEDELLIN' },
            },
        ],
        orderItems: [
            {
                id: 'item-snap-1',
                order_id: 'order-with-snap',
                product_id: 'prod-158',
                quantity: 90,
                unit: 'Kg',
            },
        ],
    });

    assert.equal(payload.committedSales['prod-158']?.pureKg, 90);
    assert.equal(payload.postCutoffSales['prod-158'], undefined);
});

test('Escenario 631 GC-1: post-cutoff additional order (#3083 / #3087) with contingency_print snapshot stays in postCutoffSales (Vta. Adicional)', () => {
    const contingencySnapshot3083 = buildOrderDispatchSnapshot(
        { total: 69000, subtotal: 69000, tax: 0, total_weight_kg: 10 },
        [
            {
                id: 'item-3083-1',
                product_id: 'prod-1102',
                quantity: 10,
                unit: 'Kg',
                unit_price: 6900,
            },
        ],
        { id: 'ops', name: 'Ops' },
        'contingency_print',
        '2026-12-11T10:30:44.000Z'
    );

    const contingencySnapshot3087 = buildOrderDispatchSnapshot(
        { total: 150000, subtotal: 150000, tax: 0, total_weight_kg: 28 },
        [
            { id: 'item-3087-1', product_id: 'prod-251', quantity: 20, unit: 'Kg', unit_price: 5000 },
            { id: 'item-3087-2', product_id: 'prod-46', quantity: 3, unit: 'Kg', unit_price: 8000 },
            { id: 'item-3087-3', product_id: 'prod-776', quantity: 5, unit: 'Kg', unit_price: 5200 },
        ],
        { id: 'ops', name: 'Ops' },
        'contingency_print',
        '2026-12-11T17:12:45.000Z'
    );

    const payload = aggregateDailyOrderSales({
        date: '2026-12-11',
        cutoffHour: 23,
        enableCutoffRules: true,
        orders: [
            {
                id: 'order-3083',
                sequence_id: 3083,
                created_at: '2026-12-11T10:30:26.000Z', // 05:30:26 AM COT (post-cutoff del 2026-12-10 23:00 COT)
                logistics_data: { dispatch_snapshot: contingencySnapshot3083 },
                profiles: { company_name: 'COLSUBSIDIO - CAFÉ DE LETRAS' },
            },
            {
                id: 'order-3087',
                sequence_id: 3087,
                created_at: '2026-12-11T17:12:27.000Z', // 12:12:27 PM COT
                logistics_data: { dispatch_snapshot: contingencySnapshot3087 },
                profiles: { company_name: 'COLSUBSIDIO - CAFÉ DE LETRAS' },
            },
        ],
        orderItems: [
            { id: 'item-3083-1', order_id: 'order-3083', product_id: 'prod-1102', quantity: 10, unit: 'Kg' },
            { id: 'item-3087-1', order_id: 'order-3087', product_id: 'prod-251', quantity: 20, unit: 'Kg' },
            { id: 'item-3087-2', order_id: 'order-3087', product_id: 'prod-46', quantity: 3, unit: 'Kg' },
            { id: 'item-3087-3', order_id: 'order-3087', product_id: 'prod-776', quantity: 5, unit: 'Kg' },
        ],
    });

    assert.equal(payload.committedSales['prod-1102'], undefined);
    assert.equal(payload.postCutoffSales['prod-1102']?.pureKg, 10);
    assert.equal(payload.postCutoffSales['prod-1102']?.details[0]?.orderSeq, 3083);

    assert.equal(payload.committedSales['prod-251'], undefined);
    assert.equal(payload.postCutoffSales['prod-251']?.pureKg, 20);
    assert.equal(payload.postCutoffSales['prod-46']?.pureKg, 3);
    assert.equal(payload.postCutoffSales['prod-776']?.pureKg, 5);
});

test('Escenario 635 GC-1 & GC-2: Trazabilidad humana (quién, hora Bogotá HH:mm y motivo sanitizado) en post_launch_delta y order_post_cutoff', () => {
    const launchSnapshot3147 = buildOrderDispatchSnapshot(
        { total: 74000, subtotal: 74000, tax: 0, total_weight_kg: 10 },
        [{ id: 'item-pimenton', product_id: 'prod-125', quantity: 10, unit: 'Kg', unit_price: 7400 }],
        { id: 'staff-fabian', name: 'AMAYA CAICEDO FABIAN ALONSO' },
        'launch_operation',
        '2026-12-11T23:14:01.000Z' // 18:14:01 COT
    );

    const payload = aggregateDailyOrderSales({
        date: '2026-12-12',
        cutoffHour: 23,
        enableCutoffRules: true,
        launchCutoffIso: '2026-12-11T23:14:01.000Z',
        orders: [
            {
                id: 'order-3147',
                sequence_id: 3147,
                created_at: '2026-12-11T22:28:16.000Z', // 17:28:16 COT
                logistics_data: {
                    dispatch_snapshot: launchSnapshot3147,
                    post_launch_adjustments: [
                        {
                            adjusted_at: '2026-12-11T23:22:23.000Z', // 18:22:23 COT
                            adjusted_by_id: 'staff-fabian',
                            adjusted_by_name: 'AMAYA CAICEDO FABIAN ALONSO',
                            reason: 'adicion\ndel   cliente',
                            diffs: [
                                { order_item_id: 'item-pimenton', product_id: 'prod-125', old_qty: 10, new_qty: 20, delta: 10 },
                                { order_item_id: 'item-papa', product_id: 'prod-146', old_qty: 0, new_qty: 20, delta: 20 },
                                { order_item_id: 'item-champ', product_id: 'prod-112', old_qty: 0, new_qty: 6, delta: 6 },
                            ],
                        },
                    ],
                },
                profiles: { company_name: 'HOTEL CAPITAL' },
            },
            {
                id: 'order-3160',
                sequence_id: 3160,
                created_at: '2026-12-12T13:15:00.000Z', // 08:15:00 COT
                logistics_data: null,
                profiles: { company_name: 'CESAP' },
            },
            {
                id: 'order-midnight',
                sequence_id: 3199,
                created_at: '2026-12-12T05:05:00.000Z', // 00:05:00 COT (verifica hourCycle h23)
                logistics_data: null,
                profiles: { company_name: 'CLIENTE MADRUGADA' },
            },
        ],
        orderItems: [
            { id: 'item-pimenton', order_id: 'order-3147', product_id: 'prod-125', quantity: 20, unit: 'Kg' },
            { id: 'item-papa', order_id: 'order-3147', product_id: 'prod-146', quantity: 20, unit: 'Kg' },
            { id: 'item-champ', order_id: 'order-3147', product_id: 'prod-112', quantity: 6, unit: 'Kg' },
            { id: 'item-cesap', order_id: 'order-3160', product_id: 'prod-112', quantity: 3, unit: 'Kg' },
            { id: 'item-mid', order_id: 'order-midnight', product_id: 'prod-251', quantity: 4, unit: 'Kg' },
        ],
    });

    // GC-1: #3147 HOTEL CAPITAL (10 Kg base en committedSales + 10/20/6 Kg en postCutoffSales con trazabilidad)
    assert.equal(payload.committedSales['prod-125']?.pureKg, 10);
    assert.equal(payload.postCutoffSales['prod-125']?.pureKg, 10);
    const pimDetail = payload.postCutoffSales['prod-125']?.details[0];
    assert.equal(pimDetail?.reason, 'post_launch_delta');
    assert.equal(pimDetail?.adjustedByName, 'AMAYA CAICEDO FABIAN ALONSO');
    assert.equal(pimDetail?.adjustmentReason, 'adicion del cliente');
    assert.equal(pimDetail?.eventTimeCot, '18:22');

    const papaDetail = payload.postCutoffSales['prod-146']?.details[0];
    assert.equal(papaDetail?.kg, 20);
    assert.equal(papaDetail?.adjustedByName, 'AMAYA CAICEDO FABIAN ALONSO');
    assert.equal(papaDetail?.adjustmentReason, 'adicion del cliente');
    assert.equal(papaDetail?.eventTimeCot, '18:22');

    // GC-2: #3160 CESAP (pedido adicional después del corte 08:15 COT)
    const champDetails = payload.postCutoffSales['prod-112']?.details || [];
    assert.equal(champDetails.length, 2);
    const cesapDetail = champDetails.find((d) => d.orderSeq === 3160);
    assert.equal(cesapDetail?.reason, 'order_post_cutoff');
    assert.equal(cesapDetail?.adjustedByName, null);
    assert.equal(cesapDetail?.adjustmentReason, null);
    assert.equal(cesapDetail?.eventTimeCot, '08:15');

    // Medianoche Bogotá -> 00:05 (nunca 24:05)
    const midDetail = payload.postCutoffSales['prod-251']?.details[0];
    assert.equal(midDetail?.eventTimeCot, '00:05');
});

test('Escenario 665 GC-4: rezagado creado pre-corte y promovido post-corte entra en postCutoffSales (Vta. Adicional) y protege contra NaN', () => {
    const payload = aggregateDailyOrderSales({
        date: '2026-12-22',
        cutoffHour: 20,
        enableCutoffRules: true,
        launchCutoffIso: '2026-12-21T23:26:08.000Z', // 18:26 COT
        orders: [
            {
                id: 'order-3575-rezagado',
                sequence_id: 3575,
                created_at: '2026-12-21T22:24:15.000Z', // 17:24 COT (antes del corte)
                logistics_data: {
                    promoted_to_purchase_at: '2026-12-22T14:48:47.000Z', // 09:48 COT (post-corte)
                },
                profiles: { company_name: 'HOTEL 84' },
            },
            {
                id: 'order-invalid-created',
                sequence_id: 3599,
                created_at: null,
                logistics_data: {
                    promoted_to_purchase_at: '2026-12-22T15:10:00.000Z', // 10:10 COT
                },
                profiles: { company_name: 'CLIENTE SIN CREATED' },
            },
            {
                id: 'order-launched-batch',
                sequence_id: 3537,
                created_at: '2026-12-21T19:42:00.000Z',
                logistics_data: {
                    dispatch_snapshot: buildOrderDispatchSnapshot(
                        { total: 270000, subtotal: 270000, tax: 0, total_weight_kg: 20 },
                        [{ id: 'it-3537', product_id: 'prod-985', quantity: 20, unit: 'Kg', unit_price: 13500 }],
                        { id: 'fabian', name: 'Fabian' },
                        'launch_operation',
                        '2026-12-21T23:26:08.000Z'
                    ),
                },
                profiles: { company_name: 'EL CUBO' },
            },
        ],
        orderItems: [
            { id: 'it-3575', order_id: 'order-3575-rezagado', product_id: 'prod-293', quantity: 8, unit: 'Kg' },
            { id: 'it-3599', order_id: 'order-invalid-created', product_id: 'prod-293', quantity: 2, unit: 'Kg' },
            { id: 'it-3537', order_id: 'order-launched-batch', product_id: 'prod-985', quantity: 20, unit: 'Kg' },
        ],
    });

    assert.equal(payload.committedSales['prod-293'], undefined);
    assert.equal(payload.postCutoffSales['prod-293']?.pureKg, 10);
    const det3575 = payload.postCutoffSales['prod-293']?.details.find((d) => d.orderSeq === 3575);
    assert.equal(det3575?.eventTimeCot, '09:48');
    const det3599 = payload.postCutoffSales['prod-293']?.details.find((d) => d.orderSeq === 3599);
    assert.equal(det3599?.eventTimeCot, '10:10');
    assert.equal(payload.committedSales['prod-985']?.pureKg, 20);
    assert.equal(payload.postCutoffSales['prod-985'], undefined);
});
