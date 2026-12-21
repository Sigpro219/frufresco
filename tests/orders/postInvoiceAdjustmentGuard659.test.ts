import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isOrderAlreadyInvoiced,
  preserveInvoiceAdjustmentFields,
  applyInvoiceAdjustmentIfNeeded,
  indexInvoiceAdjustmentAlerts,
} from '@/lib/orders/postInvoiceAdjustmentGuard';
import { computePostLaunchItemDiffs } from '@/lib/orders/dispatchSnapshot';

test('Escenario 659 GC-1: Cliente FAC-IMP sin invoice_id/billing_cut_id no marca requires_invoice_adjustment', () => {
  const unbilledOrder = {
    id: 'ord-1',
    sequence_id: 3440,
    invoice_id: null,
    billing_cut_id: null,
    logistics_data: {},
  };
  assert.equal(isOrderAlreadyInvoiced(unbilledOrder), false);

  const nextLog = applyInvoiceAdjustmentIfNeeded(
    {},
    {
      hasAnyItemMutation: true,
      isAlreadyInvoiced: isOrderAlreadyInvoiced(unbilledOrder),
      nowIso: '2026-12-21T15:00:00.000Z',
      actorName: 'Fabián',
      reason: 'Ajuste pre-facturación',
      diffs: [{ order_item_id: 'i1', product_id: 'p1', old_qty: 2, new_qty: 4, delta: 2 }],
    }
  );
  assert.equal(nextLog.requires_invoice_adjustment, undefined);
});

test('Escenario 659 GC-2: Pedido con invoice_id y sin dispatch_snapshot sí marca requires_invoice_adjustment', () => {
  const invoicedOrder = {
    id: 'ord-3445',
    sequence_id: 3445,
    invoice_id: 'inv-71166',
    billing_cut_id: 'cut-1',
    logistics_data: {},
  };
  assert.equal(isOrderAlreadyInvoiced(invoicedOrder), true);

  const diffs = [
    { order_item_id: 'i1', product_id: 'capira', old_qty: 2, new_qty: 0, delta: -2 },
    { order_item_id: 'i2', product_id: 'papaya', old_qty: 0, new_qty: 2, delta: 2 },
  ];
  const nextLog = applyInvoiceAdjustmentIfNeeded(
    {},
    {
      hasAnyItemMutation: true,
      isAlreadyInvoiced: true,
      nowIso: '2026-12-18T23:14:03.000Z',
      actorName: 'AMAYA CAICEDO FABIAN ALONSO',
      reason: 'Corrección post-facturación',
      diffs,
    }
  );
  assert.equal(nextLog.requires_invoice_adjustment, true);
  assert.equal(nextLog.requires_invoice_adjustment_by, 'AMAYA CAICEDO FABIAN ALONSO');
  assert.equal(nextLog.requires_invoice_adjustment_diffs.length, 2);
});

test('Escenario 659 GC-3: Protección anti-stale preserva requires_invoice_adjustment frente a incomingLogistics', () => {
  const existing = {
    requires_invoice_adjustment: true,
    requires_invoice_adjustment_at: '2026-12-18T23:14:03.000Z',
    requires_invoice_adjustment_by: 'Fabián',
  };
  const incomingStale = { requires_invoice_adjustment: false };
  const merged = {
    ...existing,
    ...incomingStale,
    ...preserveInvoiceAdjustmentFields(existing),
  };
  assert.equal(merged.requires_invoice_adjustment, true);
  assert.equal(merged.requires_invoice_adjustment_by, 'Fabián');
});

test('Escenario 659 GC-4: Factura unificada N-a-1 indexa alertas de pedidos no-primarios bajo invoice.id', () => {
  const map = indexInvoiceAdjustmentAlerts([
    {
      id: 'ord-secondary',
      sequence_id: 3450,
      invoice_id: null,
      logistics_data: {
        unified_invoice_id: 'inv-unified-99',
        requires_invoice_adjustment: true,
        requires_invoice_adjustment_at: '2026-12-21T14:00:00.000Z',
        requires_invoice_adjustment_by: 'Estefanía',
      },
    },
    {
      id: 'ord-1a1',
      sequence_id: 3445,
      invoice_id: 'inv-71166',
      logistics_data: {
        requires_invoice_adjustment: true,
        requires_invoice_adjustment_at: '2026-12-18T23:14:03.000Z',
        requires_invoice_adjustment_by: 'Fabián',
      },
    },
  ]);

  assert.deepEqual(map['inv-unified-99']?.orderIds, ['ord-secondary']);
  assert.deepEqual(map['inv-unified-99']?.sequenceIds, [3450]);
  assert.deepEqual(map['inv-71166']?.orderIds, ['ord-1a1']);
});

test('Escenario 659 GC-2b: Edición de solo cantidad en pedido facturado sin snapshot genera diffs y attr_change=false', () => {
  const prevItems = [{ id: 'i1', product_id: 'p1', quantity: 2 }];
  const nextItems = [{ id: 'i1', product_id: 'p1', quantity: 4 }];
  const diffs = computePostLaunchItemDiffs(prevItems, nextItems);
  assert.equal(diffs.length, 1);
  assert.equal(diffs[0].delta, 2);

  const nextLog = applyInvoiceAdjustmentIfNeeded(
    {},
    {
      hasAnyItemMutation: diffs.length > 0,
      isAlreadyInvoiced: true,
      nowIso: '2026-12-21T16:00:00.000Z',
      actorName: 'Fabián',
      reason: 'Edición cantidad sin snapshot',
      diffs,
    }
  );
  assert.equal(nextLog.requires_invoice_adjustment, true);
  assert.equal(nextLog.requires_invoice_adjustment_diffs.length, 1);
  assert.equal(nextLog.requires_invoice_adjustment_attr_change, false);
});
