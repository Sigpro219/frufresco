import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  computePickingBoardSnapshot,
  DEFAULT_PICKING_TEAM_CONFIG,
  type RawPickingOrder,
  type RawPickingProduct,
} from '../../src/lib/ops/pickingBoardEngine';

describe('Picking Board FIDS ANDON (Escenario 605)', () => {
  const baseOrders: RawPickingOrder[] = [
    {
      id: 'ord-1',
      status: 'picking',
      order_items: [
        { id: 'oi-1', product_id: 'prod-parent', quantity: 90, picked_quantity: 0, unit: 'Kg' },
        { id: 'oi-2', product_id: 'prod-child', quantity: 110, picked_quantity: 0, unit: 'Kg' },
      ],
    },
  ];

  const baseProducts: RawPickingProduct[] = [
    {
      id: 'prod-parent',
      name: 'Mango tommy',
      category: 'FR',
      buying_team: 'FRUTAS',
      unit_of_measure: 'Kg',
      parent_id: null,
      current_stock: 121,
    },
    {
      id: 'prod-child',
      name: 'Mango tommy verde',
      category: 'FR',
      buying_team: 'FRUTAS',
      unit_of_measure: 'Kg',
      parent_id: 'prod-parent',
      current_stock: 0,
    },
  ];

  it('propaga DEFICIT a sub-SKU hijo con 0 Kg cuando la demanda familiar excede familyStock', () => {
    const snap = computePickingBoardSnapshot({
      targetOpDate: '2026-12-11',
      orders: baseOrders,
      products: baseProducts,
      orderToTruck: new Map(),
      teamConfig: DEFAULT_PICKING_TEAM_CONFIG,
      familyCatalog: [
        { id: 'prod-parent', name: 'Mango tommy', parent_id: null, unit_of_measure: 'Kg' },
        { id: 'prod-child', name: 'Mango tommy verde', parent_id: 'prod-parent', unit_of_measure: 'Kg' },
      ],
      stockMap: { 'prod-parent': 121, 'prod-child': 0 },
    });

    const rows = snap.cells.flatMap((c) => c.products);
    const parentRow = rows.find((r) => r.product.id === 'prod-parent');
    const childRow = rows.find((r) => r.product.id === 'prod-child');

    assert.equal(parentRow?.andonStatus, 'DEFICIT');
    assert.equal(childRow?.isFamilyShortage, true);
    assert.equal(childRow?.andonStatus, 'DEFICIT');
    assert.equal(childRow?.isShortage, true);
    assert.equal(childRow?.familyStock, 121);
  });

  it('marca RESPALDO_FAMILIA cuando familyStock alcanza para toda la familia', () => {
    const snap = computePickingBoardSnapshot({
      targetOpDate: '2026-12-11',
      orders: baseOrders,
      products: [{ ...baseProducts[0], current_stock: 300 }, baseProducts[1]],
      orderToTruck: new Map(),
      teamConfig: DEFAULT_PICKING_TEAM_CONFIG,
      familyCatalog: [
        { id: 'prod-parent', name: 'Mango tommy', parent_id: null, unit_of_measure: 'Kg' },
        { id: 'prod-child', name: 'Mango tommy verde', parent_id: 'prod-parent', unit_of_measure: 'Kg' },
      ],
      stockMap: { 'prod-parent': 300, 'prod-child': 0 },
    });

    const rows = snap.cells.flatMap((c) => c.products);
    const childRow = rows.find((r) => r.product.id === 'prod-child');
    assert.equal(childRow?.isFamilyShortage, false);
    assert.equal(childRow?.andonStatus, 'RESPALDO_FAMILIA');
    assert.equal(childRow?.isShortage, false);
  });

  it('marca EN_TRANSITO ámbar cuando existe compra en muelle o ruta para producto sin stock', () => {
    const snap = computePickingBoardSnapshot({
      targetOpDate: '2026-12-11',
      orders: [
        {
          id: 'ord-2',
          status: 'picking',
          order_items: [{ id: 'oi-3', product_id: 'prod-brotes', quantity: 25, picked_quantity: 0, unit: 'Unidad' }],
        },
      ],
      products: [
        {
          id: 'prod-brotes',
          name: 'Brotes mix verde',
          category: 'HO',
          buying_team: 'HOJAS',
          unit_of_measure: 'Unidad',
          parent_id: null,
          current_stock: 0,
        },
      ],
      orderToTruck: new Map(),
      teamConfig: DEFAULT_PICKING_TEAM_CONFIG,
      purchases: [
        {
          id: 'pur-1',
          product_id: 'prod-brotes',
          status: 'picked_up',
          pickup_dispatch_id: 'disp-1',
          notes: null,
          voided_at: null,
        },
      ],
      dispatchesById: {
        'disp-1': { id: 'disp-1', status: 'delivered_awaiting_reception', assigned_to: null },
      },
    });

    const row = snap.cells.flatMap((c) => c.products).find((r) => r.product.id === 'prod-brotes');
    assert.equal(row?.andonStatus, 'EN_TRANSITO');
    assert.equal(row?.transitLabel, 'EN MUELLE');
    assert.equal(row?.isShortage, false);
  });
});
