import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeFamilyUom,
  resolveFamilyRoot,
  resolveToRootUnitFactor,
  convertQtyToFamilyRoot,
  type FamilyHierarchyProduct,
} from '../../src/lib/inventory/productFamilyHierarchy';
import {
  resolveFamilyStockSummary,
} from '../../src/lib/inventory/familyStockResolver';
import { calculateProcurementNetting } from '../../src/lib/procurement/procurementNettingEngine';
import { computeTargetMass } from '../../src/lib/ops/recepcionMassHelper';
import {
  computePickingBoardSnapshot,
  DEFAULT_PICKING_TEAM_CONFIG,
} from '../../src/lib/ops/pickingBoardEngine';

const CAT_211: FamilyHierarchyProduct = {
  id: 'prod-211',
  name: 'Aguacate',
  accounting_id: 211,
  parent_id: 'prod-211',
  unit_of_measure: 'Kg',
  web_conversion_factor: 0.5,
};

const CAT_985: FamilyHierarchyProduct = {
  id: 'prod-985',
  name: 'Aguacate institucional',
  accounting_id: 985,
  parent_id: 'prod-211',
  unit_of_measure: 'Kg',
  web_conversion_factor: 0.5,
};

const CAT_150: FamilyHierarchyProduct = {
  id: 'prod-150',
  name: 'Papa pastusa lavada',
  accounting_id: 150,
  parent_id: null,
  unit_of_measure: 'Kg',
};

const CAT_921: FamilyHierarchyProduct = {
  id: 'prod-921',
  name: 'Papa pastusa bulto sin lavar x 50 kg',
  accounting_id: 921,
  parent_id: 'prod-150',
  unit_of_measure: 'Unidad',
  weight_kg: 50,
  web_conversion_factor: 50,
};

const CAT_90: FamilyHierarchyProduct = {
  id: 'prod-90',
  name: 'Arándano',
  accounting_id: 90,
  parent_id: null,
  unit_of_measure: 'Kg',
};

const CAT_1428: FamilyHierarchyProduct = {
  id: 'prod-1428',
  name: 'Arandano jumbo',
  accounting_id: 1428,
  parent_id: 'prod-90',
  unit_of_measure: 'Unidad',
  weight_kg: 0.13,
  web_conversion_factor: 0.125,
};

const CAT_24: FamilyHierarchyProduct = {
  id: 'prod-24',
  name: 'Coliflor',
  accounting_id: 24,
  parent_id: null,
  unit_of_measure: 'Kg',
};

const CAT_1021: FamilyHierarchyProduct = {
  id: 'prod-1021',
  name: 'Arbolitos de coliflor x250grs',
  accounting_id: 1021,
  parent_id: 'prod-24',
  unit_of_measure: 'Paquete 250 gramos',
  weight_kg: 0.25,
  web_conversion_factor: 0.5,
};

const CAT_152: FamilyHierarchyProduct = {
  id: 'prod-152',
  name: 'Papa r-12 lavada',
  accounting_id: 152,
  parent_id: null,
  unit_of_measure: 'Kg',
};

const CAT_165: FamilyHierarchyProduct = {
  id: 'prod-165',
  name: 'Papa r-12 richy',
  accounting_id: 165,
  parent_id: 'prod-152',
  unit_of_measure: 'Kg',
};

const CAT_1064: FamilyHierarchyProduct = {
  id: 'prod-1064',
  name: 'Papa r-12 segundas',
  accounting_id: 1064,
  parent_id: 'prod-165',
  unit_of_measure: 'Kg',
};

