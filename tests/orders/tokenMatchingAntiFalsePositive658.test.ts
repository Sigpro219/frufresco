import test from 'node:test';
import assert from 'node:assert/strict';
import { findBestProductMatchDetails } from '@/lib/orders/order-parser-engine';

const CATALOG = [
  { id: 'p-capira', accounting_id: 784, name: 'Papa capira' },
  { id: 'p-papa', accounting_id: 150, name: 'Papa pastusa lavada' },
  { id: 'p-papaya', accounting_id: 286, name: 'Papaya maradol' },
  { id: 'p-limon', accounting_id: 251, name: 'Limon tahiti' },
  { id: 'p-limonaria', accounting_id: 53, name: 'Limonaria' },
  { id: 'p-pera', accounting_id: 290, name: 'Pera verde' },
  { id: 'p-perejil', accounting_id: 62, name: 'Perejil crespo' },
  { id: 'p-ajonjoli', accounting_id: 310, name: 'Ajonjoli' },
  { id: 'p-nuez', accounting_id: 311, name: 'Nuez del brasil' },
  { id: 'p-tomate', accounting_id: 129, name: 'Tomate chonto' },
  { id: 'p-berenjena', accounting_id: 312, name: 'Berenjena' },
];

test('Escenario 658 GC-1: Papaya elige Papaya maradol y jamás Papa capira', () => {
  const res = findBestProductMatchDetails('Papaya', CATALOG);
  assert.equal(res.product?.id, 'p-papaya');
  assert.equal(res.product?.name, 'Papaya maradol');
});

test('Escenario 658 GC-1b: Papaya sin Papaya maradol en catálogo devuelve null', () => {
  const withoutPapaya = CATALOG.filter(p => p.id !== 'p-papaya');
  const res = findBestProductMatchDetails('Papaya', withoutPapaya);
  assert.equal(res.product, null);
});

test('Escenario 658 GC-1c: Papa sin papas en catálogo no hace match con Papaya maradol', () => {
  const onlyPapaya = CATALOG.filter(p => p.id === 'p-papaya');
  const res = findBestProductMatchDetails('Papa', onlyPapaya);
  assert.equal(res.product, null);
});

test('Escenario 658 GC-2: Limonaria, Perejil y Ajo no hacen falsos positivos por prefijo inverso', () => {
  assert.equal(findBestProductMatchDetails('Limonaria', CATALOG).product?.id, 'p-limonaria');
  assert.equal(findBestProductMatchDetails('Limonaria', CATALOG.filter(p => p.id !== 'p-limonaria')).product, null);

  assert.equal(findBestProductMatchDetails('Perejil', CATALOG).product?.id, 'p-perejil');
  assert.equal(findBestProductMatchDetails('Perejil', CATALOG.filter(p => p.id !== 'p-perejil')).product, null);

  assert.equal(findBestProductMatchDetails('Ajo', CATALOG).product, null);
});

test('Escenario 658 GC-3: Plurales españoles y confianza MEDIUM en prefijos >= 5', () => {
  assert.equal(findBestProductMatchDetails('Limones', CATALOG).product?.id, 'p-limon');
  assert.equal(findBestProductMatchDetails('Nueces', CATALOG).product?.id, 'p-nuez');
  assert.equal(findBestProductMatchDetails('Tomates', CATALOG).product?.id, 'p-tomate');
  assert.equal(findBestProductMatchDetails('Papayas', CATALOG).product?.id, 'p-papaya');

  const prefixMatch = findBestProductMatchDetails('berenje', CATALOG);
  assert.equal(prefixMatch.product?.id, 'p-berenjena');
  assert.equal(prefixMatch.matchSource, 'TOKEN');
  assert.equal(prefixMatch.confidence, 'MEDIUM');
  assert.equal(prefixMatch.confidenceScore, 75);

  const tierOverLenDiff = findBestProductMatchDetails('Limon', [
    { id: 'p-limonaria', accounting_id: 53, name: 'Limonaria' },
    { id: 'p-limon', accounting_id: 251, name: 'Limon tahiti' },
  ]);
  assert.equal(tierOverLenDiff.product?.id, 'p-limon');

  const inlineAccId = findBestProductMatchDetails('286 - Papaya', CATALOG);
  assert.equal(inlineAccId.product?.id, 'p-papaya');
  assert.match(inlineAccId.matchReason, /Identificador contable/i);
});
