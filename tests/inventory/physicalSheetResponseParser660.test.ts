import test from 'node:test';
import assert from 'node:assert/strict';
import { parseGeminiSheetResponse } from '@/lib/inventory/physical-sheet-parser';

test('Escenario 660 GC-1: sheetTitleDetected: null y dateDetected: null preservan el 100% de filas válidas', () => {
  const res = parseGeminiSheetResponse({
    sheetTitleDetected: null,
    dateDetected: null,
    items: [
      { accountingId: 1, rawProductName: 'Acelga', rawQuantityText: '35', quantityKg: 35 },
      { accountingId: 350, rawProductName: 'Aguacate', rawQuantityText: '30', quantityKg: 30 },
    ],
  });
  assert.equal(res.sheetTitleDetected, undefined);
  assert.equal(res.dateDetected, undefined);
  assert.equal(res.droppedRows, 0);
  assert.equal(res.items.length, 2);
  assert.equal(res.items[0].rawProductName, 'Acelga');
  assert.equal(res.items[0].quantityKg, 35);
});

test('Escenario 660 GC-2: strings numéricos, costos en string y wasteTypeHint fuera de enum no tumban la página', () => {
  const res = parseGeminiSheetResponse({
    sheetTitleDetected: 'Planilla',
    items: [
      {
        accountingId: '10',
        rawProductName: 'Ajo importado pelado',
        rawQuantityText: '0,5',
        quantityKg: '0,5' as any,
        unitCostPaid: '$3.500',
        wasteTypeHint: '',
      },
      {
        accountingId: '12',
        rawProductName: 'Alcachofa',
        rawQuantityText: '10 + 5',
        quantityKg: '15' as any,
        unitCostPaid: '4200',
        wasteTypeHint: 'basura',
      },
      {
        accountingId: '13',
        rawProductName: 'Apio',
        rawQuantityText: '—',
        quantityKg: '—' as any,
        wasteTypeHint: 'cleaning',
      },
    ],
  });
  assert.equal(res.droppedRows, 0);
  assert.equal(res.items.length, 3);
  assert.equal(res.items[0].quantityKg, 0.5);
  assert.equal(res.items[0].unitCostPaid, 3500);
  assert.equal(res.items[0].wasteTypeHint, null);
  assert.equal(res.items[1].quantityKg, 15);
  assert.equal(res.items[1].unitCostPaid, 4200);
  assert.equal(res.items[2].quantityKg, 0);
  assert.equal(res.items[2].wasteTypeHint, 'cleaning');
});

test('Escenario 660 GC-3: respuesta con array raíz [...] de 1 y N ítems se parsea correctamente', () => {
  const single = parseGeminiSheetResponse([
    { accountingId: 34, rawProductName: 'Habichuelin', quantityKg: 1 },
  ]);
  assert.equal(single.items.length, 1);
  assert.equal(single.items[0].rawProductName, 'Habichuelin');

  const multi = parseGeminiSheetResponse([
    { accountingId: 34, rawProductName: 'Habichuelin', quantityKg: 1 },
    { accountingId: 38, rawProductName: 'Hierbabuena', quantityKg: 17.75 },
  ]);
  assert.equal(multi.items.length, 2);
  assert.equal(multi.items[1].quantityKg, 17.75);
});

test('Escenario 660 GC-4: fila corrupta (null, primitivo, rawProductName: null) descarta solo la corrupta y preserva válidas', () => {
  const res = parseGeminiSheetResponse({
    sheetTitleDetected: null,
    items: [
      null,
      'fila basura',
      { accountingId: 99, rawProductName: null, quantityKg: 5 },
      { accountingId: 106, rawProductName: 'Cebolla cabezona blanca', quantityKg: 478 },
      { accountingId: 211, rawProductName: 'Aguacate', quantityKg: 198 },
    ],
  });
  assert.equal(res.droppedRows, 3);
  assert.equal(res.items.length, 2);
  assert.equal(res.items[0].rawProductName, 'Cebolla cabezona blanca');
  assert.equal(res.items[1].quantityKg, 198);
});