describe('Escenario 612: Motor Determinístico de Familia Padre-Hijo', () => {
  it('GC-612-1: #985 (Kg, wf=0.5) -> raíz #211 (Kg) aplica factor 1 y 20 Kg', () => {
    const catalog = new Map<string, FamilyHierarchyProduct>([
      [CAT_211.id, CAT_211],
      [CAT_985.id, CAT_985],
    ]);
    const root = resolveFamilyRoot(CAT_985.id, catalog);
    assert.equal(root.rootId, 'prod-211');
    assert.equal(root.isChild, true);
    assert.equal(root.isSelfParent, false);

    const conv = convertQtyToFamilyRoot(20, CAT_985, root.rootProduct);
    assert.equal(conv.blocked, false);
    assert.equal(conv.factor, 1);
    assert.equal(conv.qty, 20);
    assert.equal(conv.targetProductId, 'prod-211');
  });

  it('GC-612-2: #211 self-parent (parent_id=id, wf=0.5) corta en profundidad 0 con factor 1', () => {
    const catalog = new Map<string, FamilyHierarchyProduct>([[CAT_211.id, CAT_211]]);
    const root = resolveFamilyRoot(CAT_211.id, catalog);
    assert.equal(root.rootId, 'prod-211');
    assert.equal(root.isSelfParent, true);
    assert.equal(root.isChild, false);
    assert.equal(root.depth, 0);

    const conv = convertQtyToFamilyRoot(10, CAT_211, root.rootProduct);
    assert.equal(conv.factor, 1);
    assert.equal(conv.qty, 10);
    assert.equal(computeTargetMass(10, { ...CAT_211, parent_unit_of_measure: 'Kg' }), 10);
  });

  it('GC-612-3: #921 Papa bulto x50 (Unidad, weight_kg=50) -> #150 (Kg) convierte 2 -> 100 Kg', () => {
    const conv = convertQtyToFamilyRoot(2, CAT_921, CAT_150);
    assert.equal(conv.blocked, false);
    assert.equal(conv.factor, 50);
    assert.equal(conv.qty, 100);
    assert.equal(conv.targetProductId, 'prod-150');
  });

  it('GC-612-4: Precedencia weight_kg sobre web_conversion_factor (#1428=0.13, #1021=0.25) + fallback paquete 250/500g', () => {
    const conv1428 = convertQtyToFamilyRoot(10, CAT_1428, CAT_90);
    assert.equal(conv1428.factor, 0.13);
    assert.equal(conv1428.qty, 1.3);

    const conv1021 = convertQtyToFamilyRoot(4, CAT_1021, CAT_24);
    assert.equal(conv1021.factor, 0.25);
    assert.equal(conv1021.qty, 1);

    const paq250SinPeso: FamilyHierarchyProduct = {
      id: 'paq-250',
      parent_id: 'prod-24',
      unit_of_measure: 'Paquete 250 gramos',
      weight_kg: null,
      web_conversion_factor: null,
    };
    const paq500SinPeso: FamilyHierarchyProduct = {
      id: 'paq-500',
      parent_id: 'prod-24',
      unit_of_measure: 'Paquete 500 gramos',
      weight_kg: 0,
      web_conversion_factor: 0,
    };
    assert.equal(resolveToRootUnitFactor(paq250SinPeso, CAT_24).factor, 0.25);
    assert.equal(resolveToRootUnitFactor(paq500SinPeso, CAT_24).factor, 0.5);
  });

  it('GC-612-5: Hijo en Lb bajo raíz Kg usa factor exacto 0.5 y familyStockResolver no suma Lb como Kg 1:1', () => {
    const childLb: FamilyHierarchyProduct = {
      id: 'child-lb',
      name: 'Cilantro Libra',
      parent_id: 'root-kg',
      unit_of_measure: 'Lb',
    };
    const rootKg: FamilyHierarchyProduct = {
      id: 'root-kg',
      name: 'Cilantro',
      parent_id: null,
      unit_of_measure: 'Kg',
    };
    const conv = convertQtyToFamilyRoot(4, childLb, rootKg);
    assert.equal(conv.factor, 0.5);
    assert.equal(conv.qty, 2);

    const famSummary = resolveFamilyStockSummary({
      product: { id: 'child-lb', name: 'Cilantro Libra', parent_id: 'root-kg', unit_of_measure: 'Lb' },
      allFamilyProducts: [
        { id: 'child-lb', name: 'Cilantro Libra', parent_id: 'root-kg', unit_of_measure: 'Lb' },
        { id: 'root-kg', name: 'Cilantro', parent_id: null, unit_of_measure: 'Kg' },
      ],
      stockMap: { 'child-lb': 0, 'root-kg': 10 },
    });
    assert.equal(famSummary.familyStock, 20);
  });

  it('GC-612-6: Sinónimos UOM (kg vs Kilo, lb vs Libra, g vs gramo) resuelven mismo cubo y factor 1', () => {
    assert.equal(normalizeFamilyUom('kg'), 'KG');
    assert.equal(normalizeFamilyUom('Kilo'), 'KG');
    assert.equal(normalizeFamilyUom('Kilogramos'), 'KG');
    assert.equal(normalizeFamilyUom('libra'), 'LB');
    assert.equal(normalizeFamilyUom('gr'), 'G');
    assert.equal(normalizeFamilyUom('Caja'), 'UN');

    const c: FamilyHierarchyProduct = { id: 'c', parent_id: 'p', unit_of_measure: 'kg', web_conversion_factor: 0.5 };
    const p: FamilyHierarchyProduct = { id: 'p', parent_id: null, unit_of_measure: 'Kilo' };
    assert.equal(resolveToRootUnitFactor(c, p).factor, 1);
  });

  it('GC-612-7: Padre inexistente en catálogo se detiene en último ancestro existente', () => {
    const orphanChild: FamilyHierarchyProduct = {
      id: 'orphan-1',
      parent_id: 'missing-parent-uuid',
      unit_of_measure: 'Kg',
    };
    const catalog = new Map<string, FamilyHierarchyProduct>([[orphanChild.id, orphanChild]]);
    const res = resolveFamilyRoot('orphan-1', catalog);
    assert.equal(res.rootId, 'orphan-1');
    assert.equal(res.isChild, false);
    assert.equal(res.depth, 0);
  });

  it('GC-612-8: Ciclo A->B->A y cadena >5 cortan sin loop infinito; 2-hop #1064->#165->#152 resuelve a #152', () => {
    const nodeA: FamilyHierarchyProduct = { id: 'A', parent_id: 'B', unit_of_measure: 'Kg' };
    const nodeB: FamilyHierarchyProduct = { id: 'B', parent_id: 'A', unit_of_measure: 'Kg' };
    const cycleCat = new Map<string, FamilyHierarchyProduct>([
      ['A', nodeA],
      ['B', nodeB],
    ]);
    const cycleRes = resolveFamilyRoot('A', cycleCat);
    assert.equal(cycleRes.rootId, 'B');
    assert.equal(cycleRes.depth, 1);

    const deepCat = new Map<string, FamilyHierarchyProduct>();
    for (let i = 0; i < 8; i++) {
      deepCat.set(`N${i}`, { id: `N${i}`, parent_id: i < 7 ? `N${i + 1}` : null, unit_of_measure: 'Kg' });
    }
    const deepRes = resolveFamilyRoot('N0', deepCat, 5);
    assert.equal(deepRes.depth, 5);
    assert.equal(deepRes.rootId, 'N5');

    const twoHopCat = new Map<string, FamilyHierarchyProduct>([
      [CAT_152.id, CAT_152],
      [CAT_165.id, CAT_165],
      [CAT_1064.id, CAT_1064],
    ]);
    const twoHopRes = resolveFamilyRoot(CAT_1064.id, twoHopCat);
    assert.equal(twoHopRes.rootId, 'prod-152');
    assert.equal(twoHopRes.depth, 2);
  });

  it('GC-612-12: Raíz en UN con hijo en KG bloquea conversión sin inventar factor', () => {
    const unRoot: FamilyHierarchyProduct = { id: 'un-root', parent_id: null, unit_of_measure: 'Unidad' };
    const kgChild: FamilyHierarchyProduct = { id: 'kg-child', parent_id: 'un-root', unit_of_measure: 'Kg' };
    const conv = convertQtyToFamilyRoot(5, kgChild, unRoot);
    assert.equal(conv.blocked, true);
    assert.equal(conv.factor, null);
    assert.equal(conv.qty, 5);
    assert.equal(conv.targetProductId, 'kg-child');
  });

  it('GC-612-13: Paridad Compras (/ops/compras vs purchases-print sin weight_kg en catalogRes) + unit=KG + pickingBoard 2-hop', () => {
    const orderItems = [
      {
        id: 'oi-1',
        order_id: 'ord-1',
        product_id: CAT_921.id,
        quantity: 2,
        unit: 'Unidad',
        products: {
          id: CAT_921.id,
          name: CAT_921.name,
          parent_id: CAT_150.id,
          unit_of_measure: 'Unidad',
          weight_kg: 50,
          accounting_id: 921,
        },
      },
    ];
    const stocks = { [CAT_150.id]: 30 };

    const opsComprasCatalog = {
      [CAT_150.id]: { ...CAT_150, name: CAT_150.name, unit_of_measure: 'Kg', min_inventory_level: 0 },
      [CAT_921.id]: { ...CAT_921, name: CAT_921.name, unit_of_measure: 'Unidad', weight_kg: 50, min_inventory_level: 0 },
    };
    const purchasesPrintCatalog = {
      [CAT_150.id]: { id: CAT_150.id, name: CAT_150.name, unit_of_measure: 'Kg', parent_id: null, min_inventory_level: 0 },
      [CAT_921.id]: { id: CAT_921.id, name: CAT_921.name, unit_of_measure: 'Unidad', parent_id: CAT_150.id, min_inventory_level: 0 },
    };

    const resOps = calculateProcurementNetting({
      items: orderItems,
      stocks,
      catalogProducts: opsComprasCatalog,
      options: { applySafetyStock: false },
    });
    const resPrint = calculateProcurementNetting({
      items: orderItems,
      stocks,
      catalogProducts: purchasesPrintCatalog,
      options: { applySafetyStock: false },
    });

    assert.equal(resOps.length, 1);
    assert.equal(resPrint.length, 1);
    assert.equal(resOps[0].raw_demand_kg, 100);
    assert.equal(resPrint[0].raw_demand_kg, 100);
    assert.equal(resOps[0].unit, 'KG');
    assert.equal(resPrint[0].unit, 'KG');
    assert.equal(resOps[0].net_to_buy, 70);
    assert.equal(resPrint[0].net_to_buy, 70);

    // Paridad Tablero Picking (2-hop #1064 -> #165 -> #152 sin doble déficit falso)
    const snap = computePickingBoardSnapshot({
      targetOpDate: '2026-12-11',
      teamConfig: DEFAULT_PICKING_TEAM_CONFIG,
      orders: [
        {
          id: 'ord-p1',
          status: 'approved',
          order_items: [{ id: 'oi-p1', product_id: CAT_1064.id, quantity: 10, picked_quantity: 0, unit: 'Kg' }],
        },
      ],
      products: [
        {
          id: CAT_1064.id,
          name: CAT_1064.name,
          category: 'Tubérculo',
          unit_of_measure: 'Kg',
          accounting_id: 1064,
          parent_id: CAT_165.id,
          current_stock: 0,
        },
      ],
      familyCatalog: [
        { id: CAT_1064.id, name: CAT_1064.name, accounting_id: 1064, parent_id: CAT_165.id, unit_of_measure: 'Kg' },
        { id: CAT_165.id, name: CAT_165.name, accounting_id: 165, parent_id: CAT_152.id, unit_of_measure: 'Kg' },
        { id: CAT_152.id, name: CAT_152.name, accounting_id: 152, parent_id: null, unit_of_measure: 'Kg' },
      ],
      stockMap: { [CAT_1064.id]: 0, [CAT_165.id]: 0, [CAT_152.id]: 25 },
      orderToTruck: new Map(),
      purchases: [],
      dispatchesById: {},
      shortagesByProduct: {},
    });
    assert.equal(snap.stockShortages.length, 0);
  });
});
