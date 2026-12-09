import test from 'node:test';
import assert from 'node:assert/strict';
import {
    evaluateAndonCandidates,
    isAndonCooldownElapsed,
} from '../../src/lib/ops/truckAndonEngine';
import { evaluateOperationalPermission } from '../../src/lib/ops/opsPush';
import { UNASSIGNED_TRUCK_KEY } from '../../src/lib/ops/pickingBoardEngine';
import type { TruckRiskReport } from '../../src/lib/ops/truckRiskEngine';

test('evaluateAndonCandidates aplica umbrales T_min / holguraMin, ignora SIN ASIGNAR y no trunca > 3 bloqueos', () => {
    const nowMs = Date.UTC(2026, 11, 9, 10, 0, 0);

    const makeBlocker = (idx: number) => ({
        itemId: `it-${idx}`,
        productId: `prod-${idx}`,
        accountingId: 100 + idx,
        productName: `Producto ${idx}`,
        pendingQty: 10,
        unit: 'Kg',
        stage: 'SIN_COMPRAR' as const,
        stageLabel: 'Sin comprar',
        responsible: 'Compras',
        targetModule: 'compras' as const,
        targetUserId: 'user-buyer-1',
    });

    const report: TruckRiskReport = {
        kgPerMin: 4,
        usedRealPace: false,
        pacedItemsCount: 0,
        trucks: [
            {
                routeId: 'route-green',
                truckKey: 'GRN-111',
                departureTime: '08:00',
                departureMs: nowMs + 120 * 60_000,
                totalItems: 2,
                completedItems: 0,
                pendingQty: 20,
                estimatedMinutesLeft: 5,
                estimatedFinishMs: nowMs + 5 * 60_000,
                holguraMin: 115,
                missingCount: 1,
                riskLevel: 'AMARILLO',
                topBlockers: [makeBlocker(1)],
                blockers: [makeBlocker(1)],
            },
            {
                routeId: 'route-amber',
                truckKey: 'AMB-222',
                departureTime: '06:20',
                departureMs: nowMs + 80 * 60_000,
                totalItems: 2,
                completedItems: 0,
                pendingQty: 20,
                estimatedMinutesLeft: 5,
                estimatedFinishMs: nowMs + 5 * 60_000,
                holguraMin: 75,
                missingCount: 1,
                riskLevel: 'AMARILLO',
                topBlockers: [makeBlocker(2)],
                blockers: [makeBlocker(2)],
            },
            {
                routeId: 'route-red',
                truckKey: 'RED-333',
                departureTime: '05:35',
                departureMs: nowMs + 35 * 60_000,
                totalItems: 5,
                completedItems: 0,
                pendingQty: 50,
                estimatedMinutesLeft: 13,
                estimatedFinishMs: nowMs + 13 * 60_000,
                holguraMin: 22,
                missingCount: 4,
                riskLevel: 'ROJO',
                topBlockers: [makeBlocker(10), makeBlocker(11), makeBlocker(12)],
                blockers: [makeBlocker(10), makeBlocker(11), makeBlocker(12), makeBlocker(13)],
            },
            {
                routeId: null,
                truckKey: UNASSIGNED_TRUCK_KEY,
                departureTime: '',
                departureMs: null,
                totalItems: 1,
                completedItems: 0,
                pendingQty: 10,
                estimatedMinutesLeft: 3,
                estimatedFinishMs: nowMs + 3 * 60_000,
                holguraMin: null,
                missingCount: 1,
                riskLevel: 'AMARILLO',
                topBlockers: [makeBlocker(99)],
                blockers: [makeBlocker(99)],
            },
        ],
    };

    const candidates = evaluateAndonCandidates(report, nowMs);
    assert.equal(candidates.filter((c) => c.routeId === 'route-green').length, 0);
    assert.equal(candidates.filter((c) => c.routeId === 'route-amber' && c.severity === 'amber').length, 1);
    assert.equal(candidates.filter((c) => c.routeId === 'route-red' && c.severity === 'red').length, 4);
    assert.equal(candidates.some((c) => c.productId === 'prod-99'), false);
});

test('isAndonCooldownElapsed respeta ventana de 10 minutos', () => {
    const nowMs = Date.UTC(2026, 11, 9, 10, 0, 0);
    assert.equal(isAndonCooldownElapsed(null, nowMs), true);
    assert.equal(isAndonCooldownElapsed(new Date(nowMs - 5 * 60_000).toISOString(), nowMs), false);
    assert.equal(isAndonCooldownElapsed(new Date(nowMs - 11 * 60_000).toISOString(), nowMs), true);
});

test('evaluateOperationalPermission respeta negaciones -ops.* y bloquea clientes B2B/B2C', () => {
    assert.equal(
        evaluateOperationalPermission({ role: 'COMPRADOR', custom_permissions: [] }, 'ops.compras'),
        true
    );
    assert.equal(
        evaluateOperationalPermission({ role: 'COMPRADOR', custom_permissions: ['-ops.compras'] }, 'ops.compras'),
        false
    );
    assert.equal(
        evaluateOperationalPermission({ role: 'b2b_client', custom_permissions: ['*'] }, 'ops.compras'),
        false
    );
    assert.equal(
        evaluateOperationalPermission({ role: 'operations', custom_permissions: ['admin.orders'] }, 'ops.compras'),
        true
    );
    assert.equal(
        evaluateOperationalPermission({ role: 'operations', custom_permissions: ['admin.orders', '-ops.picking'] }, 'ops.picking'),
        false
    );
});
