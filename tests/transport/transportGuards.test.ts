import test from 'node:test';
import assert from 'node:assert/strict';
import { summarizeOptimizeAssignments } from '../../src/lib/transport/optimizeSummary';
import { validateConfirmAssignments } from '../../src/lib/transport/confirmGuards';

test('summarizeOptimizeAssignments calcula totales y placas activas', () => {
  const summary = summarizeOptimizeAssignments({
    assignments: {
      'veh-1': ['ord-1', 'ord-2'],
      'veh-2': [],
      'veh-3': ['ord-3'],
    },
    unassignedOrderIds: ['ord-4'],
    vehiclePlatesById: { 'veh-1': 'NHP287', 'veh-3': 'WNM153' },
  });

  assert.equal(summary.totalVehiclesUsed, 2);
  assert.equal(summary.totalAssignedOrders, 3);
  assert.equal(summary.totalUnassignedOrders, 1);
  assert.deepEqual(summary.platesSummary, ['NHP287: 2', 'WNM153: 1']);
});

test('validateConfirmAssignments detecta asignaciones vacías y pedidos duplicados', () => {
  const emptyRes = validateConfirmAssignments({ 'veh-1': [] });
  assert.equal(emptyRes.valid, false);

  const dupRes = validateConfirmAssignments({
    'veh-1': ['ord-1', 'ord-2'],
    'veh-2': ['ord-2'],
  });
  assert.equal(dupRes.valid, false);
  assert.deepEqual(dupRes.duplicateOrderIds, ['ord-2']);

  const okRes = validateConfirmAssignments({
    'veh-1': ['ord-1', 'ord-2'],
    'veh-2': ['ord-3'],
  });
  assert.equal(okRes.valid, true);
  assert.equal(okRes.nonEmptyVehicleCount, 2);
  assert.equal(okRes.totalOrderCount, 3);
});
