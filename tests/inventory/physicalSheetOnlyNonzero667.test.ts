import test from 'node:test';
import assert from 'node:assert/strict';
import { hasPositiveQty, parseGeminiSheetResponse } from '@/lib/inventory/physical-sheet-parser';

test('Escenario 667 GC-1: parseGeminiSheetResponse preserva ceros y extrae/suma totalRowsSeen', () => {
  const single = parseGeminiSheetResponse({
    sheetTitleDetected: 'Conteo T',
    totalRowsSeen: 120,
    items: [
      { accountingId: '10', rawProductName: 'Ajo', quantityKg: 5 },
      { accountingId: '11', rawProductName: 'Apio', quantityKg: 0, rawQuantityText: '—' },
    ],
  });
  assert.equal(single.totalRowsSeen, 120);
  assert.equal(single.items.length, 2);
  assert.equal(single.items[1].quantityKg, 0);

  const multi = parseGeminiSheetResponse([
    { totalRowsSeen: 60, items: [{ accountingId: '10', rawProductName: 'Ajo', quantityKg: 5 }] },
    { totalRowsSeen: 55, items: [{ accountingId: '12', rawProductName: 'Cebolla', quantityKg: 2 }] },
  ]);
  assert.equal(multi.totalRowsSeen, 115);
  assert.equal(multi.items.length, 2);

  const missing = parseGeminiSheetResponse({
    items: [{ accountingId: '10', rawProductName: 'Ajo', quantityKg: 5 }],
  });
  assert.equal(missing.totalRowsSeen, undefined);
});

test('Escenario 667 GC-2: hasPositiveQty conserva desperdicio/basura con quantityKg=0 y descarta ceros totales', () => {
  const res = parseGeminiSheetResponse({
    totalRowsSeen: 40,
    items: [
      { accountingId: '1', rawProductName: 'Lechuga', quantityKg: 0, wasteQtyKg: 3.5, garbageQtyKg: 0 },
      { accountingId: '2', rawProductName: 'Tomate', quantityKg: 0, wasteQtyKg: 0, garbageQtyKg: 2 },
      { accountingId: '3', rawProductName: 'Papa', quantityKg: 10, wasteQtyKg: 0, garbageQtyKg: 0 },
      { accountingId: '4', rawProductName: 'Apio', quantityKg: 0, wasteQtyKg: 0, garbageQtyKg: 0 },
    ],
  });
  const kept = res.items.filter(hasPositiveQty);
  assert.equal(kept.length, 3);
  assert.deepEqual(kept.map(i => i.rawProductName), ['Lechuga', 'Tomate', 'Papa']);
});

test('Escenario 667 GC-3: hoja en blanco verificada (items: [] y totalRowsSeen > 0) sin shapeIssue ni droppedRows', () => {
  const blank = parseGeminiSheetResponse({
    sheetTitleDetected: 'Conteo T - Página 2',
    totalRowsSeen: 118,
    items: [],
  });
  assert.equal(blank.items.length, 0);
  assert.equal(blank.totalRowsSeen, 118);
  assert.equal(blank.droppedRows, 0);
  assert.equal(blank.shapeIssue, undefined);
});
