import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
    buildOrderToTruckMap,
    computePickingBoardSnapshot,
    DEFAULT_PICKING_TEAM_CONFIG,
    groupCockpitItemsByTruck,
    normalizeTimeHHMM,
    parseBogotaDepartureMs,
    UNASSIGNED_TRUCK_KEY,
} from '../../src/lib/ops/pickingBoardEngine';
import { resolveFamilyStockSummary } from '../../src/lib/inventory/familyStockResolver';
import {
    classifySupplyStage,
    computeTruckRisks,
    DEFAULT_PICK_RATE_KG_PER_MIN,
} from '../../src/lib/ops/truckRiskEngine';

describe('Escenario 582: Cockpit Tablet, Motor Riesgo Casio & Tableros TV', () => {
    const targetOpDate = '2026-12-09';

    it('1. buildOrderToTruckMap: normaliza HH:mm:ss, prioriza parada más temprana y deja sin camión fuera del mapa', () => {
        assert.equal(normalizeTimeHHMM('05:15:00'), '05:15');
        assert.equal(normalizeTimeHHMM('4:30'), '04:30');
        assert.ok(parseBogotaDepartureMs(targetOpDate, '05:15:00') !== null);

        const fleet = [
            { plate: 'AAA111', collaborators: { contact_name: 'Carlos Eduardo Rojas' } },
            { plate: 'BBB222', collaborators: { contact_name: 'Luis Diaz' } },
            { plate: 'CCC333', collaborators: null },
        ];
        const routeStops = [
            {
                order_id: 'ord-1',
                sequence_number: 2,
                routes: { vehicle_plate: 'AAA111', logic_parameters_snapshot: { fleet_start_time: '04:30' } },
            },
            // ord-2 tiene 2 paradas: 06:00 y 05:15:00 -> debe ganar 05:15
            {
                order_id: 'ord-2',
                sequence_number: 1,
                routes: { vehicle_plate: 'CCC333', logic_parameters_snapshot: { fleet_start_time: '06:00' } },
            },
            {
                order_id: 'ord-2',
                sequence_number: 3,
                routes: { vehicle_plate: 'BBB222', logic_parameters_snapshot: { fleet_start_time: '05:15:00' } },
            },
        ];

        const map = buildOrderToTruckMap(routeStops, fleet, targetOpDate);
        assert.equal(map.get('ord-1')?.truckKey, 'AAA111 (Carlos Rojas)');
        assert.equal(map.get('ord-1')?.departureTime, '04:30');
        assert.equal(map.get('ord-2')?.truckKey, 'BBB222 (Luis)');
        assert.equal(map.get('ord-2')?.departureTime, '05:15');
        assert.equal(map.get('ord-no-truck'), undefined);
    });

    it('2. Regla de familia (Principio 2): hijo con stock 0 y padre con 68 Kg resuelve familyStock > 0', () => {
        const familyCatalog = [
            { id: 'p-parent', name: 'Aguacate', accounting_id: 101, parent_id: null, unit_of_measure: 'Kg' },
            { id: 'p-hass', name: 'Aguacate hass', accounting_id: 102, parent_id: 'p-parent', unit_of_measure: 'Kg' },
        ];
        const stockMap = { 'p-parent': 68, 'p-hass': 0 };
        const summary = resolveFamilyStockSummary({
            product: familyCatalog[1],
            allFamilyProducts: familyCatalog,
            stockMap,
        });
        assert.ok(summary);
        assert.equal(summary.familyStock, 68);
        assert.equal(summary.siblingsWithStock.length, 1);
    });

    it('3. classifySupplyStage: cubre las 5 etapas en precedencia estricta', () => {
        const dispatchesById = {
            'd-dock': { id: 'd-dock', status: 'delivered_awaiting_reception', assigned_to: 'drv-1' },
            'd-route': { id: 'd-route', status: 'assigned', assigned_to: 'drv-1' },
        };
        const operatorNamesById = { 'drv-1': 'Juan Conductor', 'buy-1': 'Julio Comprador' };

        // 1. Escaso en plaza
        const s1 = classifySupplyStage({
            productId: 'p1',
            plazaShortage: {
                qty: 10,
                reason: 'Sin cosecha',
            },
            purchases: [{ id: 'pur-1', product_id: 'p1', status: 'picked_up', voided_at: null }],
            dispatchesById,
            tasks: [],
            operatorNamesById,
        });
        assert.equal(s1.stage, 'ESCASO_EN_PLAZA');

        // 2. En muelle
        const s2 = classifySupplyStage({
            productId: 'p2',
            purchases: [{ id: 'pur-2', product_id: 'p2', status: 'picked_up', voided_at: null }],
            dispatchesById,
            tasks: [],
            operatorNamesById,
        });
        assert.equal(s2.stage, 'EN_MUELLE');
        assert.equal(s2.responsible, 'Báscula Recepción');

        // 3. En ruta
        const s3 = classifySupplyStage({
            productId: 'p3',
            purchases: [
                {
                    id: 'pur-3',
                    product_id: 'p3',
                    status: 'pending_pickup',
                    pickup_dispatch_id: 'd-route',
                    voided_at: null,
                },
            ],
            dispatchesById,
            tasks: [],
            operatorNamesById,
        });
        assert.equal(s3.stage, 'EN_RUTA');
        assert.equal(s3.responsible, 'Juan Conductor');

        // 4. Sin recoger
        const s4 = classifySupplyStage({
            productId: 'p4',
            purchases: [
                {
                    id: 'pur-4',
                    product_id: 'p4',
                    status: 'pending_pickup',
                    pickup_dispatch_id: null,
                    voided_at: null,
                    notes: JSON.stringify({ buyer_name: 'Cristian' }),
                },
            ],
            dispatchesById,
            tasks: [],
            operatorNamesById,
        });
        assert.equal(s4.stage, 'SIN_RECOGER');
        assert.ok(s4.responsible.includes('Cristian'));

        // 5. Sin comprar
        const s5 = classifySupplyStage({
            productId: 'p5',
            purchases: [],
            dispatchesById,
            tasks: [{ product_id: 'p5', status: 'pending', assigned_to: 'buy-1' }],
            operatorNamesById,
        });
        assert.equal(s5.stage, 'SIN_COMPRAR');
        assert.equal(s5.responsible, 'Julio Comprador');
    });

    it('4. computeTruckRisks: usa ritmo real desde picked_at (>=3 ítems) y fallback (<3 ítems)', () => {
        const nowMs = parseBogotaDepartureMs(targetOpDate, '04:00')!;
        const dep0430 = parseBogotaDepartureMs(targetOpDate, '04:30')!;
        const dep0600 = parseBogotaDepartureMs(targetOpDate, '06:00')!;

        // Caso fallback (< 3 pickedAt)
        const fallbackReport = computeTruckRisks({
            nowMs,
            items: [
                {
                    id: 'i1',
                    productId: 'p1',
                    productName: 'Papa',
                    quantity: 40,
                    pickedQuantity: 0,
                    remisionUnit: 'Kg',
                    hasNoStock: true,
                    isComplete: false,
                    truckKey: 'AAA111',
                    departureTime: '04:30',
                    departureMs: dep0430,
                    cellName: 'ALISTAMIENTO PAPAS Y TUBERCULOS',
                },
            ],
        });
        assert.equal(fallbackReport.usedRealPace, false);
        assert.equal(fallbackReport.kgPerMin, DEFAULT_PICK_RATE_KG_PER_MIN);
        assert.equal(fallbackReport.trucks[0].riskLevel, 'ROJO');

        // Caso ritmo real (>= 3 pickedAt): 60 kg en 10 min = 6 kg/min
        const t0 = new Date(nowMs - 10 * 60_000).toISOString();
        const t1 = new Date(nowMs - 5 * 60_000).toISOString();
        const t2 = new Date(nowMs).toISOString();

        const realReport = computeTruckRisks({
            nowMs,
            items: [
                {
                    id: 'p-done-1',
                    productId: 'p1',
                    productName: 'Yuca',
                    quantity: 20,
                    pickedQuantity: 20,
                    pickedAt: t0,
                    remisionUnit: 'Kg',
                    hasNoStock: false,
                    isComplete: true,
                    truckKey: 'BBB222',
                    departureTime: '06:00',
                    departureMs: dep0600,
                    cellName: 'ALISTAMIENTO PAPAS Y TUBERCULOS',
                },
                {
                    id: 'p-done-2',
                    productId: 'p2',
                    productName: 'Ñame',
                    quantity: 20,
                    pickedQuantity: 20,
                    pickedAt: t1,
                    remisionUnit: 'Kg',
                    hasNoStock: false,
                    isComplete: true,
                    truckKey: 'BBB222',
                    departureTime: '06:00',
                    departureMs: dep0600,
                    cellName: 'ALISTAMIENTO PAPAS Y TUBERCULOS',
                },
                {
                    id: 'p-done-3',
                    productId: 'p3',
                    productName: 'Arracacha',
                    quantity: 20,
                    pickedQuantity: 20,
                    pickedAt: t2,
                    remisionUnit: 'Kg',
                    hasNoStock: false,
                    isComplete: true,
                    truckKey: 'BBB222',
                    departureTime: '06:00',
                    departureMs: dep0600,
                    cellName: 'ALISTAMIENTO PAPAS Y TUBERCULOS',
                },
                {
                    id: 'p-pend',
                    productId: 'p4',
                    productName: 'Cebolla',
                    quantity: 30,
                    pickedQuantity: 0,
                    remisionUnit: 'Kg',
                    hasNoStock: false,
                    isComplete: false,
                    truckKey: 'BBB222',
                    departureTime: '06:00',
                    departureMs: dep0600,
                    cellName: 'ALISTAMIENTO VERDURAS',
                },
            ],
        });
        assert.equal(realReport.usedRealPace, true);
        assert.equal(realReport.kgPerMin, 6);
        assert.equal(realReport.trucks[0].riskLevel, 'VERDE');
        assert.ok((realReport.trucks[0].holguraMin ?? 0) > 100);
    });

    it('5. computePickingBoardSnapshot: separa isPlazaShortage, convierte Lb->Kg y aplica regla de familia sin consolidar parent_id', () => {
        const orderToTruck = new Map([
            ['ord-a', { truckKey: 'AAA111', departureTime: '04:30', sequenceNumber: 1, departureMs: 1 }],
        ]);
        const snap = computePickingBoardSnapshot({
            targetOpDate,
            orderToTruck,
            teamConfig: DEFAULT_PICKING_TEAM_CONFIG,
            orders: [
                {
                    id: 'ord-a',
                    status: 'approved',
                    order_items: [
                        // 20 Lb = 10 Kg
                        { id: 'oi-1', product_id: 'p-hass', quantity: 20, picked_quantity: 0, unit: 'Lb' },
                        { id: 'oi-2', product_id: 'p-naranja', quantity: 5, picked_quantity: 0, unit: 'Kg' },
                    ],
                },
                {
                    id: 'ord-no-truck',
                    status: 'approved',
                    order_items: [{ id: 'oi-3', product_id: 'p-naranja', quantity: 5, picked_quantity: 0, unit: 'Kg' }],
                },
            ],
            products: [
                {
                    id: 'p-hass',
                    name: 'Aguacate hass',
                    category: 'FR',
                    buying_team: 'ALISTAMIENTO AGUACATES',
                    unit_of_measure: 'Kg',
                    parent_id: 'p-aguacate',
                    current_stock: 0,
                },
                {
                    id: 'p-naranja',
                    name: 'Naranja',
                    category: 'FR',
                    buying_team: 'ALISTAMIENTO FRUTAS DE ALTA DEMANDA',
                    unit_of_measure: 'Kg',
                    current_stock: 0,
                },
            ],
            familyCatalog: [
                { id: 'p-aguacate', name: 'Aguacate', accounting_id: 1, parent_id: null, unit_of_measure: 'Kg' },
                { id: 'p-hass', name: 'Aguacate hass', accounting_id: 2, parent_id: 'p-aguacate', unit_of_measure: 'Kg' },
            ],
            stockMap: { 'p-aguacate': 68, 'p-hass': 0, 'p-naranja': 0 },
            shortagesByProduct: {
                'p-naranja': {
                    qty: 10,
                    reason: 'Escasa en Corabastos',
                },
            },
        });

        const hassRow = snap.cells.flatMap((c) => c.products).find((p) => p.product.id === 'p-hass');
        const naranjaRow = snap.cells.flatMap((c) => c.products).find((p) => p.product.id === 'p-naranja');

        assert.ok(hassRow);
        assert.equal(hassRow.orderedQty, 10); // 20 Lb convertidas a 10 Kg
        assert.equal(hassRow.isShortage, false); // cubierto por familyStock (68 Kg)
        assert.equal(hassRow.isPlazaShortage, false);

        assert.ok(naranjaRow);
        assert.equal(naranjaRow.isShortage, true);
        assert.equal(naranjaRow.isPlazaShortage, true);
        assert.equal(naranjaRow.plazaShortageReason, 'Escasa en Corabastos');

        assert.equal(snap.trucks[snap.trucks.length - 1].truckKey, UNASSIGNED_TRUCK_KEY);
    });

    it('6. Escenario 610 (GC-1): groupCockpitItemsByTruck agrupa sin intercalar camiones y respeta orden de truckOrder + SIN ASIGNAR al final', () => {
        const truckOrder = ['ABC123', 'WLS083', 'DEF456', UNASSIGNED_TRUCK_KEY];
        const items = [
            { id: '1', truckKey: 'WLS083' },
            { id: '2', truckKey: UNASSIGNED_TRUCK_KEY },
            { id: '3', truckKey: 'ABC123' },
            { id: '4', truckKey: 'WLS083' },
            { id: '5', truckKey: 'DEF456' },
            { id: '6', truckKey: 'ABC123' },
        ];
        const groups = groupCockpitItemsByTruck(items, truckOrder);
        assert.deepEqual(
            groups.map((g) => [g.truckKey, g.items.map((i) => i.id)]),
            [
                ['ABC123', ['3', '6']],
                ['WLS083', ['1', '4']],
                ['DEF456', ['5']],
                [UNASSIGNED_TRUCK_KEY, ['2']],
            ]
        );
    });

    it('7. Escenario 610 (GC-5): ítem rechazado (quality_status=red, picked_quantity=0) cuenta como atendido en motor conservando hasRejection', () => {
        const orderToTruck = new Map([
            ['ord-rej', { truckKey: 'WLS083', departureTime: '05:30', sequenceNumber: 1, departureMs: 1 }],
        ]);
        const snap = computePickingBoardSnapshot({
            targetOpDate,
            orderToTruck,
            teamConfig: DEFAULT_PICKING_TEAM_CONFIG,
            orders: [
                {
                    id: 'ord-rej',
                    status: 'approved',
                    order_items: [
                        { id: 'oi-r1', product_id: 'p-naranja', quantity: 10, picked_quantity: 0, unit: 'Kg', quality_status: 'red' },
                    ],
                },
            ],
            products: [
                {
                    id: 'p-naranja',
                    name: 'Naranja',
                    category: 'FR',
                    buying_team: 'ALISTAMIENTO FRUTAS DE ALTA DEMANDA',
                    unit_of_measure: 'Kg',
                    current_stock: 20,
                },
            ],
            stockMap: { 'p-naranja': 20 },
        });

        assert.equal(snap.trucks[0].isComplete, true);
        assert.equal(snap.trucks[0].percent, 100);
        assert.equal(snap.trucks[0].hasRejection, true);
        const naranjaTeam = snap.colorTeams.find((t) => t.colorKey === 'naranja');
        assert.equal(naranjaTeam?.percent, 100);
        const prodRow = snap.cells.flatMap((c) => c.products).find((p) => p.product.id === 'p-naranja');
        assert.equal(prodRow?.pickedQty, 0);
        assert.equal(prodRow?.hasRejection, true);
    });
});
