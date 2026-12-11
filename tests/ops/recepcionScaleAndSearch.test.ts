import test from 'node:test';
import assert from 'node:assert/strict';
import {
  evaluateScaleAttempt,
  isPartialSubmitBlockedByExcess,
  matchesRecepcionSearch,
} from '../../src/lib/ops/recepcionMassHelper';

test('Escenario 609: exactitud dentro de tolerancia < 0.05 pasa en 1er intento', () => {
  const res = evaluateScaleAttempt(40.03, 40, 0);
  assert.equal(res.outcome, 'exact');
  assert.equal(res.nextAttemptCount, 0);
  assert.equal(res.shouldClearInput, false);
  assert.equal(res.message, 'Cantidad Correcta. Verifique Calidad.');
});

test('Escenario 609: excedente en 1er intento pide re-pesaje neutro y limpia input', () => {
  const res = evaluateScaleAttempt(42, 40, 0);
  assert.equal(res.outcome, 'reweigh_excess');
  assert.equal(res.nextAttemptCount, 1);
  assert.equal(res.shouldClearInput, true);
  assert.equal(res.message, 'Diferencia detectada. Por favor, pese nuevamente.');
});

test('Escenario 609: excedente en 2do intento confirma exceso y avanza a Calidad sin limpiar input', () => {
  const res = evaluateScaleAttempt(43, 40, 1);
  assert.equal(res.outcome, 'excess_confirmed');
  assert.equal(res.nextAttemptCount, 2);
  assert.equal(res.shouldClearInput, false);
  assert.equal(res.message, 'Peso confirmado (Excedente). Verifique Calidad.');
  assert.equal(res.message.includes('Diferencia'), false);
});

test('Escenario 609: déficit en 1er intento limpia y en 2do intento habilita excepción', () => {
  const r1 = evaluateScaleAttempt(30, 40, 0);
  assert.equal(r1.outcome, 'reweigh_deficit');
  assert.equal(r1.nextAttemptCount, 1);
  assert.equal(r1.shouldClearInput, true);

  const r2 = evaluateScaleAttempt(30, 40, 1);
  assert.equal(r2.outcome, 'deficit_confirmed');
  assert.equal(r2.nextAttemptCount, 2);
  assert.equal(r2.shouldClearInput, false);
});

test('Escenario 609: bloquea received_partial si pesaje >= expected - 0.05', () => {
  assert.equal(isPartialSubmitBlockedByExcess(42, 40), true);
  assert.equal(isPartialSubmitBlockedByExcess(40, 40), true);
  assert.equal(isPartialSubmitBlockedByExcess(39.96, 40), true);
  assert.equal(isPartialSubmitBlockedByExcess(39, 40), false);
});

test('Escenario 609: buscador filtra por #ID, producto, proveedor y REC-XXXX', () => {
  const item = {
    product: { name: 'Granadilla', accounting_id: 241 },
    provider: { name: 'Finca El Paraíso' },
    pickup_dispatch: { dispatch_code: 'REC-1D3E' },
  };
  assert.equal(matchesRecepcionSearch(item, ''), true);
  assert.equal(matchesRecepcionSearch(item, '#241'), true);
  assert.equal(matchesRecepcionSearch(item, '241'), true);
  assert.equal(matchesRecepcionSearch(item, 'granad'), true);
  assert.equal(matchesRecepcionSearch(item, 'paraíso'), true);
  assert.equal(matchesRecepcionSearch(item, 'rec-1d3e'), true);
  assert.equal(matchesRecepcionSearch(item, 'REC-9999'), false);
});
