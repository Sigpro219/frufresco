import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computePartialRefundAmount,
  EVIDENCE_AND_RCA_REQUIRED_ACTIONS,
} from '../../src/lib/ops/redBoxEngine';

test('GC-620-1: acciones con pérdida o tercero exigen evidencia y RCA', () => {
  for (const act of ['scrapped_merma', 'scrapped_cleaning', 'donated', 'returned_provider'] as const) {
    assert.equal(EVIDENCE_AND_RCA_REQUIRED_ACTIONS.includes(act), true);
  }
});

test('GC-620-3: computePartialRefundAmount calcula reembolso parcial exacto sin anular compra total', () => {
  const fromUnitCost = computePartialRefundAmount({
    returnedQty: 20,
    purchaseUnitCost: 5000,
    purchaseTotalCost: 500000,
    purchaseQuantity: 100,
  });
  assert.equal(fromUnitCost.unitCost, 5000);
  assert.equal(fromUnitCost.refundAmount, 100000);

  const fallbackFromTotal = computePartialRefundAmount({
    returnedQty: 3,
    purchaseUnitCost: null,
    purchaseTotalCost: 45000,
    purchaseQuantity: 10,
  });
  assert.equal(fallbackFromTotal.unitCost, 4500);
  assert.equal(fallbackFromTotal.refundAmount, 13500);
});
