import test from 'node:test';
import assert from 'node:assert/strict';
import {
    buildReleaseAndonViewModel,
    type TransportReleaseStatusPayload,
} from '../../src/lib/transport/releaseAndon';
import { classifyOrderGps } from '../../src/lib/transport/gpsHygiene';
import { applyClientGpsPatchToOrders } from '../../src/lib/transport/gpsOrderPatch';

test('GC-1 & GC-2: buildReleaseAndonViewModel mapea los 5 estados y null en America/Bogota', () => {
    const base: Omit<TransportReleaseStatusPayload, 'state'> = {
        date: '2026-12-30',
        pendingCount: 5,
        launchedCount: 34,
        unroutedCount: 34,
        routedCount: 0,
        totalOperationalCount: 39,
        launchCutoff: {
            launchedAt: '2026-12-30T14:05:00.000Z', // 09:05 America/Bogota
            launchedByName: 'Camilo',
        },
    };

    const waiting = buildReleaseAndonViewModel(
        { ...base, state: 'waiting_orders', launchedCount: 0, pendingCount: 39 },
        '2026-12-30'
    );
    assert.equal(waiting.tone, 'red');
    assert.equal(waiting.requiresPartialConfirm, true);
    assert.equal(waiting.label, 'Pedidos (30/12): Sin liberar (0/39)');

    const partial = buildReleaseAndonViewModel(
        { ...base, state: 'partial_release' },
        '2026-12-30'
    );
    assert.equal(partial.tone, 'amber');
    assert.equal(partial.requiresPartialConfirm, true);
    assert.equal(partial.label, 'Pedidos (30/12): Parcial (34/39)');

    const released = buildReleaseAndonViewModel(
        { ...base, state: 'released', pendingCount: 0, launchedCount: 39 },
        '2026-12-30'
    );
    assert.equal(released.tone, 'green');
    assert.equal(released.requiresPartialConfirm, false);
    assert.ok(released.label.startsWith('Pedidos (30/12): Liberado'));
    assert.ok(released.label.includes('09:05'));

    const sealed = buildReleaseAndonViewModel(
        { ...base, state: 'sealed', pendingCount: 0, launchedCount: 39, unroutedCount: 0, routedCount: 39 },
        '2026-12-30'
    );
    assert.equal(sealed.tone, 'blue');
    assert.equal(sealed.requiresPartialConfirm, false);
    assert.equal(sealed.label, 'Pedidos (30/12): Rutas selladas (39/39)');

    const empty = buildReleaseAndonViewModel(
        { ...base, state: 'empty', pendingCount: 0, launchedCount: 0, totalOperationalCount: 0 },
        '2026-12-30'
    );
    assert.equal(empty.tone, 'neutral');
    assert.equal(empty.requiresPartialConfirm, false);
    assert.equal(empty.label, 'Pedidos (30/12): Sin pedidos');

    const nullVm = buildReleaseAndonViewModel(null, '2026-12-30');
    assert.equal(nullVm.state, 'empty');
    assert.equal(nullVm.tone, 'neutral');
    assert.equal(nullVm.requiresPartialConfirm, false);
});

test('GC-3: classifyOrderGps rechaza centroides genéricos y fuera de zona, y acepta Piscilago/Bogotá', () => {
    assert.equal(classifyOrderGps(4.7109886, -74.072092).status, 'generic_centroid');
    assert.equal(classifyOrderGps(4.6097, -74.0817).status, 'generic_centroid');
    assert.equal(classifyOrderGps(null, null).status, 'missing');
    assert.equal(classifyOrderGps(10.4, -75.5).status, 'out_of_bounds');

    assert.equal(classifyOrderGps(4.205, -74.669).status, 'valid');
    assert.equal(classifyOrderGps(4.667, -74.055).status, 'valid');
});

test('GC-4: applyClientGpsPatchToOrders propaga coordenadas a todos los pedidos del mismo profile_id', () => {
    const initialOrders = [
        {
            id: 'ord-esp-23',
            profile_id: 'prof-piscilago',
            latitude: 4.7109886,
            longitude: -74.072092,
            profiles: { latitude: 4.7109886, longitude: -74.072092 },
        },
        {
            id: 'ord-esp-29',
            profile_id: 'prof-piscilago',
            latitude: 4.7109886,
            longitude: -74.072092,
            profiles: { latitude: 4.7109886, longitude: -74.072092 },
        },
        {
            id: 'ord-otro',
            profile_id: 'prof-otro',
            latitude: 4.65,
            longitude: -74.06,
            profiles: { latitude: 4.65, longitude: -74.06 },
        },
    ];

    const updated = applyClientGpsPatchToOrders(initialOrders, {
        profileId: 'prof-piscilago',
        updatedOrderIds: ['ord-esp-23'],
        latitude: 4.205123,
        longitude: -74.669456,
    });

    assert.equal(updated[0].latitude, 4.205123);
    assert.equal(updated[0].longitude, -74.669456);
    assert.equal(updated[0].profiles?.latitude, 4.205123);
    assert.equal(updated[1].latitude, 4.205123);
    assert.equal(updated[1].longitude, -74.669456);
    assert.equal(updated[2].latitude, 4.65);
    assert.equal(updated[2].longitude, -74.06);
});
