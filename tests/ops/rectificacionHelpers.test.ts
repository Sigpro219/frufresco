import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeRoutePickingProgress,
  resolveRectificationShortageRca,
} from '../../src/lib/ops/rectificacionHelpers';

test('GC-615-1: ítem quality_status=red con picked_quantity=0 cuenta al 100% en rectificación', () => {
  const res = computeRoutePickingProgress('loading', [
    {
      orders: {
        order_items: [
          { quantity: 10, picked_quantity: 10, quality_status: 'green' },
          { quantity: 5, picked_quantity: 0, quality_status: 'red' },
        ],
      },
    },
  ]);

  assert.equal(res.pickingPct, 100);
  assert.equal(res.readyOrdersCount, 1);
  assert.equal(res.totalOrdersCount, 1);
  assert.equal(res.computedStatus, 'ready_for_rectification');
});

test('GC-615-2: ruta en loading al 100% se promueve a ready_for_rectification y conserva in_transit', () => {
  const loadingReady = computeRoutePickingProgress('loading', [
    { orders: { order_items: [{ quantity: 8, picked_quantity: 8, quality_status: 'green' }] } },
  ]);
  assert.equal(loadingReady.computedStatus, 'ready_for_rectification');

  const inTransit = computeRoutePickingProgress('in_transit', [
    { orders: { order_items: [{ quantity: 8, picked_quantity: 8, quality_status: 'green' }] } },
  ]);
  assert.equal(inTransit.computedStatus, 'in_transit');
});

test('GC-615-3: resolveRectificationShortageRca mapea calidad, bodega y plaza sin hardcodear', () => {
  const quality = resolveRectificationShortageRca('Rechazo en mesa de selección por no conformidad');
  assert.equal(quality.categoryL1, 'fisiologia_maduracion');
  assert.equal(quality.subtypeL2, 'sobremaduro_blando');
  assert.equal(quality.responsible, 'bodega');

  const warehouse = resolveRectificationShortageRca('Faltante de inventario en bodega');
  assert.equal(warehouse.categoryL1, 'dano_mecanico');
  assert.equal(warehouse.subtypeL2, 'faltante_pesaje_báscula');
  assert.equal(warehouse.responsible, 'picking');

  const plaza = resolveRectificationShortageRca('Desabastecimiento en Plaza / Agotado Corabastos');
  assert.equal(plaza.categoryL1, 'comercial_cliente');
  assert.equal(plaza.subtypeL2, 'producto_agotado_plaza');
  assert.equal(plaza.responsible, 'proveedor');
});
