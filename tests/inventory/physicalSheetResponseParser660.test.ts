import test from 'node:test';
import assert from 'node:assert/strict';
import { parseGeminiSheetResponse } from '@/lib/inventory/physical-sheet-parser';
import { CANONICAL_MODEL_CASCADE, executeWithObsolescenceGuard } from '@/lib/ai/aiModelConfig';
import { buildGeminiGenerationConfig } from '@/lib/orders/order-parser-engine';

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


test('Escenario 662 GC-1: contenedor envuelto [{ sheetTitleDetected: null, items: [...] }] se desenvuelve y rescata el 100%', () => {
  const res = parseGeminiSheetResponse([
    {
      sheetTitleDetected: null,
      dateDetected: null,
      items: [
        { accountingId: '768', rawProductName: 'Berbena', rawQuantityText: null, quantityKg: null },
        { accountingId: '105', rawProductName: 'Berenjena', rawQuantityText: '5.50', quantityKg: 5.5 },
      ],
    },
  ]);
  assert.equal(res.droppedRows, 0);
  assert.equal(res.items.length, 2);
  assert.equal(res.items[0].rawProductName, 'Berbena');
  assert.equal(res.items[1].rawProductName, 'Berenjena');
  assert.equal(res.items[1].quantityKg, 5.5);
});

test('Escenario 662 GC-2: múltiples bloques envueltos [{ sheetTitleDetected, items }, { items }] se aplanan preservando metadatos', () => {
  const res = parseGeminiSheetResponse([
    {
      sheetTitleDetected: 'INVENTARIO DE ABARROTES',
      dateDetected: '2026-12-21',
      items: [{ accountingId: '907', rawProductName: 'Ajonjoli negro', quantityKg: 0.25 }],
    },
    {
      sheetTitleDetected: null,
      items: [{ accountingId: '189', rawProductName: 'Maiz porba', quantityKg: 10 }],
    },
  ]);
  assert.equal(res.sheetTitleDetected, 'INVENTARIO DE ABARROTES');
  assert.equal(res.dateDetected, '2026-12-21');
  assert.equal(res.items.length, 2);
  assert.equal(res.items[0].quantityKg, 0.25);
  assert.equal(res.items[1].rawProductName, 'Maiz porba');
});

test('Escenario 662 GC-3: contenedor alterno { products: [...] } sin llave items se rescata correctamente', () => {
  const res = parseGeminiSheetResponse({
    sheetTitleDetected: 'Hoja Alterna',
    products: [{ accountingId: '15', rawProductName: 'Calabacin verde', quantityKg: 14 }],
  });
  assert.equal(res.sheetTitleDetected, 'Hoja Alterna');
  assert.equal(res.shapeIssue, undefined);
  assert.equal(res.items.length, 1);
  assert.equal(res.items[0].quantityKg, 14);
});

test('Escenario 662 GC-4: { items: [], products: [...] } no cortocircuita y rescata products', () => {
  const res = parseGeminiSheetResponse({
    sheetTitleDetected: 'Hoja Mixta',
    items: [],
    products: [{ accountingId: '106', rawProductName: 'Cebolla cabezona blanca', quantityKg: 42 }],
  });
  assert.equal(res.shapeIssue, undefined);
  assert.equal(res.items.length, 1);
  assert.equal(res.items[0].rawProductName, 'Cebolla cabezona blanca');
  assert.equal(res.items[0].quantityKg, 42);
});

test('Escenario 662 GC-5: contenedores rows/filas rescatan ítems y { items: [] } vacío preserva shapeIssue undefined', () => {
  const rowsRes = parseGeminiSheetResponse({ rows: [{ accountingId: '1', rawProductName: 'Acelga', quantityKg: 8 }] });
  assert.equal(rowsRes.items.length, 1);
  assert.equal(rowsRes.items[0].rawProductName, 'Acelga');

  const filasRes = parseGeminiSheetResponse({ filas: [{ accountingId: '2', rawProductName: 'Apio', quantityKg: 4 }] });
  assert.equal(filasRes.items.length, 1);
  assert.equal(filasRes.items[0].rawProductName, 'Apio');

  const emptyRes = parseGeminiSheetResponse({ items: [] });
  assert.equal(emptyRes.items.length, 0);
  assert.equal(emptyRes.shapeIssue, undefined);
});

test('Escenario 662 GC-6: CANONICAL_MODEL_CASCADE excluye gemini-3.5-flash-lite y buildGeminiGenerationConfig inyecta schema y thinkingConfig', () => {
  assert.equal((CANONICAL_MODEL_CASCADE as readonly string[]).includes('gemini-3.5-flash-lite'), false);

  const schema = { type: 'OBJECT', required: ['items'] };
  const flashCfg = buildGeminiGenerationConfig('gemini-3.5-flash', { maxOutputTokens: 16384, responseSchema: schema });
  assert.deepEqual(flashCfg.responseSchema, schema);
  assert.equal(flashCfg.maxOutputTokens, 16384);
  assert.deepEqual(flashCfg.thinkingConfig, { thinkingBudget: 0 });

  const liteCfg = buildGeminiGenerationConfig('gemini-3.1-flash-lite', { responseSchema: schema });
  assert.deepEqual(liteCfg.responseSchema, schema);
  assert.equal('thinkingConfig' in liteCfg, false);
});

test('Escenario 662 GC-7: executeWithObsolescenceGuard aborta si deadlineMs restante es < 3000ms sin invocar la operación', async () => {
  let called = false;
  await assert.rejects(
    () =>
      executeWithObsolescenceGuard(
        async () => {
          called = true;
          return { ok: true };
        },
        { cascade: ['gemini-3.5-flash'], deadlineMs: Date.now() + 1000 }
      ),
    /deadline exceeded/i
  );
  assert.equal(called, false);
});
