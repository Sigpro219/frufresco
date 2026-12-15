import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeInternalContainmentRate,
  computeRedBoxDispositionBreakdown,
  EVIDENCE_AND_RCA_REQUIRED_ACTIONS,
  isValidRedBoxTransition,
  resolveTransitionOutcome,
  UPSTREAM_STAGE_MAP,
} from '../../src/lib/ops/redBoxEngine';
import {
  convertQtyToFamilyRoot,
  resolveFamilyRoot,
  type FamilyHierarchyProduct,
} from '../../src/lib/inventory/productFamilyHierarchy';

test('GC-614-1: Contención intramuros usa raíz familiar y factor Escenario 612 (#921->#150 x50, #985->#211 x1)', () => {
  const catalog = new Map<string, FamilyHierarchyProduct>([
    ['p150', { id: 'p150', accounting_id: 150, name: 'Papa r-12', unit_of_measure: 'Kg', parent_id: null }],
    ['p921', { id: 'p921', accounting_id: 921, name: 'Papa bulto x50', unit_of_measure: 'Unidad', weight_kg: 50, parent_id: 'p150' }],
    ['p211', { id: 'p211', accounting_id: 211, name: 'Aguacate', unit_of_measure: 'Kg', parent_id: 'p211', web_conversion_factor: 0.5 }],
    ['p985', { id: 'p985', accounting_id: 985, name: 'Aguacate institucional', unit_of_measure: 'Kg', parent_id: 'p211', web_conversion_factor: 0.5 }],
  ]);

  const root921 = resolveFamilyRoot('p921', catalog);
  const conv921 = convertQtyToFamilyRoot(2, catalog.get('p921')!, root921.rootProduct);
  assert.equal(conv921.targetProductId, 'p150');
  assert.equal(conv921.factor, 50);
  assert.equal(conv921.qty, 100);

  const root985 = resolveFamilyRoot('p985', catalog);
  const conv985 = convertQtyToFamilyRoot(10, catalog.get('p985')!, root985.rootProduct);
  assert.equal(conv985.targetProductId, 'p211');
  assert.equal(conv985.factor, 1);
  assert.equal(conv985.qty, 10);
});

test('GC-614-2/3/4: Transiciones válidas incluyendo donated, scrapped_cleaning (Col R), puente devoluciones->compras y bloqueo en cerrado', () => {
  assert.deepEqual(UPSTREAM_STAGE_MAP.devoluciones, ['compras', 'inventario', 'recepcion']);
  assert.equal(
    isValidRedBoxTransition({ currentStage: 'devoluciones', toStage: 'compras', action: 'escalated_upstream' }),
    true
  );
  assert.equal(
    isValidRedBoxTransition({ currentStage: 'rectificar', toStage: 'alistar', action: 'escalated_upstream' }),
    true
  );
  assert.equal(
    isValidRedBoxTransition({ currentStage: 'recepcion', toStage: 'cerrado', action: 'donated' }),
    true
  );
  assert.equal(
    isValidRedBoxTransition({ currentStage: 'alistar', toStage: 'cerrado', action: 'scrapped_cleaning' }),
    true
  );
  assert.equal(
    isValidRedBoxTransition({ currentStage: 'cerrado', toStage: 'compras', action: 'escalated_upstream' }),
    false
  );

  assert.deepEqual(resolveTransitionOutcome('donated', 'cerrado'), {
    status: 'donated',
    currentStage: 'cerrado',
    isClosed: true,
  });
  assert.deepEqual(resolveTransitionOutcome('scrapped_cleaning', 'cerrado'), {
    status: 'cleaned_waste',
    currentStage: 'cerrado',
    isClosed: true,
  });

  assert.equal(EVIDENCE_AND_RCA_REQUIRED_ACTIONS.includes('scrapped_merma'), true);
  assert.equal(EVIDENCE_AND_RCA_REQUIRED_ACTIONS.includes('scrapped_cleaning'), true);
  assert.equal(EVIDENCE_AND_RCA_REQUIRED_ACTIONS.includes('donated'), true);
  assert.equal(EVIDENCE_AND_RCA_REQUIRED_ACTIONS.includes('returned_provider'), true);
  assert.equal(EVIDENCE_AND_RCA_REQUIRED_ACTIONS.includes('cleared_ok'), false);
});

test('GC-614-5: Métricas de contención interna y recuperación a proveedor con manejo seguro de denominador 0', () => {
  assert.equal(computeInternalContainmentRate(0, 0), null);
  assert.equal(computeInternalContainmentRate(75, 25), 75);

  const emptyBreakdown = computeRedBoxDispositionBreakdown([]);
  assert.equal(emptyBreakdown.providerRecoveryRatePct, null);
  assert.equal(emptyBreakdown.total, 0);

  const breakdown = computeRedBoxDispositionBreakdown([
    { status: 'open_quarantine' },
    { status: 'returned_to_provider' },
    { status: 'donated' },
    { status: 'scrapped_merma' },
    { status: 'cleaned_waste' },
    { status: 'cleared_ok' },
  ]);
  assert.equal(breakdown.openCount, 1);
  assert.equal(breakdown.cleanedWaste, 1);
  assert.equal(breakdown.closedCount, 5);
  assert.equal(breakdown.providerRecoveryRatePct, 20);
});
