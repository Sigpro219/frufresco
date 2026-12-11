import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  resolveCanonicalConversion,
  isSubPhysicalKgOrderLine,
} from '../../src/lib/orders/unitConversionEngine';

describe('H8: Gramos -> Kg y Piso Mínimo Físico', () => {
  it('GC-1: Colsubsidio PAPA CRIOLLA INSTITUCIONAL 1000, 60 G -> 60 Kg auto sin revisión (idéntico al re-emparejar)', () => {
    const res = resolveCanonicalConversion({
      rawName: 'PAPA CRIOLLA INSTITUCIONAL 1000',
      rawDocumentUnit: 'G',
      quantity: 60,
      product: { id: 'p-147', name: 'Papa criolla cero', category: 'TU', unit_of_measure: 'Kg' },
    });
    assert.equal(res.billingQty, 60);
    assert.equal(res.billingUnit, 'Kg');
    assert.equal(res.needsUnitReview, false);
  });

  it('GC-2: YERBABUENA INST 1000 / AJI DULCE INST X 1000, 0.3 G -> 0.3 Kg auto (nunca 0)', () => {
    const res1 = resolveCanonicalConversion({
      rawName: 'YERBABUENA INST  1000',
      rawDocumentUnit: 'G',
      quantity: 0.3,
      product: { id: 'p-hb', name: 'Hierbabuena', category: 'HO', unit_of_measure: 'Kg' },
    });
    assert.equal(res1.billingQty, 0.3);
    assert.equal(res1.needsUnitReview, false);

    const res2 = resolveCanonicalConversion({
      rawName: 'AJI DULCE INST X 1000',
      rawDocumentUnit: 'gr',
      quantity: 0.3,
      product: { id: 'p-aji', name: 'Ají topito rojo', category: 'HO', unit_of_measure: 'Kg' },
    });
    assert.equal(res2.billingQty, 0.3);
    assert.equal(res2.needsUnitReview, false);
  });

  it('GC-3: Gramos reales sin presentación (Cebollin 300 gr -> 0.3 Kg; NARANJA 40000 GRS -> 40 Kg) auto sin revisión', () => {
    const res1 = resolveCanonicalConversion({
      rawName: 'Cebollin',
      rawDocumentUnit: 'gr',
      quantity: 300,
      product: { id: 'p-ceb', name: 'Cebollin verde', category: 'HO', unit_of_measure: 'Kg' },
    });
    assert.equal(res1.billingQty, 0.3);
    assert.equal(res1.needsUnitReview, false);

    const res2 = resolveCanonicalConversion({
      rawName: 'NARANJA VALENCIA',
      rawDocumentUnit: 'GRS',
      quantity: 40000,
      product: { id: 'p-nar', name: 'Naranja valencia', category: 'FR', unit_of_measure: 'Kg' },
    });
    assert.equal(res2.billingQty, 40);
    assert.equal(res2.needsUnitReview, false);
  });

  it('GC-4: TOMATE CHERRY CANASTA 500, 70 G -> 70 Kg por defecto + needsUnitReview con opción 0.5 Kg/pack', () => {
    const res = resolveCanonicalConversion({
      rawName: 'TOMATE CHERRY CANASTA 500',
      rawDocumentUnit: 'G',
      quantity: 70,
      product: { id: 'p-tc', name: 'Tomate cherry', category: 'VE', unit_of_measure: 'Kg' },
    });
    assert.equal(res.billingQty, 70);
    assert.equal(res.needsUnitReview, true);
    assert.equal(res.reviewPackWeightKg, 0.5);
  });

  it('GC-5: APIO X1000, 2 GRAMOS -> 2 Kg auto; ZUQUINI VERDE, 25 GRS -> 25 Kg + needsUnitReview; Piso físico <0.05 Kg en no-HO', () => {
    const resApio = resolveCanonicalConversion({
      rawName: 'APIO X1000',
      rawDocumentUnit: 'GRAMOS',
      quantity: 2,
      product: { id: 'p-apio', name: 'Apio', category: 'HO', unit_of_measure: 'Kg' },
    });
    assert.equal(resApio.billingQty, 2);
    assert.equal(resApio.needsUnitReview, false);

    const resZuq = resolveCanonicalConversion({
      rawName: 'ZUQUINI VERDE',
      rawDocumentUnit: 'GRS',
      quantity: 25,
      product: { id: 'p-zuq', name: 'Zuquini verde', category: 'VE', unit_of_measure: 'Kg' },
    });
    assert.equal(resZuq.billingQty, 25);
    assert.equal(resZuq.needsUnitReview, true);

    // Piso físico: si un documento sin presentación pide 60 G de Mango (no-HO), no devuelve 0.06 Kg por defecto
    const resMango = resolveCanonicalConversion({
      rawName: 'MANGO ROJO',
      rawDocumentUnit: 'G',
      quantity: 60,
      product: { id: 'p-man', name: 'Mango tommy', category: 'FR', unit_of_measure: 'Kg' },
    });
    assert.equal(resMango.billingQty, 60);
    assert.equal(resMango.needsUnitReview, true);

    // Escudo de aprobación física
    assert.equal(isSubPhysicalKgOrderLine(0.03, 'Kg', 'FR'), true);
    assert.equal(isSubPhysicalKgOrderLine(0, 'Kg', 'HO'), true);
    assert.equal(isSubPhysicalKgOrderLine(0.04, 'Kg', 'HO'), false);
    assert.equal(isSubPhysicalKgOrderLine(0.05, 'Kg', 'HO'), false);
    assert.equal(isSubPhysicalKgOrderLine(1, 'Unidad', 'FR'), false);
  });
});
